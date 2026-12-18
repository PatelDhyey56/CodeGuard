import {
  AiProviderType,
  AppliedCodingStandard,
  CodingStandardRecord,
  CommitComparisonData,
  DiffFile,
  FindingCategory,
  FindingRecord,
  MajorProductionChange,
  ProductionVerdict,
  RiskScoreBreakdown,
  RiskScoreFactor,
  RiskScoringPolicy,
  SeverityLevel,
  StandardSelectionMode,
} from '../types/index.js';
import {
  DEFAULT_RISK_SCORING_POLICY,
  getRuntimeSettings,
  normalizeAiApiKey,
  requireConfiguredUserAiAgent,
  resolveUserAiAgentConfig,
} from '../db/database.js';
import logger from '../utils/logger.js';
import {
  evaluateMarkdownStandardsOnComparison,
  formatMarkdownStandardsForLlm,
} from './markdownStandardParser.js';

export interface AnalyzedFinding {
  severity: SeverityLevel;
  category: FindingCategory;
  title: string;
  description: string;
  productionImpact: string;
  recommendation: string;
  filePath: string;
  lineNumber: number | null;
  codeSnippet: string | null;
  ruleId: string;
  source: 'static_engine' | 'ai_llm';
  suggestedCode?: string | null;
}

export interface AnalysisResult {
  engineUsed: AiProviderType;
  riskScore: number;
  productionVerdict: ProductionVerdict;
  riskBreakdown: RiskScoreBreakdown;
  summary: string;
  findings: AnalyzedFinding[];
  majorChanges: MajorProductionChange[];
  appliedStandards: AppliedCodingStandard[];
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
}

interface DiffRule {
  id: string;
  severity: SeverityLevel;
  category: FindingCategory;
  title: string;
  description: string;
  productionImpact: string;
  recommendation: string;
  matchOn: 'add' | 'del';
  pattern: RegExp;
  fileFilter?: RegExp;
  skipTestFiles?: boolean;
}

const TEST_FILE_PATTERN = /(^|\/)(__tests__|tests?|spec|mocks?|fixtures?)(\/|\.)|\.(test|spec)\.[jt]sx?$/i;
const NON_CODE_DOC_OR_ASSET_PATTERN =
  /\.(?:md|markdown|txt|rst|adoc|css|scss|sass|less|svg|png|jpg|jpeg|gif|ico|webp|woff2?|ttf|eot|lock)$/i;
const DOC_META_FILE_PATTERN =
  /(?:^|\/)(?:README|CHANGELOG|LICENSE|CODEGUARD_[^/]*|AI_CODE_REVIEW_CONTEXT)[^/]*$/i;

const DIFF_RULES: DiffRule[] = [
  {
    id: 'SEC-SECRET-KEY',
    severity: 'critical',
    category: 'config_secrets',
    title: 'Hardcoded Secret or API Credential Detected',
    description: 'A credential, private key, or API token appears hardcoded directly in committed source code.',
    productionImpact: 'Exposes production credentials in Git history, enabling unauthorized access and account takeover.',
    recommendation: 'Revoke and rotate the exposed credential immediately, then load it via environment variables or a secrets manager.',
    matchOn: 'add',
    pattern: /(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9\-_]{16,}|sk_live_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:api_?key|secret_?key|jwt_?secret|db_?password|auth_?token)\s*[:=]\s*['"`][A-Za-z0-9_\-/+=]{12,}['"`])/i,
  },
  {
    id: 'SEC-TLS-DISABLED',
    severity: 'critical',
    category: 'security',
    title: 'TLS Certificate Verification Disabled',
    description: 'SSL/TLS certificate validation is explicitly disabled in network or client configuration.',
    productionImpact: 'Allows Man-in-the-Middle (MitM) interception of production API calls and database traffic.',
    recommendation: 'Remove rejectUnauthorized: false / verify=False / NODE_TLS_REJECT_UNAUTHORIZED=0 and install valid CA certificates.',
    matchOn: 'add',
    pattern: /(rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]0['"]|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true)/i,
    skipTestFiles: true,
  },
  {
    id: 'SEC-SQL-INJECTION',
    severity: 'critical',
    category: 'security',
    title: 'Potential SQL Injection via Unparameterized Query Interpolation',
    description: 'Dynamic string interpolation or concatenation is used inside an SQL statement.',
    productionImpact: 'Attackers can read, corrupt, or delete entire production database tables via crafted inputs.',
    recommendation: 'Use parameterized prepared statements or ORM query bindings instead of template interpolation.',
    matchOn: 'add',
    pattern: /((?:SELECT\s+(?:\*|[a-zA-Z0-9_.,\s`"[\]]+)\s+FROM|INSERT\s+INTO|UPDATE\s+[a-zA-Z0-9_."`[\]]+\s+SET|DELETE\s+FROM)\b[^;\n]*(?:\$\{[^}]+\}|'\s*\+\s*[a-zA-Z_$]|\+\s*[a-zA-Z_$][a-zA-Z0-9_.]*\s*\+\s*')|f["']\s*(?:SELECT\s+.+?\s+FROM|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM)\b[^"']*\{[^}]+\})/i,
    skipTestFiles: true,
  },
  {
    id: 'SEC-RCE-EVAL',
    severity: 'critical',
    category: 'security',
    title: 'Arbitrary Code or Shell Execution Risk',
    description: 'Use of eval(), new Function(), shell=True, or unescaped shell execution was introduced.',
    productionImpact: 'Can lead to Remote Code Execution (RCE) on production servers if user-controlled values reach this path.',
    recommendation: 'Replace eval/shell execution with safe structured parsers or execFile/spawn with shell: false and allowlisted arguments.',
    matchOn: 'add',
    pattern: /(\beval\s*\(|new\s+Function\s*\(|shell\s*:\s*true|shell\s*=\s*True|yaml\.load\s*\([^)]*\)(?!.*SafeLoader))/,
    skipTestFiles: true,
  },
  {
    id: 'DB-DESTRUCTIVE-SQL',
    severity: 'critical',
    category: 'database',
    title: 'Destructive Database Schema or Data Operation',
    description: 'A destructive SQL operation (DROP TABLE/COLUMN, TRUNCATE, or unqualified DELETE/UPDATE) was added.',
    productionImpact: 'Running this migration or query in production can cause irreversible data loss or immediate application outages.',
    recommendation: 'Verify backup/rollback plans, add explicit WHERE clauses, or use zero-downtime multi-step expand/contract migrations.',
    matchOn: 'add',
    pattern: /\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE\s+TABLE|ALTER\s+TABLE\s+\S+\s+DROP|DELETE\s+FROM\s+[a-zA-Z0-9_."`]+\s*;)/i,
    skipTestFiles: true,
  },
  {
    id: 'PROD-AUTH-REMOVED',
    severity: 'critical',
    category: 'production_breaking',
    title: 'Authentication or Authorization Guard Removed',
    description: 'An authentication, permission check, or middleware verification line was removed compared to the parent commit.',
    productionImpact: 'May expose sensitive production endpoints or administrative actions to unauthenticated users.',
    recommendation: 'Confirm whether this guard removal is intentional and ensure equivalent authorization middleware remains enforced.',
    matchOn: 'del',
    pattern: /(requireAuth|authenticate|isAuthenticated|verifyToken|verifyJwt|checkPermission|authorize\(|@UseGuards|jwt\.verify)/,
    skipTestFiles: true,
  },
  {
    id: 'PROD-PROCESS-EXIT',
    severity: 'high',
    category: 'production_breaking',
    title: 'Hard Process Termination in Application Code',
    description: 'process.exit() or sys.exit() added in application code can abruptly crash the worker/container.',
    productionImpact: 'Drops in-flight production requests, corrupts transactions, and triggers CrashLoopBackOff restarts.',
    recommendation: 'Throw a structured error or trigger graceful shutdown handlers instead of abrupt process termination.',
    matchOn: 'add',
    pattern: /(process\.exit\s*\(|sys\.exit\s*\(|os\.Exit\s*\()/,
    fileFilter: /\.(ts|tsx|js|jsx|py|go)$/i,
    skipTestFiles: true,
  },
  {
    id: 'SEC-XSS-HTML',
    severity: 'high',
    category: 'security',
    title: 'Unsafe Raw HTML Injection (XSS Risk)',
    description: 'Direct DOM HTML insertion (dangerouslySetInnerHTML, innerHTML, document.write) was added.',
    productionImpact: 'Allows Cross-Site Scripting (XSS) attacks if unsanitized user data is rendered in client browsers.',
    recommendation: 'Use safe framework text bindings or sanitize HTML strictly with DOMPurify before rendering.',
    matchOn: 'add',
    pattern: /(dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\()/,
    skipTestFiles: true,
  },
  {
    id: 'SEC-CORS-WILDCARD',
    severity: 'high',
    category: 'security',
    title: 'Permissive Wildcard CORS or Disabled JWT Expiration',
    description: 'Wildcard CORS origin or disabled JWT expiration check detected.',
    productionImpact: 'Weakens session/origin boundaries and allows expired tokens or arbitrary origins in production.',
    recommendation: 'Restrict CORS origins to explicit allowlisted domains and enforce token expiration.',
    matchOn: 'add',
    pattern: /(origin\s*:\s*['"]\*['"]|ignoreExpiration\s*:\s*true|ALLOW_ALL_ORIGINS\s*=\s*True)/,
    skipTestFiles: true,
  },
  {
    id: 'REL-ERROR-SWALLOWED',
    severity: 'high',
    category: 'reliability',
    title: 'Empty Catch Block Swallowing Runtime Errors',
    description: 'An exception handler catches errors without logging, rethrowing, or executing fallback recovery.',
    productionImpact: 'Silently hides production failures, making outages and data inconsistencies nearly impossible to diagnose.',
    recommendation: 'Log the error with structured context or propagate a typed error response.',
    matchOn: 'add',
    pattern: /catch\s*(\([^)]*\))?\s*\{\s*(\/\/.*)?\}|except(\s+Exception)?(\s+as\s+\w+)?:\s*pass\b/,
    skipTestFiles: true,
  },
  {
    id: 'REL-ERROR-HANDLER-REMOVED',
    severity: 'high',
    category: 'reliability',
    title: 'Error Handling / Try-Catch Guard Removed',
    description: 'A try/catch or promise .catch error handler from the parent commit was removed.',
    productionImpact: 'Uncaught exceptions or unhandled promise rejections can crash the Node/Python runtime in production.',
    recommendation: 'Ensure callers or global error middleware handle exceptions safely for this code path.',
    matchOn: 'del',
    pattern: /(\.catch\s*\(|try\s*\{|catch\s*\([^)]*\)\s*\{)/,
    skipTestFiles: true,
  },
  {
    id: 'PROD-LOCALHOST-HARDCODED',
    severity: 'high',
    category: 'config_secrets',
    title: 'Hardcoded Localhost / Loopback Endpoint in Code',
    description: 'A localhost or 127.0.0.1 URL was committed directly in code or deployment configuration.',
    productionImpact: 'Service calls will fail in production containers/cloud environments where services reside on separate hosts.',
    recommendation: 'Parameterize service URLs via environment variables with safe production defaults.',
    matchOn: 'add',
    pattern: /(https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?)/i,
    fileFilter: /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rb|php|cs|java|rs|ya?ml|tf|conf)$/i,
    skipTestFiles: true,
  },
  {
    id: 'PERF-SYNC-IO',
    severity: 'high',
    category: 'performance',
    title: 'Synchronous Blocking File/Process I/O Added',
    description: 'Synchronous filesystem or command execution (readFileSync, writeFileSync, execSync) blocks the event loop.',
    productionImpact: 'Under production concurrency, blocking calls freeze all other incoming HTTP/WebSocket requests.',
    recommendation: 'Use async non-blocking equivalents (fs.promises.readFile, execFile async) in request or runtime paths.',
    matchOn: 'add',
    pattern: /\b(readFileSync|writeFileSync|appendFileSync|existsSync|execSync|spawnSync)\s*\(/,
    skipTestFiles: true,
  },
  {
    id: 'PERF-INFINITE-LOOP',
    severity: 'high',
    category: 'bug_logic',
    title: 'Potential Unbounded Loop (while true)',
    description: 'An explicit while(true) / while True loop was introduced in changed code.',
    productionImpact: 'If exit conditions are missed under edge-case data, CPU spikes to 100% and hangs the service.',
    recommendation: 'Add a bounded iteration limit, timeout guard, or event-driven termination condition.',
    matchOn: 'add',
    pattern: /\b(while\s*\(\s*true\s*\)|while\s+True\s*:|for\s*\(\s*;\s*;\s*\))/,
    skipTestFiles: true,
  },
  {
    id: 'DB-UNBOUNDED-QUERY',
    severity: 'medium',
    category: 'performance',
    title: 'Unbounded Query or SELECT * Without Limit',
    description: 'A database query fetches all columns (SELECT *) or calls .find() / .findMany() without pagination/limit.',
    productionImpact: 'Large production tables can exhaust server memory (OOM) and degrade database latency.',
    recommendation: 'Select only required columns and enforce explicit LIMIT / take / pagination bounds.',
    matchOn: 'add',
    pattern: /(SELECT\s+\*\s+FROM\s+(?!.*LIMIT)|\.(findAll|findMany)\s*\(\s*\)|\.find\s*\(\s*\{\s*\}\s*\))/i,
    skipTestFiles: true,
  },
  {
    id: 'PERF-AWAIT-IN-LOOP',
    severity: 'medium',
    category: 'performance',
    title: 'Sequential Await Inside Loop (N+1 Latency Risk)',
    description: 'Asynchronous network or DB awaits appear inside a loop body.',
    productionImpact: 'Serializes I/O operations linearly, causing request timeouts when collection sizes grow in production.',
    recommendation: 'Batch queries or run bounded concurrent promises via Promise.all / p-limit.',
    matchOn: 'add',
    pattern: /(for\s*\([^)]*\)\s*\{[^}]*\bawait\b|\.forEach\s*\(\s*async\b)/,
    skipTestFiles: true,
  },
  {
    id: 'BUG-UNSAFE-JSON-PARSE',
    severity: 'medium',
    category: 'bug_logic',
    title: 'JSON.parse Without Visible Guard',
    description: 'JSON.parse() added on potentially untrusted or external payload data.',
    productionImpact: 'Malformed input throws a SyntaxError that can crash request processing if not wrapped in try/catch.',
    recommendation: 'Wrap JSON.parse() in try/catch with schema validation or return a safe fallback.',
    matchOn: 'add',
    pattern: /\bJSON\.parse\s*\(/,
    skipTestFiles: true,
  },
  {
    id: 'BUG-LOGICAL-AND-OR-CRASH',
    severity: 'high',
    category: 'bug_logic',
    title: 'Null Guard Uses && Instead of || Before Property Access',
    description: 'Condition checks "!x && !x[0]" or "!x && !x.length", which dereferences "x" when "x" is null/undefined or silently skips empty checks.',
    productionImpact: 'Throws TypeError: Cannot read properties of null/undefined at runtime when the guarded value is missing.',
    recommendation: 'Use logical OR (||) so missing containers return safely before indexing properties.',
    matchOn: 'add',
    pattern: /\bif\s*\(\s*!([A-Za-z_$][A-Za-z0-9_$]*)\s*&&\s*!\1\s*(?:\[\s*\d+\s*\]|\.(?:length|size)\b)/,
    skipTestFiles: true,
  },
  {
    id: 'PROD-ENV-REMOVED',
    severity: 'medium',
    category: 'production_breaking',
    title: 'Environment Configuration Key Removed',
    description: 'An environment variable entry or process.env reference was removed from configuration.',
    productionImpact: 'If production deployment scripts or services still expect this variable, startup or runtime calls may fail.',
    recommendation: 'Verify all deployment manifests and dependent services no longer require the removed environment variable.',
    matchOn: 'del',
    pattern: /(process\.env\.[A-Z0-9_]+|os\.environ\[|^[A-Z][A-Z0-9_]{2,}=)/,
    skipTestFiles: true,
  },
  {
    id: 'PROD-DOCKER-LATEST',
    severity: 'medium',
    category: 'config_secrets',
    title: 'Unpinned :latest Container Base Image',
    description: 'Dockerfile uses an unpinned :latest base image tag.',
    productionImpact: 'Upstream image updates can silently introduce breaking OS/runtime changes into production builds.',
    recommendation: 'Pin container base images to an explicit version tag or SHA256 digest.',
    matchOn: 'add',
    pattern: /^FROM\s+[^\s:]+(?::latest)?\s*$/i,
    fileFilter: /Dockerfile/i,
  },
  {
    id: 'SEC-SENSITIVE-LOG',
    severity: 'high',
    category: 'security',
    title: 'Sensitive Auth Token or Secret Written to Logs',
    description: 'Log statement directly outputs or interpolates a token, JWT, password, or secret value.',
    productionImpact: 'Exposes live bearer tokens or credentials in plain text log aggregation and monitoring dashboards.',
    recommendation: 'Remove sensitive variables from log messages or replace with a non-sensitive boolean/redacted indicator.',
    matchOn: 'add',
    pattern: /\b(?:console\.(?:log|info|warn|debug|error)|logHelper\.[A-Za-z0-9_]+|logger\.[A-Za-z0-9_]+)\s*\([^)]*(?:\$\{\s*(?:token|jwt|authToken|accessToken|refreshToken|password|secret|apiKey|privateKey)\s*\}|(?:,\s*|\+\s*)(?:token|jwt|authToken|accessToken|refreshToken|password|secret|apiKey|privateKey)\b)/i,
    skipTestFiles: true,
  },
  {
    id: 'QUAL-DEBUG-LEFTOVER',
    severity: 'low',
    category: 'code_quality',
    title: 'Debug Statement Left in Production Code',
    description: 'Debug output or breakpoint statement (debugger, console.log, pdb.set_trace) found in commit diff.',
    productionImpact: 'Clutters production logs, leaks internal payloads, or pauses execution if debugger statements trigger.',
    recommendation: 'Remove temporary debug statements or replace with a structured application logger.',
    matchOn: 'add',
    pattern: /(\bdebugger\b|pdb\.set_trace\s*\(|console\.log\s*\()/,
    skipTestFiles: true,
  },
  {
    id: 'QUAL-TS-ANY-BYPASS',
    severity: 'medium',
    category: 'code_quality',
    title: 'Type Safety Bypass (@ts-ignore / : any)',
    description: 'TypeScript type safety check was suppressed or bypassed using any / @ts-ignore.',
    productionImpact: 'Masks potential null/undefined property errors that would otherwise be caught at compile time.',
    recommendation: 'Define explicit domain interfaces instead of using any or @ts-ignore.',
    matchOn: 'add',
    pattern: /(@ts-ignore|@ts-nocheck|:\s*any\b|\bas\s+any\b)/,
    fileFilter: /\.tsx?$/i,
    skipTestFiles: true,
  },
];

function updateBlockCommentState(
  lineContent: string,
  currentlyInBlockComment: boolean
): { lineIsCommentOnly: boolean; nextInBlockComment: boolean } {
  let inComment = currentlyInBlockComment;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let hasCodeChars = false;

  for (let i = 0; i < lineContent.length; i++) {
    const ch = lineContent[i];
    const next = i + 1 < lineContent.length ? lineContent[i + 1] : '';

    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i += 1;
      }
      continue;
    }

    if (inSingle || inDouble || inTemplate) {
      hasCodeChars = true;
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === '`') inTemplate = false;
      continue;
    }

    if (ch === '/' && next === '/') {
      break;
    }
    if (ch === '/' && next === '*') {
      inComment = true;
      i += 1;
      continue;
    }
    if (ch === '#') {
      if (!/^#(?:include|define|if|ifdef|ifndef|else|elif|endif|pragma)\b/.test(lineContent.slice(i))) {
        break;
      }
    }

    if (ch === "'") {
      inSingle = true;
      hasCodeChars = true;
    } else if (ch === '"') {
      inDouble = true;
      hasCodeChars = true;
    } else if (ch === '`') {
      inTemplate = true;
      hasCodeChars = true;
    } else if (!/\s/.test(ch)) {
      hasCodeChars = true;
    }
  }

  return {
    lineIsCommentOnly: !hasCodeChars,
    nextInBlockComment: inComment,
  };
}

function analyzeDiffStatics(comparison: CommitComparisonData): AnalyzedFinding[] {
  const findings: AnalyzedFinding[] = [];
  const seenKeys = new Set<string>();

  for (const file of comparison.files) {
    const isTestFile = TEST_FILE_PATTERN.test(file.filename);
    const isDocOrAssetFile =
      NON_CODE_DOC_OR_ASSET_PATTERN.test(file.filename) ||
      DOC_META_FILE_PATTERN.test(file.filename);

    // Check critical manifest / dependency / CI deletions or edits
    if (file.filename === 'package.json' && file.status === 'modified') {
      const removedStartScript = file.hunks.some((h) =>
        h.lines.some(
          (l) => l.type === 'del' && /"(start|build|main)"\s*:/.test(l.content)
        )
      );
      if (removedStartScript) {
        findings.push({
          severity: 'high',
          category: 'production_breaking',
          title: 'Core Entrypoint or Start Script Modified/Removed in package.json',
          description: 'A critical package.json script ("start", "build", or "main") was removed or altered compared to the parent commit.',
          productionImpact: 'Production containers and CI/CD pipelines may fail to boot or build the service.',
          recommendation: 'Verify deployment Dockerfiles and CI pipelines match the updated package.json scripts.',
          filePath: file.filename,
          lineNumber: 1,
          codeSnippet: 'package.json script modification',
          ruleId: 'PROD-PKG-SCRIPT',
          source: 'static_engine',
        });
      }
    }

    if (file.status === 'removed' && /\.(sql|prisma|env\.example|ya?ml|json)$/i.test(file.filename) && !isTestFile) {
      findings.push({
        severity: 'medium',
        category: 'production_breaking',
        title: `Configuration or Schema File Deleted (${file.filename})`,
        description: `The file "${file.filename}" existed in the parent commit and was deleted in this commit.`,
        productionImpact: 'Production boot scripts, migrations, or config loaders referencing this file may crash.',
        recommendation: 'Confirm no runtime startup scripts or deployment steps depend on this deleted file.',
        filePath: file.filename,
        lineNumber: null,
        codeSnippet: `Deleted file: ${file.filename}`,
        ruleId: 'PROD-FILE-DELETED',
        source: 'static_engine',
      });
    }

    const addedLinesInFile = file.hunks.flatMap((h) =>
      h.lines.filter((l) => l.type === 'add').map((l) => l.content)
    );

    for (const hunk of file.hunks) {
      const addedLinesInHunk = hunk.lines
        .filter((l) => l.type === 'add')
        .map((l) => l.content);
      let inAddBlockComment = false;
      let inDelBlockComment = false;

      for (const line of hunk.lines) {
        if (line.type === 'context') {
          const state = updateBlockCommentState(line.content, inAddBlockComment);
          inAddBlockComment = state.nextInBlockComment;
          inDelBlockComment = state.nextInBlockComment;
          continue;
        }
        const commentState = updateBlockCommentState(
          line.content,
          line.type === 'add' ? inAddBlockComment : inDelBlockComment
        );
        if (line.type === 'add') {
          inAddBlockComment = commentState.nextInBlockComment;
        } else {
          inDelBlockComment = commentState.nextInBlockComment;
        }
        const isCommentLine =
          commentState.lineIsCommentOnly ||
          /^\s*(?:\/\/|\/\*|\*|\#(?!include|define))/.test(line.content);

        for (const rule of DIFF_RULES) {
          if (rule.matchOn !== line.type) continue;
          if (isDocOrAssetFile && rule.id !== 'SEC-SECRET-KEY') continue;
          if (rule.skipTestFiles && isTestFile) continue;
          if (rule.fileFilter && !rule.fileFilter.test(file.filename)) continue;
          if (isCommentLine && rule.id !== 'SEC-SECRET-KEY') continue;

          const match = line.content.match(rule.pattern);
          if (match) {
            // Skip "removed" warnings when the same guard/handler/env key is still present on an added line (modified, not removed)
            if (rule.id === 'PROD-AUTH-REMOVED') {
              const token = match[1];
              if (token && addedLinesInFile.some((addLine) => addLine.includes(token))) {
                continue;
              }
            } else if (rule.id === 'REL-ERROR-HANDLER-REMOVED') {
              if (addedLinesInHunk.some((addLine) => rule.pattern.test(addLine))) {
                continue;
              }
            } else if (rule.id === 'PROD-ENV-REMOVED') {
              const rawToken = match[1] || '';
              const envKey = rawToken.endsWith('=')
                ? rawToken
                : rawToken;
              if (envKey && addedLinesInFile.some((addLine) => addLine.includes(envKey))) {
                continue;
              }
            }

            const lineNum = line.type === 'add' ? line.newLineNumber : line.oldLineNumber;
            const dedupeKey = `${rule.id}:${file.filename}:${lineNum ?? 0}`;
            if (seenKeys.has(dedupeKey)) continue;
            seenKeys.add(dedupeKey);

            // Avoid excessive noise per rule per file (cap : any noise at 1/file & 3/review; allow up to 5 unsafe JSON parses per file)
            if (rule.id === 'QUAL-TS-ANY-BYPASS') {
              const sameFileAny = findings.filter(
                (f) => f.ruleId === rule.id && f.filePath === file.filename
              ).length;
              const totalAny = findings.filter((f) => f.ruleId === rule.id).length;
              if (sameFileAny >= 1 || totalAny >= 3) continue;
            } else {
              const limit = rule.id === 'BUG-UNSAFE-JSON-PARSE' ? 5 : 3;
              const sameRuleCount = findings.filter(
                (f) => f.ruleId === rule.id && f.filePath === file.filename
              ).length;
              if (sameRuleCount >= limit) continue;
            }

            if (
              rule.id === 'SEC-XSS-HTML' &&
              /\.innerHTML\s*=\s*(?:''|""|``)\s*;?/.test(line.content)
            ) {
              continue;
            }
            if (
              rule.id === 'SEC-SENSITIVE-LOG' &&
              /\b(?:redacted|masked|\*\*\*|hasToken|tokenMissing|isTokenValid)\b/i.test(line.content)
            ) {
              continue;
            }
            if (
              rule.id === 'QUAL-DEBUG-LEFTOVER' &&
              /\bconsole\.log\s*\(/.test(line.content) &&
              /(?:^|\/)(?:log-helper|logger)\.[jt]s$/i.test(file.filename)
            ) {
              continue;
            }

            findings.push({
              severity: rule.severity,
              category: rule.category,
              title: rule.title,
              description: rule.description,
              productionImpact: rule.productionImpact,
              recommendation: rule.recommendation,
              filePath: file.filename,
              lineNumber: lineNum,
              codeSnippet: line.content.trim().slice(0, 1000),
              ruleId: rule.id,
              source: 'static_engine',
            });
          }
        }
      }

      // Multi-line production crash check: non-returning `if (!x) { ... }` guard followed by `x.prop` dereference
      if (!isTestFile && /\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs)$/i.test(file.filename)) {
        const currentHunkLines = hunk.lines.filter((l) => l.type !== 'del');
        for (let idx = 0; idx < currentHunkLines.length; idx++) {
          const cur = currentHunkLines[idx];
          if (cur.type !== 'add' || cur.newLineNumber === null) continue;
          const guardMatch = cur.content.match(/^\s*if\s*\(\s*!\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)\s*\{\s*$/);
          if (!guardMatch) continue;
          const ident = guardMatch[1];

          let closeIdx = -1;
          let depth = 1;
          const blockLines: string[] = [cur.content];
          for (let j = idx + 1; j < Math.min(currentHunkLines.length, idx + 12); j++) {
            const bodyTxt = currentHunkLines[j].content;
            blockLines.push(bodyTxt);
            for (const ch of bodyTxt) {
              if (ch === '{') depth += 1;
              else if (ch === '}') depth -= 1;
            }
            if (depth <= 0) {
              closeIdx = j;
              break;
            }
          }
          if (closeIdx === -1) continue;
          const innerBody = blockLines.slice(1, -1).join('\n');
          if (/\b(?:return|throw|break|continue)\b/.test(innerBody)) continue;
          if (new RegExp(`\\b${ident}\\s*=`).test(innerBody)) continue;
          if (/^\s*\}\s*else\b/.test(currentHunkLines[closeIdx].content)) continue;

          const derefRegex = new RegExp(`\\b${ident}(?:\\.[A-Za-z_$]|\\[|\\()`);
          const followSlice = currentHunkLines.slice(closeIdx + 1, closeIdx + 7);
          if (followSlice.some((fl) => derefRegex.test(fl.content))) {
            const dedupeKey = `BUG-NULL-DEREF-AFTER-CHECK:${file.filename}:${cur.newLineNumber}`;
            if (!seenKeys.has(dedupeKey)) {
              seenKeys.add(dedupeKey);
              findings.push({
                severity: 'high',
                category: 'bug_logic',
                title: `Null/Undefined Dereference After Unreturned "${ident}" Guard`,
                description: `The guard "if (!${ident})" does not return or throw before "${ident}" is accessed immediately afterward.`,
                productionImpact: `Throws TypeError at runtime when "${ident}" is null or undefined.`,
                recommendation: `Return early or throw an explicit error inside the "if (!${ident})" block before accessing "${ident}".`,
                filePath: file.filename,
                lineNumber: cur.newLineNumber,
                codeSnippet: blockLines.join('\n'),
                ruleId: 'BUG-NULL-DEREF-AFTER-CHECK',
                source: 'static_engine',
              });
            }
          }
        }
      }
    }
  }

  return findings;
}

const DB_FILE_PATTERN = /(^|\/)(migrations?|prisma|drizzle|alembic|db|schema)[^/]*\/|\.(sql|prisma)$/i;
const INFRA_FILE_PATTERN =
  /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|\.gitlab-ci\.ya?ml|Procfile|vercel\.json|render\.ya?ml|fly\.toml|nginx[^/]*\.conf)$|(^|\/)(\.github\/workflows|k8s|kubernetes|helm|terraform|infra)\/|\.tf$/i;
const DEP_FILE_PATTERN =
  /(^|\/)(package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|requirements[^/]*\.txt|pyproject\.toml|go\.mod|Cargo\.toml|Gemfile(\.lock)?|pom\.xml|\.nvmrc|\.node-version)$/i;
const AUTH_SEC_FILE_PATTERN =
  /(^|\/)[^/]*(auth|jwt|oauth|rbac|permission|guard|middleware|security|cors|webhook|token)[^/]*\.(ts|tsx|js|jsx|py|go|java|rb|cs)$/i;
const CONFIG_FILE_PATTERN =
  /(^|\/)(\.env[^/]*|tsconfig\.json|next\.config\.[^/]+|vite\.config\.[^/]+|webpack\.config\.[^/]+)$|(^|\/)config\/[^/]+/i;
const API_ROUTE_FILE_PATTERN =
  /(^|\/)(routes?|controllers?|endpoints?|api|graphql)[^/]*\/|\.(graphql|gql|proto)$|openapi[^/]*\.(ya?ml|json)$/i;

export function detectMajorProductionChanges(
  comparison: CommitComparisonData,
  findings: AnalyzedFinding[]
): MajorProductionChange[] {
  const majorChanges: MajorProductionChange[] = [];
  const nonTestFiles = comparison.files.filter((f) => !TEST_FILE_PATTERN.test(f.filename));

  // 1. Database Schema & Migration Changes
  const dbFiles = nonTestFiles.filter((f) => DB_FILE_PATTERN.test(f.filename));
  const dbFindings = findings.filter((f) => f.category === 'database');
  if (dbFiles.length > 0 || dbFindings.length > 0) {
    const affectedFiles = Array.from(
      new Set([...dbFiles.map((f) => f.filename), ...dbFindings.map((f) => f.filePath)])
    );
    const hasDestructive =
      dbFindings.some((f) => f.severity === 'critical') ||
      dbFiles.some(
        (f) =>
          f.status === 'removed' ||
          /\b(DROP|TRUNCATE|ALTER\s+TABLE)/i.test(f.patch)
      );
    majorChanges.push({
      id: 'MAJOR-DATABASE',
      area: 'database',
      impactLevel: hasDestructive ? 'critical' : 'high',
      title: `Database Schema or Migration Changes (${affectedFiles.length} file${affectedFiles.length === 1 ? '' : 's'})`,
      summary: hasDestructive
        ? 'Destructive or schema-altering SQL/ORM changes detected across branch diff.'
        : 'Database schema, migration, or query structure files were modified.',
      productionImpact:
        'Schema changes or table locks in production can cause downtime, failed queries on older app replicas, or irreversible data loss if rollback is needed.',
      rolloutChecklist: [
        'Take a verified snapshot/backup of the production database before deployment.',
        'Test migration forward and rollback steps on staging with production-like volume.',
        'Ensure backward compatibility for zero-downtime rolling deploys (expand-and-contract).',
      ],
      affectedFiles: affectedFiles.slice(0, 10),
      metrics: `${dbFiles.length} schema/migration file(s), ${dbFindings.length} DB finding(s)`,
    });
  }

  // 2. Infrastructure, Containers & CI/CD
  const infraFiles = nonTestFiles.filter((f) => INFRA_FILE_PATTERN.test(f.filename));
  if (infraFiles.length > 0) {
    const hasCriticalInfra = findings.some(
      (f) => f.severity === 'critical' && infraFiles.some((inf) => inf.filename === f.filePath)
    );
    majorChanges.push({
      id: 'MAJOR-INFRASTRUCTURE',
      area: 'infrastructure',
      impactLevel: hasCriticalInfra ? 'critical' : 'high',
      title: `Infrastructure, Container, or CI/CD Pipeline Modified (${infraFiles.length} file${infraFiles.length === 1 ? '' : 's'})`,
      summary:
        'Deployment manifests, Dockerfiles, Terraform, or CI/CD workflow definitions differ between branches.',
      productionImpact:
        'Misconfigured ports, entrypoints, base images, or pipeline steps can prevent containers from booting or break automated production deployments.',
      rolloutChecklist: [
        'Validate container build and startup locally/in staging before merging.',
        'Verify exposed ports, healthcheck endpoints, and memory/CPU limits.',
        'Confirm CI/CD environment secrets and deploy branch triggers are intact.',
      ],
      affectedFiles: infraFiles.map((f) => f.filename).slice(0, 10),
      metrics: `${infraFiles.length} infra/pipeline file(s)`,
    });
  }

  // 3. Dependencies & Runtime Versions
  const depFiles = nonTestFiles.filter((f) => DEP_FILE_PATTERN.test(f.filename));
  if (depFiles.length > 0) {
    const pkgModified = depFiles.find((f) => f.filename.endsWith('package.json'));
    const scriptsOrEnginesChanged = pkgModified
      ? /"(scripts|engines|main|dependencies)"\s*:/.test(pkgModified.patch)
      : false;
    const totalDepChurn = depFiles.reduce((s, f) => s + f.additions + f.deletions, 0);
    majorChanges.push({
      id: 'MAJOR-DEPENDENCIES',
      area: 'dependencies',
      impactLevel: scriptsOrEnginesChanged || totalDepChurn > 120 ? 'high' : 'medium',
      title: `Dependencies or Runtime Manifests Updated (${depFiles.length} file${depFiles.length === 1 ? '' : 's'})`,
      summary:
        'Package manifests, lockfiles, or runtime version constraints changed between branches.',
      productionImpact:
        'Upgraded or removed libraries can introduce breaking runtime APIs, native build failures, or altered transitive dependencies in production.',
      rolloutChecklist: [
        'Run a clean install (npm ci / lockfile-frozen install) and full production build.',
        'Verify Node/Python/Go runtime version compatibility in production images.',
        'Smoke-test critical flows that rely on upgraded packages.',
      ],
      affectedFiles: depFiles.map((f) => f.filename).slice(0, 10),
      metrics: `+${depFiles.reduce((s, f) => s + f.additions, 0)}/-${depFiles.reduce(
        (s, f) => s + f.deletions,
        0
      )} lines`,
    });
  }

  // 4. Security, Auth & Permission Boundaries
  const authFiles = nonTestFiles.filter((f) => AUTH_SEC_FILE_PATTERN.test(f.filename));
  const secFindings = findings.filter(
    (f) =>
      f.category === 'security' ||
      f.category === 'config_secrets' ||
      f.ruleId === 'PROD-AUTH-REMOVED'
  );
  if (authFiles.length > 0 || secFindings.length > 0) {
    const affectedFiles = Array.from(
      new Set([...authFiles.map((f) => f.filename), ...secFindings.map((f) => f.filePath)])
    );
    const hasCriticalSec = secFindings.some((f) => f.severity === 'critical');
    majorChanges.push({
      id: 'MAJOR-SECURITY-AUTH',
      area: 'security_auth',
      impactLevel: hasCriticalSec ? 'critical' : 'high',
      title: `Authentication, Authorization, or Security Controls Impacted (${affectedFiles.length} file${affectedFiles.length === 1 ? '' : 's'})`,
      summary: hasCriticalSec
        ? 'Critical security risks or auth guard removals detected in the branch diff.'
        : 'Files handling authentication, tokens, CORS, or security middleware were modified.',
      productionImpact:
        'Changes to auth guards, token verification, or secrets handling can expose protected production endpoints or lock out legitimate users.',
      rolloutChecklist: [
        'Audit every removed or modified auth middleware/guard line.',
        'Verify JWT/OAuth validation, CORS allowlists, and webhook signature checks.',
        'Rotate any credentials flagged by secret detection before release.',
      ],
      affectedFiles: affectedFiles.slice(0, 10),
      metrics: `${secFindings.length} security/secret finding(s)`,
    });
  }

  // 5. Environment & Runtime Configuration
  const configFiles = nonTestFiles.filter((f) => CONFIG_FILE_PATTERN.test(f.filename));
  const envFindings = findings.filter((f) => f.ruleId === 'PROD-ENV-REMOVED');
  if (configFiles.length > 0 || envFindings.length > 0) {
    const affectedFiles = Array.from(
      new Set([...configFiles.map((f) => f.filename), ...envFindings.map((f) => f.filePath)])
    );
    majorChanges.push({
      id: 'MAJOR-CONFIGURATION',
      area: 'configuration',
      impactLevel: envFindings.length > 0 ? 'high' : 'medium',
      title: `Runtime Configuration or Environment Variables Changed (${affectedFiles.length} file${affectedFiles.length === 1 ? '' : 's'})`,
      summary:
        'Application config files, build settings, or environment variable references differ from the base branch.',
      productionImpact:
        'Missing or renamed environment variables in production secrets managers can cause startup crashes or silent misconfiguration.',
      rolloutChecklist: [
        'Compare .env.example / config schemas against production secret stores.',
        'Provision any newly required env keys in production before rollout.',
      ],
      affectedFiles: affectedFiles.slice(0, 10),
      metrics: `${affectedFiles.length} config file(s)`,
    });
  }

  // 6. API Routes & Contracts
  const apiFiles = nonTestFiles.filter((f) => API_ROUTE_FILE_PATTERN.test(f.filename));
  if (apiFiles.length > 0) {
    const apiDeletions = apiFiles.reduce((s, f) => s + f.deletions, 0);
    const hasRemovedApiFile = apiFiles.some((f) => f.status === 'removed');
    const hasHighApiFinding = findings.some(
      (f) =>
        (f.severity === 'critical' || f.severity === 'high') &&
        apiFiles.some((af) => af.filename === f.filePath)
    );
    if (hasRemovedApiFile || hasHighApiFinding || apiDeletions >= 15 || apiFiles.length >= 2) {
      majorChanges.push({
        id: 'MAJOR-API-CONTRACTS',
        area: 'api_contracts',
        impactLevel: hasRemovedApiFile || hasHighApiFinding ? 'high' : 'medium',
        title: `API Endpoints or Service Contracts Modified (${apiFiles.length} file${apiFiles.length === 1 ? '' : 's'})`,
        summary:
          'Backend route handlers, controllers, or API schemas were added, removed, or substantially altered.',
        productionImpact:
          'Breaking request/response contract changes or removed endpoints can break frontend clients, mobile apps, or external webhooks in production.',
        rolloutChecklist: [
          'Verify API payload backward compatibility for existing production clients.',
          'Check HTTP status codes, validation rules, and error payloads.',
        ],
        affectedFiles: apiFiles.map((f) => f.filename).slice(0, 10),
        metrics: `+${apiFiles.reduce((s, f) => s + f.additions, 0)}/-${apiDeletions} lines`,
      });
    }
  }

  // 7. Large Blast Radius / Core File Deletions
  const deletedCodeFiles = nonTestFiles.filter(
    (f) => f.status === 'removed' && /\.(ts|tsx|js|jsx|py|go|java|rb|cs|sql|ya?ml|json)$/i.test(f.filename)
  );
  const heavyChurnFiles = nonTestFiles.filter((f) => f.additions + f.deletions >= 150);
  const totalChurn = comparison.totalAdditions + comparison.totalDeletions;
  const isLargeBlastRadius =
    comparison.files.length >= 15 || totalChurn >= 500 || deletedCodeFiles.length > 0 || heavyChurnFiles.length >= 2;

  if (isLargeBlastRadius) {
    const impacted = Array.from(
      new Set([
        ...deletedCodeFiles.map((f) => f.filename),
        ...heavyChurnFiles.map((f) => f.filename),
      ])
    );
    const highImpact =
      deletedCodeFiles.length > 0 || comparison.files.length >= 25 || totalChurn >= 1000;
    majorChanges.push({
      id: 'MAJOR-BLAST-RADIUS',
      area: 'core_architecture',
      impactLevel: highImpact ? 'high' : 'medium',
      title:
        deletedCodeFiles.length > 0
          ? `Deleted Source/Config Files & Large Diff Blast Radius (${comparison.files.length} files)`
          : `Large Change Blast Radius Across ${comparison.files.length} Files (+${comparison.totalAdditions}/-${comparison.totalDeletions})`,
      summary:
        deletedCodeFiles.length > 0
          ? `${deletedCodeFiles.length} non-test file(s) removed and ${heavyChurnFiles.length} high-churn file(s) modified.`
          : `Substantial multi-file changes (${totalChurn} total changed lines) increase regression surface area.`,
      productionImpact:
        'Large cross-cutting diffs and deleted modules heighten the chance of runtime import errors, edge-case regressions, and partial-deploy mismatches.',
      rolloutChecklist: [
        'Verify no remaining runtime imports or cron/startup scripts reference deleted files.',
        'Run end-to-end smoke tests and monitor production error rates/latency post-deploy.',
        'Consider staged or canary rollout if traffic volume is high.',
      ],
      affectedFiles: (impacted.length > 0 ? impacted : nonTestFiles.map((f) => f.filename)).slice(0, 10),
      metrics: `${comparison.files.length} files, +${comparison.totalAdditions}/-${comparison.totalDeletions}`,
    });
  }

  const rank: Record<MajorProductionChange['impactLevel'], number> = {
    critical: 1,
    high: 2,
    medium: 3,
  };
  return majorChanges.sort((a, b) => rank[a.impactLevel] - rank[b.impactLevel]);
}

function getPromptFilePriority(filename: string): number {
  const lower = filename.toLowerCase();
  if (/(^|\/)(?:auth|validator|security|middleware|socket|redis|db|payment|billing)[^/]*\./.test(lower)) return 0;
  if (/(^|\/)(?:routes?|controllers?|services?|process|handlers?|index|main|app)\b/.test(lower)) return 1;
  if (/\.(?:ts|tsx|js|jsx|py|go|java|rb|cs|sql|prisma)$/i.test(lower) && !/(?:constant|lock|fixture|seed|mock)/.test(lower)) return 2;
  if (/(?:constant|config|schema|package\.json|tsconfig|dockerfile)/i.test(lower)) return 3;
  return 4;
}

function formatCompactDiffForPrompt(files: DiffFile[], maxChars = 120000): string {
  const prioritized = [...files].sort(
    (a, b) => getPromptFilePriority(a.filename) - getPromptFilePriority(b.filename)
  );
  const chunks: string[] = [];
  let total = 0;

  for (const f of prioritized) {
    const header = `\n=== FILE: ${f.filename} (${f.status}, +${f.additions}/-${f.deletions}) ===\n`;
    let body = '';
    if (f.hunks.length > 0) {
      const hunkTexts: string[] = [];
      for (const hunk of f.hunks) {
        hunkTexts.push(hunk.header);
        for (const l of hunk.lines) {
          if (l.type === 'add') {
            hunkTexts.push(`L${l.newLineNumber ?? '?'} + ${l.content}`);
          } else if (l.type === 'del') {
            hunkTexts.push(`L${l.oldLineNumber ?? '?'} - ${l.content}`);
          } else {
            hunkTexts.push(`L${l.newLineNumber ?? l.oldLineNumber ?? '?'}   ${l.content}`);
          }
        }
      }
      body = hunkTexts.join('\n');
    } else {
      body = f.patch || '(binary or empty diff)';
    }

    const isBulkDataFile = /(?:constant|lock\.json|\.lock$|fixture|seed)/i.test(f.filename);
    if (isBulkDataFile && body.length > 14000) {
      body = `${body.slice(0, 14000)}\n... [bulk data/constants truncated to preserve source code budget]`;
    }

    const entry = header + body;
    if (total + entry.length > maxChars) {
      const remaining = maxChars - total;
      if (remaining > 400) {
        chunks.push(entry.slice(0, remaining) + '\n... [diff truncated]');
      }
      break;
    }
    chunks.push(entry);
    total += entry.length;
  }

  return chunks.join('\n');
}

interface LlmJsonOutput {
  summary?: string;
  riskAdjustment?: number;
  findings?: Array<{
    severity?: string;
    category?: string;
    title?: string;
    description?: string;
    productionImpact?: string;
    recommendation?: string;
    filePath?: string;
    lineNumber?: number | null;
    codeSnippet?: string | null;
    suggestedCode?: string | null;
  }>;
}

export function normalizeSeverity(val?: string, context = '', category = ''): SeverityLevel {
  const s = (val || '').toLowerCase().trim();
  const base = s === 'critical' || s === 'high' || s === 'medium' || s === 'low' ? s : 'medium';
  const text = `${context} ${category}`.toLowerCase();

  const syntaxOrTypeIssue = /(syntax|type error|type mismatch|typescript|type safety|missing (type|import)|incorrect import|wrong import|compile error|formatting|lint rule|code style|import order|relative import|naming convention)/.test(text);
  if (syntaxOrTypeIssue) return 'medium';

  const criticalProductionIssue = /(remote code execution|sql injection|hardcoded (secret|credential|api key)|credential exposure|auth(?:entication|orization)? bypass|authentication guard removed|data loss|destructive (sql|database|migration)|untrusted deserialization)/.test(text);
  if (criticalProductionIssue) return 'critical';

  const productionFailureIssue = /(crash loop|process crash|outage|unhandled (exception|promise rejection)|runtime failure|service failure|timeout in production|request hangs|deadlock|unbounded loop|memory exhaustion|oom|certificate|mitm|xss|unsafe html)/.test(text);
  if (productionFailureIssue) return 'high';

  if (/debug statement|console\.log|commented code|formatting-only|trailing whitespace/.test(text)) return 'low';
  return base;
}

export function normalizeCategory(val?: string): FindingCategory {
  const c = (val || '').toLowerCase();
  const valid: FindingCategory[] = [
    'production_breaking',
    'security',
    'performance',
    'bug_logic',
    'database',
    'reliability',
    'config_secrets',
    'code_quality',
  ];
  return valid.includes(c as FindingCategory) ? (c as FindingCategory) : 'bug_logic';
}

export interface AiModelOption {
  id: string;
  label: string;
  isDefault?: boolean;
}

export const PROVIDER_MODEL_CATALOG: Record<AiProviderType, AiModelOption[]> = {
  builtin: [
    {
      id: 'default',
      label: 'Default Model (Built-in Auto-Safe Engine)',
      isDefault: true,
    },
    { id: 'builtin-strict-production', label: 'Built-in Strict Production Shield' },
    { id: 'builtin-fast-diff', label: 'Built-in Fast Diff Scanner' },
  ],
  openai: [
    { id: 'default', label: 'Default Model (Auto: gpt-4o-mini -> gpt-4o)', isDefault: true },
    { id: 'gpt-4o-mini', label: 'gpt-4o-mini (Fast & Cost-Effective)' },
    { id: 'gpt-4o', label: 'gpt-4o (Deep Flagship Review)' },
    { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini (Latest Fast Coding Model)' },
    { id: 'gpt-4.1', label: 'gpt-4.1 (High-Precision Architecture)' },
    { id: 'o4-mini', label: 'o4-mini (Reasoning Model)' },
  ],
  gemini: [
    {
      id: 'default',
      label: 'Default Model (Auto: gemini-3.5-flash-lite -> gemini-3.5-flash)',
      isDefault: true,
    },
    { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Latest Fast Default)' },
    { id: 'gemini-3.5-flash', label: 'gemini-3.5-flash (Balanced Next-Gen)' },
    { id: 'gemini-3.5-pro', label: 'gemini-3.5-pro (Deep Context Reasoning)' },
    { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash (Legacy Compatibility)' },
  ],
  anthropic: [
    {
      id: 'default',
      label: 'Default Model (Auto: claude-3-5-sonnet-latest -> claude-3-5-haiku-latest)',
      isDefault: true,
    },
    { id: 'claude-3-5-sonnet-latest', label: 'claude-3-5-sonnet-latest (Balanced Default)' },
    { id: 'claude-3-7-sonnet-latest', label: 'claude-3-7-sonnet-latest (Extended Coding)' },
    { id: 'claude-3-5-haiku-latest', label: 'claude-3-5-haiku-latest (Ultra Fast)' },
    { id: 'claude-opus-4-20250514', label: 'claude-opus-4-20250514 (Deepest Reasoning)' },
  ],
  custom: [
    {
      id: 'default',
      label: 'Default Model (Auto: gpt-4o-mini / local endpoint fallback)',
      isDefault: true,
    },
    { id: 'llama3.1', label: 'llama3.1 (Ollama / OpenAI-Compatible)' },
    { id: 'qwen2.5-coder:14b', label: 'qwen2.5-coder:14b (Local Code Model)' },
    { id: 'deepseek-coder-v2', label: 'deepseek-coder-v2 (Local Diff Review)' },
    { id: 'gpt-4o-mini', label: 'gpt-4o-mini (Gateway Proxy Default)' },
  ],
};

const PROVIDER_FALLBACK_MODELS: Record<AiProviderType, string[]> = {
  builtin: ['builtin-auto'],
  openai: ['gpt-4o-mini', 'gpt-4o'],
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash'],
  anthropic: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
  custom: ['gpt-4o-mini', 'llama3.1'],
};

const AUTO_MODEL_ALIASES = new Set(['', 'default', 'auto', 'any', 'recommended']);

export function resolveModelCandidates(
  provider: AiProviderType,
  requestedModel?: string
): string[] {
  const cleaned = (requestedModel || '').trim();
  const defaults = PROVIDER_FALLBACK_MODELS[provider] || ['gpt-4o-mini'];
  const candidates: string[] = [];

  if (cleaned && !AUTO_MODEL_ALIASES.has(cleaned.toLowerCase())) {
    candidates.push(cleaned);
  }
  for (const fb of defaults) {
    if (!candidates.includes(fb)) {
      candidates.push(fb);
    }
  }
  return candidates;
}

const LLM_REQUEST_TIMEOUT_MS = 18_000;

class ProviderHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readProviderErrorDetail(res: Response): Promise<string> {
  try {
    const raw = await res.text();
    if (!raw.trim()) return '';
    let msg = '';
    try {
      const parsed = JSON.parse(raw) as {
        error?: { message?: string; code?: string };
        message?: string;
      };
      msg = parsed.error?.message || parsed.message || raw;
    } catch {
      msg = raw;
    }
    return msg
      .replace(/sk-[A-Za-z0-9_-]{10,}/g, 'sk-***')
      .replace(/AIza[A-Za-z0-9_-]{10,}/g, 'AIza***')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
  } catch {
    return '';
  }
}

export async function testAiProviderConnection(params: {
  provider: Exclude<AiProviderType, 'builtin'>;
  apiKey: string;
  baseUrl?: string;
}): Promise<{ ok: true; provider: AiProviderType; message: string }> {
  const apiKey = normalizeAiApiKey(params.apiKey);
  if (!apiKey) {
    throw new Error('Please enter an API key before testing.');
  }
  const timeoutSignal = AbortSignal.timeout(12_000);
  const { provider, baseUrl } = params;

  if (provider === 'openai' || provider === 'custom') {
    const base =
      provider === 'custom' && baseUrl?.trim()
        ? baseUrl.trim().replace(/\/+$/, '')
        : 'https://api.openai.com/v1';
    const res = await fetch(`${base}/models`, {
      method: 'GET',
      signal: timeoutSignal,
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) {
      const detail = await readProviderErrorDetail(res);
      throw new ProviderHttpError(
        res.status,
        `AI provider returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`
      );
    }
    return {
      ok: true,
      provider,
      message: `${provider === 'openai' ? 'OpenAI' : 'Custom AI'} API key is valid and ready.`,
    };
  }

  if (provider === 'gemini') {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { method: 'GET', signal: timeoutSignal }
    );
    if (!res.ok) {
      const detail = await readProviderErrorDetail(res);
      throw new ProviderHttpError(
        res.status,
        `Gemini API returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`
      );
    }
    return { ok: true, provider, message: 'Google Gemini API key is valid and ready.' };
  }

  const res = await fetch('https://api.anthropic.com/v1/models', {
    method: 'GET',
    signal: timeoutSignal,
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
  });
  if (!res.ok) {
    const detail = await readProviderErrorDetail(res);
    throw new ProviderHttpError(
      res.status,
      `Anthropic API returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`
    );
  }
  return { ok: true, provider, message: 'Anthropic Claude API key is valid and ready.' };
}

async function invokeSingleProviderCall(params: {
  provider: AiProviderType;
  apiKey: string;
  model: string;
  baseUrl: string;
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
  jsonMode: boolean;
}): Promise<string> {
  const { provider, model, baseUrl, systemPrompt, userPrompt, temperature, jsonMode } =
    params;
  const apiKey = normalizeAiApiKey(params.apiKey);
  const timeoutSignal = AbortSignal.timeout(LLM_REQUEST_TIMEOUT_MS);

  if (provider === 'openai' || provider === 'custom') {
    const endpoint =
      provider === 'custom' && baseUrl
        ? `${baseUrl.replace(/\/+$/, '')}/chat/completions`
        : 'https://api.openai.com/v1/chat/completions';
    const isReasoningModel = /^o\d/i.test(model);

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: timeoutSignal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        ...(isReasoningModel ? {} : { temperature }),
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const detail = await readProviderErrorDetail(res);
      throw new ProviderHttpError(
        res.status,
        `AI provider returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`
      );
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return json.choices?.[0]?.message?.content || '';
  }

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: timeoutSignal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 8192,
        temperature,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });
    if (!res.ok) {
      const detail = await readProviderErrorDetail(res);
      throw new ProviderHttpError(
        res.status,
        `Anthropic API returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`
      );
    }
    const json = (await res.json()) as {
      content?: Array<{ text?: string }>;
    };
    return json.content?.[0]?.text || '';
  }

  if (provider === 'gemini') {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        signal: timeoutSignal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generationConfig: {
            temperature,
            maxOutputTokens: 8192,
            ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }],
            },
          ],
        }),
      }
    );
    if (!res.ok) {
      const detail = await readProviderErrorDetail(res);
      throw new ProviderHttpError(
        res.status,
        `Gemini API returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`
      );
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return json.candidates?.[0]?.content?.parts?.[0]?.text || '';
  }

  return '';
}

async function discoverGeminiGenerateContentModels(apiKey: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
        normalizeAiApiKey(apiKey)
      )}`,
      { method: 'GET', signal: AbortSignal.timeout(8_000) }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const eligible = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => (m.name || '').replace(/^models\//, '').trim())
      .filter(
        (id) =>
          /^gemini-/i.test(id) &&
          !/(embedding|imagen|veo|tts|audio|live|robotics|aqa|vision)/i.test(id)
      );

    // Prefer flash-lite / flash / pro newest versions first
    eligible.sort((a, b) => {
      const score = (id: string): number => {
        if (/flash-lite/i.test(id)) return 0;
        if (/flash/i.test(id)) return 1;
        if (/pro/i.test(id)) return 2;
        return 3;
      };
      const diff = score(a) - score(b);
      return diff !== 0 ? diff : b.localeCompare(a);
    });
    return eligible;
  } catch {
    return [];
  }
}

export async function invokeLlmPrompt(params: {
  provider: AiProviderType;
  apiKey: string;
  model: string;
  baseUrl: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  jsonMode?: boolean;
}): Promise<string> {
  if (params.provider === 'builtin') {
    return '';
  }

  const candidates = [...resolveModelCandidates(params.provider, params.model)];
  const tried = new Set<string>();
  let discoveredGemini = false;
  let lastError: unknown;

  for (let i = 0; i < candidates.length; i++) {
    const candidateModel = candidates[i];
    if (tried.has(candidateModel)) continue;
    tried.add(candidateModel);

    try {
      const output = await invokeSingleProviderCall({
        provider: params.provider,
        apiKey: params.apiKey,
        model: candidateModel,
        baseUrl: params.baseUrl,
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        temperature: params.temperature ?? 0.1,
        jsonMode: params.jsonMode ?? true,
      });
      if (output && output.trim()) {
        return output;
      }
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.warn('AI model invocation failed; attempting fallback model if available', {
        provider: params.provider,
        model: candidateModel,
        error: errMsg,
      });
      if (err instanceof ProviderHttpError && (err.status === 401 || err.status === 403)) {
        throw err;
      }
      if (
        params.provider === 'gemini' &&
        err instanceof ProviderHttpError &&
        err.status === 404
      ) {
        const recMatch = errMsg.match(/use\s+models\/([a-z0-9._-]+)/i);
        if (recMatch?.[1] && !tried.has(recMatch[1]) && !candidates.includes(recMatch[1])) {
          candidates.splice(i + 1, 0, recMatch[1]);
        }
        if (!discoveredGemini) {
          discoveredGemini = true;
          const liveModels = await discoverGeminiGenerateContentModels(params.apiKey);
          for (const liveId of liveModels) {
            if (!tried.has(liveId) && !candidates.includes(liveId)) {
              candidates.push(liveId);
            }
          }
        }
      }
    }
  }

  if (lastError) {
    throw lastError;
  }
  return '';
}

function normalizeDiffFilePath(filePath: string): string {
  return filePath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function matchMultiLineBlockInDiff(
  snippet: string,
  matchedFile: DiffFile,
  preferredLineNumber: number | null
): { lineNumber: number } | null {
  const snippetLines = snippet
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim());
  while (snippetLines.length > 0 && snippetLines[0] === '') snippetLines.shift();
  while (snippetLines.length > 0 && snippetLines[snippetLines.length - 1] === '') snippetLines.pop();
  if (snippetLines.length <= 1) return null;

  const candidates: Array<{ lineNumber: number; dist: number }> = [];
  for (const hunk of matchedFile.hunks) {
    const currentLines = hunk.lines.filter((line) => line.type !== 'del');
    for (let start = 0; start <= currentLines.length - snippetLines.length; start++) {
      const windowSlice = currentLines.slice(start, start + snippetLines.length);
      const matchesAll = windowSlice.every(
        (line, offset) => line.content.trim() === snippetLines[offset]
      );
      if (!matchesAll) continue;
      if (!windowSlice.some((line) => line.type === 'add')) continue;
      const startLineNum = windowSlice[0].newLineNumber;
      if (startLineNum === null) continue;
      candidates.push({
        lineNumber: startLineNum,
        dist: preferredLineNumber !== null ? Math.abs(startLineNum - preferredLineNumber) : 0,
      });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.dist - b.dist);
  return { lineNumber: candidates[0].lineNumber };
}

function snippetMatchesLine(snippet: string, lineContent: string): boolean {
  const s = snippet.trim();
  const l = lineContent.trim();
  if (!s || !l) return false;
  if (s === l) return true;
  if (s.length >= 6 && (l.includes(s) || s.includes(l))) return true;
  return false;
}

export function filterAiFindingsToComparisonDiff(
  findings: AnalyzedFinding[],
  comparison: CommitComparisonData
): AnalyzedFinding[] {
  if (comparison.files.length === 0) return [];

  const fileByPath = new Map<string, DiffFile>();
  for (const file of comparison.files) {
    fileByPath.set(normalizeDiffFilePath(file.filename), file);
  }

  const scoped: AnalyzedFinding[] = [];
  for (const finding of findings) {
    const normPath = normalizeDiffFilePath(finding.filePath);
    const matchedFile =
      fileByPath.get(normPath) ||
      comparison.files.find(
        (f) => normalizeDiffFilePath(f.filename).toLowerCase() === normPath.toLowerCase()
      );
    if (!matchedFile) continue;

    if (matchedFile.hunks.length === 0) {
      if (matchedFile.status === 'added' || matchedFile.status === 'removed') {
        scoped.push({ ...finding, filePath: matchedFile.filename });
      }
      continue;
    }

    const changedLines: Array<{ lineNumber: number; content: string }> = [];
    const changedLineNumbers = new Set<number>();
    const contextLines: string[] = [];

    for (const hunk of matchedFile.hunks) {
      for (const line of hunk.lines) {
        if (line.type === 'add' && line.newLineNumber !== null) {
          changedLines.push({ lineNumber: line.newLineNumber, content: line.content });
          changedLineNumbers.add(line.newLineNumber);
        } else if (line.type === 'del' && line.oldLineNumber !== null) {
          changedLines.push({ lineNumber: line.oldLineNumber, content: line.content });
          changedLineNumbers.add(line.oldLineNumber);
        } else if (line.type === 'context') {
          contextLines.push(line.content);
        }
      }
    }

    if (changedLines.length === 0) continue;

    const snippet = (finding.codeSnippet || '').trim();
    const cleanedSuggested =
      finding.suggestedCode &&
      finding.suggestedCode.trim() &&
      finding.suggestedCode.trim() !== snippet &&
      !/\b(?:Fix|TODO)\s*\([A-Z0-9_-]+\)/i.test(finding.suggestedCode)
        ? finding.suggestedCode
        : null;

    if (finding.lineNumber !== null && changedLineNumbers.has(finding.lineNumber)) {
      if (snippet) {
        const blockMatch = matchMultiLineBlockInDiff(snippet, matchedFile, finding.lineNumber);
        if (blockMatch) {
          scoped.push({
            ...finding,
            filePath: matchedFile.filename,
            lineNumber: blockMatch.lineNumber,
            suggestedCode: cleanedSuggested,
          });
          continue;
        }
        const linesAtNumber = changedLines.filter((cl) => cl.lineNumber === finding.lineNumber);
        if (linesAtNumber.some((cl) => snippetMatchesLine(snippet, cl.content))) {
          scoped.push({ ...finding, filePath: matchedFile.filename, suggestedCode: cleanedSuggested });
          continue;
        }
        const matchedChangedLine = changedLines.find((cl) => snippetMatchesLine(snippet, cl.content));
        if (matchedChangedLine) {
          scoped.push({
            ...finding,
            filePath: matchedFile.filename,
            lineNumber: matchedChangedLine.lineNumber,
            suggestedCode: cleanedSuggested,
          });
        }
        // Reject hallucinated snippets that do not match any changed line in this file
        continue;
      }
      scoped.push({ ...finding, filePath: matchedFile.filename, suggestedCode: cleanedSuggested });
      continue;
    }

    // If lineNumber was omitted or drifted, accept only if codeSnippet matches an actual changed line or contiguous multi-line block
    if (snippet) {
      const blockMatch = matchMultiLineBlockInDiff(snippet, matchedFile, finding.lineNumber);
      if (blockMatch) {
        scoped.push({
          ...finding,
          filePath: matchedFile.filename,
          lineNumber: blockMatch.lineNumber,
          suggestedCode: cleanedSuggested,
        });
        continue;
      }
      const matchedChangedLine = changedLines.find((cl) => snippetMatchesLine(snippet, cl.content));
      if (matchedChangedLine) {
        scoped.push({
          ...finding,
          filePath: matchedFile.filename,
          lineNumber: matchedChangedLine.lineNumber,
          suggestedCode: cleanedSuggested,
        });
      }
    }
  }

  return scoped;
}

function buildPreDetectedFindingsContextBlock(
  _files: DiffFile[],
  preDetectedFindings: AnalyzedFinding[],
  maxChars = 6000
): string {
  const nonNoise = preDetectedFindings.filter(
    (f) =>
      f.ruleId !== 'QUAL-TS-ANY-BYPASS' &&
      f.ruleId !== 'QUAL-DEBUG-LEFTOVER'
  );
  if (nonNoise.length === 0) return '';

  const entries: string[] = [];
  let used = 0;

  for (const f of nonNoise.slice(0, 25)) {
    const entry = `- [${f.ruleId}] ${f.filePath}:${f.lineNumber ?? '?'} (${f.category}) — ${f.title}`;
    if (used + entry.length > maxChars) break;
    entries.push(entry);
    used += entry.length;
  }

  return entries.join('\n');
}

const SCOPE_PROMPT_DIRECTIVE =
  'CRITICAL SCOPE RULE: Only report issues directly present in or introduced by the changed (+) or removed (-) lines of the diff below. NEVER report pre-existing issues on unchanged context lines or untouched files from Repository Agent Context. Focus on high-confidence production bugs, runtime crashes (null/undefined dereference, unguarded property calls), security vulnerabilities (leaked tokens/secrets in logs, auth bypass), premature HTTP 200 responses, missing error status codes, unhandled async rejections, race conditions, and logic bugs. Do NOT pad findings with speculative architectural nitpicks, minor style comments, duplicate issues for already-flagged lines, or plain `: any` type annotations when real bugs or runtime risks exist. When a diff is small and clean, return fewer (or zero) findings rather than inventing low-value issues; prefer reporting issues that have a concrete, compilable `suggestedCode` fix in the changed code.';

function stripPromptLinePrefix(code: string): string {
  return code
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^L?\d+\s*[+-]?\s{1,3}/, ''))
    .join('\n');
}

export function partitionDiffFilesForLlmBatches(
  files: DiffFile[],
  maxFilesPerBatch = 4,
  maxCharsPerBatch = 26000,
  maxBatches = 8
): DiffFile[][] {
  if (files.length === 0) return [];
  const prioritized = [...files].sort(
    (a, b) => getPromptFilePriority(a.filename) - getPromptFilePriority(b.filename)
  );
  const fullFormattedSize = formatCompactDiffForPrompt(prioritized, 160000).length;
  if (prioritized.length <= maxFilesPerBatch && fullFormattedSize <= maxCharsPerBatch + 4000) {
    return [prioritized];
  }

  const batches: DiffFile[][] = [];
  let currentBatch: DiffFile[] = [];
  let currentChars = 0;

  for (const file of prioritized) {
    const isBulkConfig =
      /(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|^\.gitignore$)/i.test(file.filename);
    if (isBulkConfig && prioritized.length > 6) continue;

    const estLen = Math.min(
      file.patch?.length || 500,
      /(?:constant|lock\.json|\.lock$|fixture|seed)/i.test(file.filename) ? 14000 : 30000
    );

    if (
      currentBatch.length > 0 &&
      (currentBatch.length >= maxFilesPerBatch || currentChars + estLen > maxCharsPerBatch)
    ) {
      batches.push(currentBatch);
      if (batches.length >= maxBatches) break;
      currentBatch = [];
      currentChars = 0;
    }

    currentBatch.push(file);
    currentChars += estLen;
  }

  if (currentBatch.length > 0 && batches.length < maxBatches) {
    batches.push(currentBatch);
  }
  return batches.length > 0 ? batches : [prioritized];
}

async function runSingleLlmBatch(
  comparison: CommitComparisonData,
  batchFiles: DiffFile[],
  provider: AiProviderType,
  apiKey: string,
  model: string,
  baseUrl: string,
  standardsPromptText = '',
  repositoryContext = '',
  localLintContext = '',
  personalReviewMemory = '',
  preDetectedFindings: AnalyzedFinding[] = []
): Promise<{
  summary: string;
  riskAdjustment: number;
  findings: AnalyzedFinding[];
} | null> {
  const diffBudget = provider === 'gemini' ? 38000 : 30000;
  const diffText = formatCompactDiffForPrompt(batchFiles, diffBudget);
  if (!diffText.trim()) return null;

  const isBranchDiff = comparison.comparisonType === 'branch_diff';
  const batchFileSet = new Set(batchFiles.map((f) => normalizeDiffFilePath(f.filename)));
  const batchPreDetected = preDetectedFindings.filter((f) =>
    batchFileSet.has(normalizeDiffFilePath(f.filePath))
  );

  const standardsDirective = standardsPromptText
    ? ' Treat the user-selected Coding Standards (.md) below as mandatory review requirements. Check every applicable changed file against every supplied rule. Report each concrete violation as a finding with the standard title and rule, even when it is a style or project-convention issue rather than a production/security risk. Do not ignore a rule because it is not a production risk, and do not invent violations when the diff complies.'
    : '';

  const systemPrompt = isBranchDiff
    ? `You are a Principal Production Reliability & Application Security Engineer. Analyze every file in the git branch-to-branch diff comparing the base branch (typically production/main) against the target branch. Identify genuine production-breaking changes, runtime crashes (null/undefined dereferences, unguarded socket/req/room/Map accesses), security vulnerabilities (raw token/credential logging, missing auth/status checks), premature HTTP 200 responses, dead/unreachable disconnect or cleanup handlers, concurrency issues, or serious performance bottlenecks that could affect production if merged/deployed.${standardsDirective} ${SCOPE_PROMPT_DIRECTIVE} Always evaluate both exact 1-line fixes AND complete multi-line code-block fixes whenever a real production fix requires updating an entire block (such as try/catch error handling, null-check early returns, async/await flows, HTTP status/auth ordering, or cleanup blocks). Copy source code cleanly into codeSnippet and suggestedCode WITHOUT any "L123 +" line-number prefix from the diff. Never add Fix (RULE-ID), TODO(RULE-ID), review labels, or explanatory comments to suggestedCode. Only provide suggestedCode when it is a complete, syntactically valid, context-correct replacement for the exact codeSnippet; preserve the language, scope, types, imports, and existing APIs, and do not introduce undeclared names or dependencies. Do not add await unless the containing function is async. If a safe replacement cannot be determined from the diff and repository context, return suggestedCode:null. Return STRICT JSON only (no markdown fences) matching: {"summary":"concise 2-4 sentence assessment of real production risks and applicable coding-standard violations","riskAdjustment":0,"findings":[{"severity":"critical|high|medium|low","category":"production_breaking|security|performance|bug_logic|database|reliability|config_secrets|code_quality","title":"short title; include the standard title when reporting a standards violation","description":"what changed, which standard/rule it violates, and why","productionImpact":"production impact, or explain the concrete code-quality impact for a standards-only violation","recommendation":"specific fix","filePath":"path","lineNumber":12,"codeSnippet":"exact offending source line or contiguous multi-line block","suggestedCode":"exact 1-line or full multi-line replacement block matching real production code, or null when uncertain"}]}. riskAdjustment is an integer from -10 to +20 reflecting contextual production risk.`
    : `You are a Principal Production Reliability & Application Security Engineer. Analyze EVERY file shown in this diff batch comparing the latest code against its baseline. Thoroughly audit each file for genuine production-breaking bugs, runtime crashes (null/undefined dereferences, unguarded socket/req/room/Map accesses, logical && vs || bugs), security vulnerabilities (plaintext tokens/passwords in logs, bypassed auth/expiration, premature HTTP 200 responses before IP/auth validation), dead/unreachable disconnect handlers, missing HTTP 4xx/5xx status codes, unhandled async errors, race conditions, or serious performance bottlenecks.${standardsDirective} ${SCOPE_PROMPT_DIRECTIVE} Always evaluate both exact 1-line fixes AND complete multi-line code-block fixes whenever a real production fix requires updating an entire block (such as try/catch error handling, null-check early returns, async/await flows, HTTP status/auth ordering, or cleanup blocks). Copy source code cleanly into codeSnippet and suggestedCode WITHOUT any "L123 +" line-number prefix from the diff. Never add Fix (RULE-ID), TODO(RULE-ID), review labels, or explanatory comments to suggestedCode. Only provide suggestedCode when it is a complete, syntactically valid, context-correct replacement for the exact codeSnippet; preserve the language, scope, types, imports, and existing APIs, and do not introduce undeclared names or dependencies. Do not add await unless the containing function is async. If a safe replacement cannot be determined from the diff and repository context, return suggestedCode:null. Return STRICT JSON only (no markdown fences) matching: {"summary":"concise 2-3 sentence assessment of real production risks and applicable coding-standard violations","riskAdjustment":0,"findings":[{"severity":"critical|high|medium|low","category":"production_breaking|security|performance|bug_logic|database|reliability|config_secrets|code_quality","title":"short title; include the standard title when reporting a standards violation","description":"what changed, which standard/rule it violates, and why","productionImpact":"production impact, or explain the concrete code-quality impact for a standards-only violation","recommendation":"specific fix","filePath":"path","lineNumber":12,"codeSnippet":"exact offending source line or contiguous multi-line block","suggestedCode":"exact 1-line or full multi-line replacement block matching real production code, or null when uncertain"}]}. riskAdjustment is an integer from -10 to +20 reflecting contextual production risk.`;

  const standardsBlock = standardsPromptText
    ? `\nUser-Selected Coding Standards (.md) — REQUIRED FOR THIS REVIEW:\n${standardsPromptText}\nEnd of selected coding standards.\n`
    : '';
  const repositoryContextBlock = repositoryContext.trim()
    ? `\nRepository Agent Context & Project Architecture Specs (apply repo-level requirements below; do not invent diff lines from untouched files):\n${repositoryContext.slice(0, 12000)}\n`
    : '';
  const localLintBlock = localLintContext.trim()
    ? `\nLocal Checker Results (summary only — do NOT waste findings repeating style lint lines):\n${localLintContext.slice(0, 3000)}\n`
    : '';
  const personalMemoryBlock = personalReviewMemory.trim()
    ? `\nPersonal Review Memory (learn from prior user decisions; do not repeat rejected code replacements unless the new approach materially addresses the rejection):\n${personalReviewMemory.slice(0, 5000)}\n`
    : '';

  const preDetectedContext = buildPreDetectedFindingsContextBlock(
    batchFiles,
    batchPreDetected
  );
  const preDetectedBlock = preDetectedContext
    ? `\nAlready Flagged High-Signal Static Findings in This Batch (do NOT duplicate; uncover deeper root-cause bugs, null dereferences, auth/HTTP response flaws, unreachable handlers, and real production fixes):\n${preDetectedContext}\n`
    : '';

  const batchFilesLabel = batchFiles.map((f) => f.filename).join(', ');
  const userPrompt = isBranchDiff
    ? `Branch Comparison: ${comparison.baseBranch} -> ${comparison.targetBranch}
Commits Ahead: ${comparison.commitsCount ?? comparison.commits?.length ?? 0}
Files In This Focused Batch (${batchFiles.length} of ${comparison.files.length}): ${batchFilesLabel}
${
  comparison.commits && comparison.commits.length > 0
    ? `Recent Commits:\n${comparison.commits
        .slice(-15)
        .map((c) => `- ${c.sha.slice(0, 7)} (${c.author}): ${c.message.split('\n')[0]}`)
        .join('\n')}`
    : ''
}
Diff:
${diffText}
${standardsBlock}${preDetectedBlock}${localLintBlock}${personalMemoryBlock}${repositoryContextBlock}`
    : `Commit: ${comparison.commitSha} (Parent: ${
        comparison.parentCommitSha || 'initial'
      })
Branch: ${comparison.branch}
Author: ${comparison.commitAuthor}
Message: ${comparison.commitMessage}
Files In This Focused Batch (${batchFiles.length} of ${comparison.files.length}): ${batchFilesLabel}
Diff:
${diffText}
${standardsBlock}${preDetectedBlock}${localLintBlock}${personalMemoryBlock}${repositoryContextBlock}`;

  const rawText = await invokeLlmPrompt({
    provider,
    apiKey,
    model,
    baseUrl,
    systemPrompt,
    userPrompt,
    temperature: 0.1,
    jsonMode: true,
  });

  if (!rawText) return null;

  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned) as LlmJsonOutput;
  const rawAiFindings: AnalyzedFinding[] = (parsed.findings || []).map((f, idx) => ({
    severity: normalizeSeverity(
      f.severity,
      `${f.title || ''} ${f.description || ''} ${f.productionImpact || ''}`,
      f.category || ''
    ),
    category: normalizeCategory(f.category),
    title: f.title || `AI Detected Risk #${idx + 1}`,
    description: f.description || 'Potential issue detected by AI review.',
    productionImpact:
      f.productionImpact || 'May cause unexpected failures or instability in production.',
    recommendation: f.recommendation || 'Review the highlighted diff carefully before deploying.',
    filePath: f.filePath || '',
    lineNumber: typeof f.lineNumber === 'number' ? f.lineNumber : null,
    codeSnippet: f.codeSnippet ? stripPromptLinePrefix(f.codeSnippet) : null,
    ruleId: `AI-${normalizeCategory(f.category).toUpperCase()}`,
    source: 'ai_llm',
    suggestedCode:
      typeof f.suggestedCode === 'string' && f.suggestedCode.trim()
        ? stripPromptLinePrefix(f.suggestedCode)
        : null,
  }));
  const aiFindings = filterAiFindingsToComparisonDiff(rawAiFindings, {
    ...comparison,
    files: batchFiles,
  });

  const rawAdj =
    typeof parsed.riskAdjustment === 'number' && Number.isFinite(parsed.riskAdjustment)
      ? Math.round(parsed.riskAdjustment)
      : 0;
  const riskAdjustment = Math.max(-10, Math.min(20, rawAdj));

  return {
    summary: parsed.summary || '',
    riskAdjustment,
    findings: aiFindings,
  };
}

async function runLlmAnalysis(
  comparison: CommitComparisonData,
  provider: AiProviderType,
  apiKey: string,
  model: string,
  baseUrl: string,
  standardsPromptText = '',
  repositoryContext = '',
  localLintContext = '',
  personalReviewMemory = '',
  preDetectedFindings: AnalyzedFinding[] = []
): Promise<{
  summary: string;
  riskAdjustment: number;
  findings: AnalyzedFinding[];
} | null> {
  const batches = partitionDiffFilesForLlmBatches(comparison.files);
  if (batches.length === 0) return null;

  if (batches.length === 1) {
    return runSingleLlmBatch(
      comparison,
      batches[0],
      provider,
      apiKey,
      model,
      baseUrl,
      standardsPromptText,
      repositoryContext,
      localLintContext,
      personalReviewMemory,
      preDetectedFindings
    );
  }

  const batchResults: Array<{
    summary: string;
    riskAdjustment: number;
    findings: AnalyzedFinding[];
  }> = [];

  for (let i = 0; i < batches.length; i += 3) {
    const wave = batches.slice(i, i + 3);
    const settled = await Promise.allSettled(
      wave.map((batchFiles) =>
        runSingleLlmBatch(
          comparison,
          batchFiles,
          provider,
          apiKey,
          model,
          baseUrl,
          standardsPromptText,
          repositoryContext,
          localLintContext,
          personalReviewMemory,
          preDetectedFindings
        )
      )
    );

    for (const outcome of settled) {
      if (outcome.status === 'fulfilled' && outcome.value) {
        batchResults.push(outcome.value);
      } else if (outcome.status === 'rejected') {
        const err = outcome.reason;
        if (err instanceof ProviderHttpError && (err.status === 401 || err.status === 403)) {
          throw err;
        }
        if (i === 0 && batchResults.length === 0 && wave.length === 1) {
          throw err;
        }
        logger.warn('LLM batch failed; continuing with remaining file batches', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  if (batchResults.length === 0) return null;

  const combinedFindings: AnalyzedFinding[] = [];
  const byCat = new Map<string, AnalyzedFinding>();
  const byTopic = new Map<string, AnalyzedFinding>();
  const summaries: string[] = [];
  let adjSum = 0;

  for (const res of batchResults) {
    appendUniqueFindings(combinedFindings, res.findings, byCat, byTopic);
    if (res.summary.trim()) summaries.push(res.summary.trim());
    adjSum += res.riskAdjustment;
  }

  const avgAdj = Math.max(-10, Math.min(20, Math.round(adjSum / batchResults.length)));
  return {
    summary: Array.from(new Set(summaries)).slice(0, 3).join(' '),
    riskAdjustment: avgAdj,
    findings: combinedFindings,
  };
}

export function calculateProductionRiskScore(input: {
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  majorChanges: MajorProductionChange[];
  files: DiffFile[];
  totalAdditions: number;
  totalDeletions: number;
  aiAdjustment?: number;
  policy?: RiskScoringPolicy;
}): {
  riskScore: number;
  productionVerdict: ProductionVerdict;
  riskBreakdown: RiskScoreBreakdown;
} {
  const policy = input.policy || DEFAULT_RISK_SCORING_POLICY;
  const factors: RiskScoreFactor[] = [];

  const findingsScore =
    input.criticalCount * policy.criticalWeight +
    input.highCount * policy.highWeight +
    input.mediumCount * policy.mediumWeight +
    input.lowCount * policy.lowWeight;

  if (findingsScore > 0) {
    const parts: string[] = [];
    if (input.criticalCount > 0) {
      parts.push(`${input.criticalCount} critical × ${policy.criticalWeight}`);
    }
    if (input.highCount > 0) {
      parts.push(`${input.highCount} high × ${policy.highWeight}`);
    }
    if (input.mediumCount > 0) {
      parts.push(`${input.mediumCount} medium × ${policy.mediumWeight}`);
    }
    if (input.lowCount > 0) {
      parts.push(`${input.lowCount} low × ${policy.lowWeight}`);
    }
    factors.push({
      label: 'Line-Level Risk Findings',
      points: findingsScore,
      detail: parts.join(', '),
    });
  }

  const majorChangesScore = input.majorChanges.reduce(
    (sum, mc) =>
      sum + (mc.impactLevel === 'critical' ? 20 : mc.impactLevel === 'high' ? 10 : 4),
    0
  );
  if (majorChangesScore > 0) {
    factors.push({
      label: 'Major Production Areas',
      points: majorChangesScore,
      detail: `${input.majorChanges.length} area(s): ${input.majorChanges
        .map((m) => `${m.area} (${m.impactLevel})`)
        .join(', ')}`,
    });
  }

  const fileCount = input.files.length;
  const totalChurn = input.totalAdditions + input.totalDeletions;
  const deletedNonTestFiles = input.files.filter(
    (f) => f.status === 'removed' && !TEST_FILE_PATTERN.test(f.filename)
  ).length;

  let blastRadiusRaw = 0;
  const blastDetails: string[] = [];
  if (fileCount >= 25) {
    blastRadiusRaw += 8;
    blastDetails.push(`${fileCount} files (+8)`);
  } else if (fileCount >= 10) {
    blastRadiusRaw += 4;
    blastDetails.push(`${fileCount} files (+4)`);
  }
  if (totalChurn >= 1000) {
    blastRadiusRaw += 8;
    blastDetails.push(`${totalChurn} lines churn (+8)`);
  } else if (totalChurn >= 400) {
    blastRadiusRaw += 4;
    blastDetails.push(`${totalChurn} lines churn (+4)`);
  }
  if (deletedNonTestFiles > 0) {
    blastRadiusRaw += 4;
    blastDetails.push(`${deletedNonTestFiles} deleted file(s) (+4)`);
  }

  const blastRadiusScore = Math.min(15, blastRadiusRaw);
  if (blastRadiusScore > 0) {
    factors.push({
      label: 'Change Blast Radius',
      points: blastRadiusScore,
      detail: blastDetails.join(', '),
    });
  }

  const aiAdjustmentScore = Math.max(-10, Math.min(20, Math.round(input.aiAdjustment || 0)));
  if (aiAdjustmentScore !== 0) {
    factors.push({
      label: 'AI Contextual Adjustment',
      points: aiAdjustmentScore,
      detail:
        aiAdjustmentScore > 0
          ? 'LLM escalated contextual production risk'
          : 'LLM mitigated contextual production risk',
    });
  }

  const rawTotal = Math.max(
    0,
    findingsScore + majorChangesScore + blastRadiusScore + aiAdjustmentScore
  );
  let finalScore = Math.min(100, rawTotal);

  const hasCriticalMajor = input.majorChanges.some((mc) => mc.impactLevel === 'critical');
  const hasHighMajor = input.majorChanges.some((mc) => mc.impactLevel === 'high');
  const hasCountRules =
    policy.blockCriticalCount !== undefined ||
    policy.blockHighCount !== undefined ||
    policy.blockMediumCount !== undefined ||
    policy.blockLowCount !== undefined ||
    policy.reviewCriticalCount !== undefined ||
    policy.reviewHighCount !== undefined ||
    policy.reviewMediumCount !== undefined ||
    policy.reviewLowCount !== undefined ||
    policy.blockOnCriticalAreaChanges !== undefined ||
    policy.reviewOnMajorChanges !== undefined ||
    policy.maxDeletedFilesBeforeBlock !== undefined;

  let floorApplied = false;
  let productionVerdict: ProductionVerdict = 'SAFE_TO_DEPLOY';

  if (hasCountRules) {
    const blockCritical = policy.blockCriticalCount ?? 1;
    const blockHigh = policy.blockHighCount ?? 4;
    const blockMedium = policy.blockMediumCount ?? 0;
    const blockLow = policy.blockLowCount ?? 0;
    const reviewCritical = policy.reviewCriticalCount ?? 1;
    const reviewHigh = policy.reviewHighCount ?? 1;
    const reviewMedium = policy.reviewMediumCount ?? 3;
    const reviewLow = policy.reviewLowCount ?? 0;
    const maxDeletedBlock = policy.maxDeletedFilesBeforeBlock ?? 0;
    const blockOnCriticalArea = Boolean(policy.blockOnCriticalAreaChanges);
    const reviewOnMajor = policy.reviewOnMajorChanges ?? true;

    const blockReasons: string[] = [];
    if (blockCritical > 0 && input.criticalCount >= blockCritical) {
      blockReasons.push(`${input.criticalCount} critical finding(s) ≥ block count ${blockCritical}`);
    }
    if (blockHigh > 0 && input.highCount >= blockHigh) {
      blockReasons.push(`${input.highCount} high finding(s) ≥ block count ${blockHigh}`);
    }
    if (blockMedium > 0 && input.mediumCount >= blockMedium) {
      blockReasons.push(`${input.mediumCount} medium finding(s) ≥ block count ${blockMedium}`);
    }
    if (blockLow > 0 && input.lowCount >= blockLow) {
      blockReasons.push(`${input.lowCount} low finding(s) ≥ block count ${blockLow}`);
    }
    if (blockOnCriticalArea && hasCriticalMajor) {
      blockReasons.push('Critical production area changes blocked by policy');
    }
    if (maxDeletedBlock > 0 && deletedNonTestFiles >= maxDeletedBlock) {
      blockReasons.push(`${deletedNonTestFiles} deleted source file(s) ≥ block count ${maxDeletedBlock}`);
    }

    const reviewReasons: string[] = [];
    if (reviewCritical > 0 && input.criticalCount >= reviewCritical) {
      reviewReasons.push(`${input.criticalCount} critical finding(s) ≥ review count ${reviewCritical}`);
    }
    if (reviewHigh > 0 && input.highCount >= reviewHigh) {
      reviewReasons.push(`${input.highCount} high finding(s) ≥ review count ${reviewHigh}`);
    }
    if (reviewMedium > 0 && input.mediumCount >= reviewMedium) {
      reviewReasons.push(`${input.mediumCount} medium finding(s) ≥ review count ${reviewMedium}`);
    }
    if (reviewLow > 0 && input.lowCount >= reviewLow) {
      reviewReasons.push(`${input.lowCount} low finding(s) ≥ review count ${reviewLow}`);
    }
    if (reviewOnMajor && (hasCriticalMajor || hasHighMajor)) {
      reviewReasons.push('Major production area changes require review');
    }

    if (blockReasons.length > 0) {
      productionVerdict = 'BLOCK_PRODUCTION';
      const minBlockScore =
        blockCritical > 0 && input.criticalCount >= blockCritical
          ? Math.max(policy.blockThreshold, 75)
          : policy.blockThreshold;
      if (finalScore < minBlockScore) {
        const delta = minBlockScore - finalScore;
        finalScore = minBlockScore;
        floorApplied = true;
        factors.push({
          label: 'Block Policy Triggered',
          points: delta,
          detail: blockReasons.join('; '),
        });
      }
    } else if (reviewReasons.length > 0) {
      productionVerdict = 'NEEDS_REVIEW';
      if (finalScore >= policy.blockThreshold) {
        finalScore = Math.max(policy.reviewThreshold, policy.blockThreshold - 1);
      } else if (finalScore < policy.reviewThreshold) {
        const delta = policy.reviewThreshold - finalScore;
        finalScore = policy.reviewThreshold;
        floorApplied = true;
        factors.push({
          label: 'Review Policy Triggered',
          points: delta,
          detail: reviewReasons.join('; '),
        });
      }
    } else {
      productionVerdict = 'SAFE_TO_DEPLOY';
      if (finalScore >= policy.reviewThreshold) {
        finalScore = Math.max(0, policy.reviewThreshold - 1);
      }
    }
  } else {
    if (input.criticalCount > 0) {
      const criticalFloor = Math.max(policy.blockThreshold, 75);
      if (finalScore < criticalFloor) {
        finalScore = criticalFloor;
        floorApplied = true;
        factors.push({
          label: 'Critical Severity Floor',
          points: criticalFloor - Math.min(100, rawTotal),
          detail: `Minimum score ${criticalFloor} enforced due to ${input.criticalCount} critical finding(s)`,
        });
      }
    } else if ((input.highCount > 0 || hasCriticalMajor || hasHighMajor) && finalScore < policy.reviewThreshold) {
      finalScore = policy.reviewThreshold;
      floorApplied = true;
      factors.push({
        label: 'Review Policy Floor',
        points: policy.reviewThreshold - Math.min(100, rawTotal),
        detail: `Minimum score ${policy.reviewThreshold} enforced due to high-impact production changes`,
      });
    }

    if (input.criticalCount > 0 || finalScore >= policy.blockThreshold) {
      productionVerdict = 'BLOCK_PRODUCTION';
    } else if (
      input.highCount > 0 ||
      hasCriticalMajor ||
      hasHighMajor ||
      finalScore >= policy.reviewThreshold
    ) {
      productionVerdict = 'NEEDS_REVIEW';
    }
  }

  return {
    riskScore: finalScore,
    productionVerdict,
    riskBreakdown: {
      findingsScore,
      majorChangesScore,
      blastRadiusScore,
      aiAdjustmentScore,
      floorApplied,
      rawTotal,
      finalScore,
      blockThreshold: policy.blockThreshold,
      reviewThreshold: policy.reviewThreshold,
      factors,
    },
  };
}

const SEVERITY_PRIORITY: Record<SeverityLevel, number> = {
  critical: 1,
  high: 2,
  medium: 3,
  low: 4,
};

function inferFindingTopicKey(finding: AnalyzedFinding): string | null {
  const text = `${finding.ruleId} ${finding.title} ${finding.description}`.toLowerCase();
  if (
    /(ts-any-bypass|forbidden pattern "(?:as |:\s*)?any"|no-explicit-any|\bany\b.*type safety)/i.test(text) ||
    (finding.codeSnippet && /(@ts-ignore|@ts-nocheck|:\s*any\b|\bas\s+any\b)/.test(finding.codeSnippet) && /\b(any|type safety|ts-ignore)\b/i.test(text))
  ) {
    return 'ts-any';
  }
  if (/(debug statement|console\.log|pdb\.set_trace|\bdebugger\b)/i.test(text)) {
    return 'debug-log';
  }
  if (/process\.env|prod-env-removed/i.test(text)) {
    return 'process-env';
  }
  if (/\beval\(|sec-rce-eval|new function/i.test(text)) {
    return 'eval-rce';
  }
  if (/json\.parse|unsafe-json-parse/i.test(text)) {
    return 'json-parse';
  }
  if (/ignoreexpiration|cors-wildcard/i.test(text)) {
    return 'cors-jwt';
  }
  if (/sql\s*injection|sec-sql-injection/i.test(text)) {
    return 'sql-injection';
  }
  if (/relative parent import|relative import/i.test(text)) {
    return 'relative-import';
  }
  if (/line length exceeds/i.test(text)) {
    return 'line-length';
  }
  if (/forbidden pattern "var"|\bvar\b.*hoisting/i.test(text)) {
    return 'no-var';
  }
  if (/settimeout/i.test(text)) {
    return 'set-timeout';
  }
  if (/no-unused-vars|unused variable/i.test(text)) {
    return 'unused-vars';
  }
  if (/null\/undefined dereference|after unreturned|unguarded.*\bguard\b|cannot read properties of null/i.test(text)) {
    return 'null-deref';
  }
  if (/empty block|no-empty/i.test(text)) {
    return 'empty-block';
  }
  if (/no-extra-boolean-cast|double negation|redundant boolean|extra boolean cast/i.test(text)) {
    return 'extra-boolean-cast';
  }
  if (/perf-sync-io|synchronous blocking|\b(?:readfilesync|writefilesync|appendfilesync|execsync|spawnsync)\b/i.test(text)) {
    return 'sync-io';
  }
  if (/sec-xss-html|unsafe raw html|dangerouslysetinnerhtml|\.innerhtml\b|document\.write/i.test(text)) {
    return 'xss-html';
  }
  if (/sec-sensitive-log|sensitive auth token|secret written to logs/i.test(text)) {
    return 'sensitive-log';
  }
  if (/rel-error-swallowed|empty catch block/i.test(text)) {
    return 'error-swallowed';
  }
  if (/prod-process-exit|hard process termination|process\.exit|sys\.exit/i.test(text)) {
    return 'process-exit';
  }
  if (/prod-localhost-hardcoded|hardcoded localhost/i.test(text)) {
    return 'localhost-hardcoded';
  }
  if (/no-useless-escape|useless escape/i.test(text)) {
    return 'useless-escape';
  }
  if (/no-undef|\bis not defined\b/i.test(text)) {
    return 'no-undef';
  }
  return null;
}

function appendUniqueFindings(
  target: AnalyzedFinding[],
  incoming: AnalyzedFinding[],
  byCategorySig: Map<string, AnalyzedFinding>,
  byTopicSig: Map<string, AnalyzedFinding>
): void {
  for (const f of incoming) {
    const normPath = normalizeDiffFilePath(f.filePath);
    const lineNum = f.lineNumber ?? 0;
    const catSig = `${normPath}:${lineNum}:${f.category}`;
    const topic = inferFindingTopicKey(f);
    let existing = byCategorySig.get(catSig);
    if (!existing && topic) {
      for (const offset of [0, -1, 1, -2, 2, -3, 3]) {
        const nearby = byTopicSig.get(`${normPath}:${Math.max(0, lineNum + offset)}:topic:${topic}`);
        if (nearby) {
          existing = nearby;
          break;
        }
      }
    }
    const topicSig = topic ? `${normPath}:${lineNum}:topic:${topic}` : null;

    if (!existing) {
      target.push(f);
      byCategorySig.set(catSig, f);
      if (topicSig) byTopicSig.set(topicSig, f);
    } else {
      if (f.suggestedCode && !existing.suggestedCode) {
        const snippetCompatible =
          !existing.codeSnippet ||
          !f.codeSnippet ||
          snippetMatchesLine(f.codeSnippet, existing.codeSnippet);
        if (
          snippetCompatible &&
          f.suggestedCode.trim() !== (existing.codeSnippet || '').trim()
        ) {
          existing.suggestedCode = f.suggestedCode;
        }
      }
      if (SEVERITY_PRIORITY[f.severity] < SEVERITY_PRIORITY[existing.severity]) {
        existing.severity = f.severity;
      }
    }
  }
}

export async function analyzeCommitComparison(
  comparison: CommitComparisonData,
  options?: {
    standards?: CodingStandardRecord[];
    standardMode?: StandardSelectionMode;
    aiProvider?: AiProviderType;
    aiModel?: string;
    repositoryContext?: string;
    localLintContext?: string;
    localLintFindings?: AnalyzedFinding[];
    personalReviewMemory?: string;
    settingsUserId?: string | null;
    policyUserId?: string | null;
    requireUserAiKey?: boolean;
  }
): Promise<AnalysisResult> {
  const settings = getRuntimeSettings(options?.settingsUserId);
  const policySettings = options?.policyUserId
    ? getRuntimeSettings(options.policyUserId)
    : settings;
  const aiAgent = options?.requireUserAiKey
    ? requireConfiguredUserAiAgent(options?.settingsUserId, options?.aiProvider)
    : resolveUserAiAgentConfig(options?.settingsUserId, options?.aiProvider);
  const effectiveProvider: AiProviderType = aiAgent.provider;
  const effectiveModel = options?.aiModel?.trim() || aiAgent.model || settings.aiModel;
  const activeStandards = options?.standards || [];
  const standardMode: StandardSelectionMode = options?.standardMode || 'default';
  const appliedStandards: AppliedCodingStandard[] = activeStandards.map((s) => ({
    id: s.id,
    title: s.title,
    fileName: s.fileName,
    language: s.language,
    mode: standardMode,
  }));

  const staticFindings = analyzeDiffStatics(comparison);
  const mdFindings = evaluateMarkdownStandardsOnComparison(comparison, activeStandards);
  const localLintFindings = options?.localLintFindings || [];
  let mergedFindings: AnalyzedFinding[] = [];
  const existingByCatSig = new Map<string, AnalyzedFinding>();
  const existingByTopicSig = new Map<string, AnalyzedFinding>();
  appendUniqueFindings(mergedFindings, staticFindings, existingByCatSig, existingByTopicSig);
  appendUniqueFindings(mergedFindings, mdFindings, existingByCatSig, existingByTopicSig);
  appendUniqueFindings(mergedFindings, localLintFindings, existingByCatSig, existingByTopicSig);
  let engineUsed: AiProviderType = options?.requireUserAiKey ? aiAgent.provider : 'builtin';
  let aiSummary = '';
  let aiAdjustment = 0;

  const standardsPromptText = formatMarkdownStandardsForLlm(activeStandards);
  if (effectiveProvider !== 'builtin' && aiAgent.apiKey) {
    try {
      const llmResult = await runLlmAnalysis(
        comparison,
        effectiveProvider,
        aiAgent.apiKey,
        effectiveModel,
        aiAgent.baseUrl,
        standardsPromptText,
        options?.repositoryContext || '',
        options?.localLintContext || '',
        options?.personalReviewMemory || '',
        mergedFindings
      );
      if (llmResult) {
        engineUsed = effectiveProvider;
        aiSummary = llmResult.summary;
        aiAdjustment = llmResult.riskAdjustment;
        appendUniqueFindings(mergedFindings, llmResult.findings, existingByCatSig, existingByTopicSig);
      }
    } catch (err) {
      if (options?.requireUserAiKey) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(
          `External AI review failed (${effectiveProvider}): ${reason}. Check your AI agent API key in Settings -> AI Engine.`
        );
      }
      logger.warn('External AI LLM analysis failed, falling back to built-in engine', {
        provider: effectiveProvider,
        model: effectiveModel,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Sort by severity
  const order: Record<SeverityLevel, number> = {
    critical: 1,
    high: 2,
    medium: 3,
    low: 4,
  };
  mergedFindings = mergedFindings.sort((a, b) => order[a.severity] - order[b.severity]);

  const criticalCount = mergedFindings.filter((f) => f.severity === 'critical').length;
  const highCount = mergedFindings.filter((f) => f.severity === 'high').length;
  const mediumCount = mergedFindings.filter((f) => f.severity === 'medium').length;
  const lowCount = mergedFindings.filter((f) => f.severity === 'low').length;

  const majorChanges = detectMajorProductionChanges(comparison, mergedFindings);
  const { riskScore, productionVerdict, riskBreakdown } = calculateProductionRiskScore({
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    majorChanges,
    files: comparison.files,
    totalAdditions: comparison.totalAdditions,
    totalDeletions: comparison.totalDeletions,
    aiAdjustment,
    policy: policySettings.riskScoringPolicy,
  });

  const shortSha = comparison.commitSha.slice(0, 7);
  const parentShort = comparison.parentCommitSha
    ? comparison.parentCommitSha.slice(0, 7)
    : 'root';

  let summary = aiSummary;
  if (!summary) {
    if (comparison.comparisonType === 'branch_diff') {
      const commitsLen = comparison.commitsCount ?? comparison.commits?.length ?? 0;
      const baseName = comparison.baseBranch || 'base';
      const targetName = comparison.targetBranch || 'target';
      if (comparison.files.length === 0 && commitsLen === 0) {
        summary = `Branches "${baseName}" and "${targetName}" have no file differences.`;
      } else if (mergedFindings.length === 0 && majorChanges.length === 0) {
        summary = `Branch diff "${baseName}" → "${targetName}" (${commitsLen} commit(s), ${comparison.files.length} file(s), +${comparison.totalAdditions}/-${comparison.totalDeletions}) revealed no major production-affecting changes or security regressions.`;
      } else {
        summary = `Branch diff "${baseName}" → "${targetName}" (${commitsLen} commit(s), ${comparison.files.length} file(s), +${comparison.totalAdditions}/-${comparison.totalDeletions}) detected ${majorChanges.length} major production-impacting area(s) and ${mergedFindings.length} finding(s) (${criticalCount} critical, ${highCount} high, ${mediumCount} medium, ${lowCount} low). Risk Score: ${riskScore}/100. Verdict: ${productionVerdict.replace(/_/g, ' ')}.`;
      }
    } else if (mergedFindings.length === 0) {
      summary = `Commit ${shortSha} (vs parent ${parentShort}) modified ${comparison.files.length} file(s) (+${comparison.totalAdditions}/-${comparison.totalDeletions}). No production-breaking patterns, security flaws, or high-risk regressions were detected.`;
    } else {
      summary = `Commit ${shortSha} (vs parent ${parentShort}) modified ${comparison.files.length} file(s) (+${comparison.totalAdditions}/-${comparison.totalDeletions}) and triggered ${mergedFindings.length} finding(s): ${criticalCount} critical, ${highCount} high, ${mediumCount} medium, ${lowCount} low. Risk Score: ${riskScore}/100. Verdict: ${productionVerdict.replace(/_/g, ' ')}.`;
    }
  }

  return {
    engineUsed,
    riskScore,
    productionVerdict,
    riskBreakdown,
    summary,
    findings: mergedFindings,
    majorChanges,
    appliedStandards,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
  };
}

function buildFocusedFindingContext(
  diffFiles: DiffFile[],
  filePath: string,
  lineNumber: number | null,
  codeSnippet: string | null
): string {
  const norm = normalizeDiffFilePath(filePath).toLowerCase();
  const df = diffFiles.find(
    (f) => normalizeDiffFilePath(f.filename).toLowerCase() === norm
  );
  if (!df || df.hunks.length === 0) return codeSnippet || '';

  const allLines = df.hunks.flatMap((h) => h.lines);
  let targetIdx =
    lineNumber !== null
      ? allLines.findIndex(
          (l) =>
            (l.type !== 'del' && l.newLineNumber === lineNumber) ||
            (l.type === 'del' && l.oldLineNumber === lineNumber)
        )
      : -1;
  if (targetIdx === -1 && codeSnippet) {
    const firstLine = codeSnippet.trim().split('\n')[0]?.trim() || '';
    if (firstLine) {
      targetIdx = allLines.findIndex((l) => l.content.trim().includes(firstLine));
    }
  }
  if (targetIdx === -1) {
    return allLines
      .slice(0, 25)
      .map((l) => {
        const prefix = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
        const num = l.type === 'del' ? l.oldLineNumber : l.newLineNumber;
        return `L${num ?? '?'} ${prefix} ${l.content}`;
      })
      .join('\n');
  }

  const start = Math.max(0, targetIdx - 10);
  const end = Math.min(allLines.length, targetIdx + 15);
  return allLines
    .slice(start, end)
    .map((l) => {
      const prefix = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
      const num = l.type === 'del' ? l.oldLineNumber : l.newLineNumber;
      return `L${num ?? '?'} ${prefix} ${l.content}`;
    })
    .join('\n');
}

export async function synthesizeMissingAiSuggestions(params: {
  findings: FindingRecord[];
  diffFiles: DiffFile[];
  provider: AiProviderType;
  apiKey: string;
  model: string;
  baseUrl: string;
}): Promise<Map<string, { suggestedCode: string; originalCode?: string }>> {
  const resultMap = new Map<string, { suggestedCode: string; originalCode?: string }>();
  if (
    params.provider === 'builtin' ||
    !params.apiKey.trim() ||
    params.findings.length === 0 ||
    params.diffFiles.length === 0
  ) {
    return resultMap;
  }

  const rank: Record<SeverityLevel, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
  };
  const prioritized = [...params.findings]
    .sort((a, b) => rank[a.severity] - rank[b.severity])
    .slice(0, 40);

  const systemPrompt =
    'You are a Senior Software & Security Engineer producing exact, production-ready code fixes for verified code review findings. ' +
    'For each finding below, output a valid replacement (`suggestedCode`) for the exact `originalCode` line or contiguous block copied verbatim from the Surrounding Diff Context. ' +
    'Preserve existing indentation, types, variable names, and imports; never add `L123 +` prefixes, markdown fences, or Fix/TODO comments. ' +
    'Never call undeclared helper methods or functions that are not already imported in the file. ' +
    'Do not add `await` unless the enclosing function is async. Only omit a fix (`suggestedCode: null`) if the file is deleted/binary or impossible to fix safely from context. ' +
    'Return STRICT JSON only: {"fixes":[{"index":0,"originalCode":"exact existing code line or block","suggestedCode":"exact fixed code line or block"}]}.';

  const chunks: FindingRecord[][] = [];
  for (let start = 0; start < prioritized.length; start += 8) {
    chunks.push(prioritized.slice(start, start + 8));
  }

  for (let waveStart = 0; waveStart < chunks.length; waveStart += 2) {
    const wave = chunks.slice(waveStart, waveStart + 2);
    await Promise.all(
      wave.map(async (chunk) => {
        const promptItems = chunk.map((f, idx) => {
          const snippetCtx = buildFocusedFindingContext(
            params.diffFiles,
            f.filePath,
            f.lineNumber,
            f.codeSnippet
          );
          return [
            `### Finding [${idx}] (${f.severity.toUpperCase()} / ${f.ruleId})`,
            `File: ${f.filePath}${f.lineNumber !== null ? `:${f.lineNumber}` : ''}`,
            `Issue: ${f.title}`,
            `Details: ${f.description}`,
            `Fix Guidance: ${f.recommendation || f.description}`,
            f.codeSnippet ? `Offending Snippet:\n${f.codeSnippet}` : '',
            `Surrounding Diff Context:\n${snippetCtx}`,
          ]
            .filter(Boolean)
            .join('\n');
        });

        try {
          const raw = await invokeLlmPrompt({
            provider: params.provider,
            apiKey: params.apiKey,
            model: params.model,
            baseUrl: params.baseUrl,
            systemPrompt,
            userPrompt: `Generate exact code fixes for these findings:\n\n${promptItems.join('\n\n')}`,
            temperature: 0.1,
            jsonMode: true,
          });
          if (!raw) return;
          const cleaned = raw
            .replace(/^```json\s*/i, '')
            .replace(/^```\s*/i, '')
            .replace(/```\s*$/i, '')
            .trim();
          const parsed = JSON.parse(cleaned) as {
            fixes?: Array<{
              index?: number;
              originalCode?: string | null;
              suggestedCode?: string | null;
            }>;
          };
          for (const fix of parsed.fixes || []) {
            if (typeof fix.index !== 'number' || !chunk[fix.index]) continue;
            if (typeof fix.suggestedCode !== 'string' || !fix.suggestedCode.trim()) continue;
            const suggestedCode = stripPromptLinePrefix(fix.suggestedCode)
              .replace(/^```[\w+-]*\r?\n/, '')
              .replace(/\r?\n```$/, '')
              .trimEnd();
            if (
              !suggestedCode.trim() ||
              /\b(?:Fix|TODO)\s*\([A-Z0-9_-]+\)/i.test(suggestedCode)
            ) {
              continue;
            }
            const originalCode =
              typeof fix.originalCode === 'string' && fix.originalCode.trim()
                ? stripPromptLinePrefix(fix.originalCode)
                    .replace(/^```[\w+-]*\r?\n/, '')
                    .replace(/\r?\n```$/, '')
                    .trimEnd()
                : undefined;
            resultMap.set(chunk[fix.index].id, { suggestedCode, originalCode });
          }
        } catch (err) {
          logger.warn('Targeted AI fix synthesis batch failed; continuing with existing suggestions', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })
    );
  }

  return resultMap;
}
