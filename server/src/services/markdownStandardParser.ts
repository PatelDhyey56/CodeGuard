import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CodingStandardRecord,
  CommitComparisonData,
  DiffFile,
  FindingCategory,
  SeverityLevel,
} from '../types/index.js';

export const SUPPORTED_LANGUAGES: Array<{ value: string; label: string }> = [
  { value: 'typescript', label: 'TypeScript' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'nodejs', label: 'Node.js / Express' },
  { value: 'react', label: 'React / TSX' },
  { value: 'python', label: 'Python' },
  { value: 'go', label: 'Go' },
  { value: 'java', label: 'Java' },
  { value: 'csharp', label: 'C# / Unity' },
  { value: 'rust', label: 'Rust' },
  { value: 'php', label: 'PHP' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'sql', label: 'SQL / Database' },
  { value: 'docker', label: 'Docker / DevOps' },
  { value: 'general', label: 'General / Multi-Language' },
];

const LANGUAGE_FILE_PATTERNS: Record<string, RegExp> = {
  typescript: /\.(ts|tsx|mts|cts)$/i,
  ts: /\.(ts|tsx|mts|cts)$/i,
  javascript: /\.(js|jsx|mjs|cjs)$/i,
  js: /\.(js|jsx|mjs|cjs)$/i,
  nodejs: /\.(ts|tsx|js|jsx|mjs|cjs)$/i,
  node: /\.(ts|tsx|js|jsx|mjs|cjs)$/i,
  react: /\.(tsx|jsx)$/i,
  python: /\.py$/i,
  py: /\.py$/i,
  go: /\.go$/i,
  java: /\.java$/i,
  csharp: /\.cs$/i,
  'c#': /\.cs$/i,
  unity: /\.cs$/i,
  rust: /\.rs$/i,
  php: /\.php$/i,
  ruby: /\.rb$/i,
  sql: /\.(sql|prisma)$/i,
  docker: /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|\.github\/workflows\/.*|\.gitlab-ci\.ya?ml)$/i,
};

const TEST_FILE_PATTERN =
  /(^|\/)(__tests__|tests?|spec|mocks?|fixtures?)(\/|\.)|\.(test|spec)\.[jt]sx?$/i;

export interface ExtractedMarkdownRule {
  id: string;
  title: string;
  description: string;
  severity: SeverityLevel;
  category: FindingCategory;
  token: string;
  targetLanguage?: string;
  checkLine: (content: string) => boolean;
}

export function languageMatchesFile(language: string, filename: string): boolean {
  const norm = language.trim().toLowerCase();
  if (!norm || norm === 'general' || norm === 'all' || norm === 'multi-language') {
    return true;
  }
  const pattern = LANGUAGE_FILE_PATTERNS[norm];
  if (!pattern) return true;
  return pattern.test(filename);
}

export function detectStandardsMatchingDiff(
  standards: CodingStandardRecord[],
  files: DiffFile[]
): CodingStandardRecord[] {
  return standards.filter((std) => {
    const norm = std.language.trim().toLowerCase();
    if (!norm || norm === 'general' || norm === 'all') return true;
    return files.some((f) => languageMatchesFile(norm, f.filename));
  });
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function inferSeverityFromLine(line: string, token: string): SeverityLevel {
  const lower = `${line} ${token}`.toLowerCase();

  if (
    /(syntax|type error|type mismatch|type safety|typescript|@ts-ignore|@ts-nocheck|:\s*any\b|\bas\s+any\b|missing (type|import)|incorrect import|wrong import|compile error|formatting|lint rule|code style|import order|naming convention)/.test(lower)
  ) {
    return 'medium';
  }
  if (/(console\.log|debugger|pdb\.set_trace|print\s*\(|debug statement|commented[- ]out|\bvar\b)/.test(lower)) {
    return 'low';
  }
  if (
    /(secret|credential|password|sql\s*injection|eval\(|new function|drop\s+table|rce|vulnerability|auth(?:entication|orization)?\s+bypass|rejectunauthorized)/.test(
      lower
    )
  ) {
    return 'critical';
  }
  if (
    /(process\.env|settimeout|blocking|sync|crash|outage|deadlock|infinite loop|xss|dangerouslysetinnerhtml)/.test(
      lower
    )
  ) {
    return 'high';
  }
  if (/(avoid|do\s+not|don't|disallow|never|must\s+not|prohibit|forbid|\bno\b)/.test(lower)) {
    return 'medium';
  }
  return 'low';
}

function inferCategoryFromLine(line: string, token: string): FindingCategory {
  const lower = `${line} ${token}`.toLowerCase();
  if (/(secret|token|password|credential|\.env|process\.env)/.test(lower)) {
    return 'config_secrets';
  }
  if (/(sql|database|drop|truncate|migration|query)/.test(lower)) {
    return 'database';
  }
  if (/(eval|xss|innerhtml|auth|permission|cors|tls|security)/.test(lower)) {
    return 'security';
  }
  if (/(sync|blocking|findobjectoftype|gameobject\.find|loop|performance)/.test(lower)) {
    return 'performance';
  }
  if (/(production|settimeout|process\.exit|crash)/.test(lower)) {
    return 'production_breaking';
  }
  return 'code_quality';
}

const SKIPPED_GENERIC_TOKENS = new Set([
  'src',
  'dist',
  'lib',
  'app',
  'index',
  'main',
  'true',
  'false',
  'null',
  'undefined',
  'string',
  'number',
  'boolean',
  'object',
  'array',
  'promise',
  'error',
  'void',
  'never',
  'unknown',
  'fetch',
  'const',
  'let',
  'async',
  'await',
  'type',
  'interface',
  'class',
  'function',
  'return',
  'import',
  'export',
  'from',
  'default',
  'try',
  'catch',
  'finally',
  'throw',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'break',
  'continue',
  'new',
  'this',
  'super',
  'extends',
  'implements',
  'public',
  'private',
  'protected',
  'static',
  'readonly',
  'enum',
  'module',
  'namespace',
  'def',
  'self',
  'none',
  'pass',
  'with',
  'yield',
  'lambda',
  'md',
  'json',
  'ts',
  'js',
  'py',
  'go',
  'php',
  'sql',
  'http',
  'https',
  'url',
  'env',
  'config',
  'react',
  'node',
  'express',
  'redis',
  'postgres',
  'req',
  'res',
  'next',
  'err',
  'data',
  'user',
  'foo',
  'bar',
  'baz',
  'latest',
  'snake_case',
  'camelcase',
  'pascalcase',
  'kebab-case',
]);

const ENV_CONFIG_FILE_PATTERN =
  /(^|\/)(env|constants|config|app-env\.config)\.[jt]sx?$|(^|\/)config\/[^/]+$|\.env(\.|$)/i;

const KNOWN_MULTIWORD_CODE_PATTERNS = new Set([
  ': any',
  'as any',
  'new function',
  'select * from',
  'rejectunauthorized: false',
  'ignoreexpiration: true',
  'allow_all_origins = true',
  'verify = false',
  'insecureskipverify: true',
]);

function buildTokenMatcher(rawToken: string): ((content: string) => boolean) | null {
  const token = rawToken.trim();
  if (!token || token.length < 2 || token.length > 64) return null;
  if (SKIPPED_GENERIC_TOKENS.has(token.toLowerCase())) return null;

  // Reject directory names, file paths, globs, JSON/config key snippets, and dot-prefixed extensions
  if (
    token.endsWith('/') ||
    token.startsWith('"') ||
    (token.includes('*') && token.toUpperCase() !== 'SELECT * FROM') ||
    /^\.[a-z0-9_.*-]+$/i.test(token) ||
    /^[a-z0-9_.<>-]+\/[a-z0-9_.<>/*-\/]+$/i.test(token)
  ) {
    return null;
  }

  // Special common coding-standard tokens
  if (token === 'var') {
    const rx = /\bvar\s+[a-zA-Z_$]/;
    return (c) => rx.test(c);
  }
  if (token === 'any' || token === ': any') {
    const rx = /:\s*any\b|\bas\s+any\b/;
    return (c) => rx.test(c);
  }
  if (token === 'console.log' || token === 'console.log()') {
    const rx = /\bconsole\.log\s*\(/;
    return (c) => rx.test(c);
  }
  if (token === 'process.env') {
    const rx = /\bprocess\.env\b/;
    return (c) => rx.test(c);
  }
  if (token === 'setTimeout' || token === 'setTimeout()') {
    const rx = /\bsetTimeout\s*\(/;
    return (c) => rx.test(c);
  }

  // Strip trailing () for matching function calls like eval() or FindObjectOfType<T>()
  const cleaned = token.replace(/<[^>]+>\(\)$/, '').replace(/\(\)$/, '');
  if (cleaned.length < 3 || SKIPPED_GENERIC_TOKENS.has(cleaned.toLowerCase())) {
    return null;
  }

  // Reject multi-word English prose or CLI commands unless it is a recognized code pattern
  if (/\s/.test(cleaned) && !KNOWN_MULTIWORD_CODE_PATTERNS.has(cleaned.toLowerCase()) && !/[(=:]/.test(cleaned)) {
    return null;
  }

  const escaped = escapeRegExp(cleaned);
  const needsLeadingBoundary = /^[a-zA-Z0-9_$]/.test(cleaned);
  const needsTrailingBoundary = /[a-zA-Z0-9_$]$/.test(cleaned);
  const rx = new RegExp(
    `${needsLeadingBoundary ? '\\b' : ''}${escaped}${needsTrailingBoundary ? '\\b' : ''}`
  );
  return (c) => rx.test(c);
}

const PROHIBITION_REGEX =
  /\b(never|avoid|do\s+not|don't|must\s+not|prohibit(?:ed)?|forbid(?:den)?|disallow(?:ed)?|no\s+(?:use\s+of\s+)?)\b/i;

const NON_CODE_PROHIBITION_VERB_REGEX =
  /\b(never|avoid|do\s+not|don't|must\s+not)\s+(rename|bake|point|commit|stage|touch|delete|push|merge|rebase)\b/i;

function stripBacktickedText(text: string): string {
  return text.replace(/`[^`]*`/g, ' ');
}

function splitOutsideBackticks(line: string, delimiters: RegExp): string[] {
  const parts: string[] = [];
  let current = '';
  let inBacktick = false;
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    if (ch === '`') {
      inBacktick = !inBacktick;
      current += ch;
      i += 1;
      continue;
    }
    if (!inBacktick) {
      const rest = line.slice(i);
      const match = rest.match(delimiters);
      if (match && match.index === 0) {
        if (current.trim()) parts.push(current.trim());
        current = '';
        i += match[0].length;
        continue;
      }
    }
    current += ch;
    i += 1;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function extractMarkdownRules(
  content: string,
  language: string,
  standardTitle: string
): ExtractedMarkdownRule[] {
  const rules: ExtractedMarkdownRule[] = [];
  const seenTokens = new Set<string>();
  const lines = content.split(/\r?\n/);
  const langTag = (language || 'GEN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'GEN';

  let inCodeFence = false;
  let idxCounter = 0;
  let currentSectionLanguage = language || 'general';

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence || !trimmed) continue;

    // Track per-file language sections inside bundled .md folder standards
    const sectionMetaMatch = trimmed.match(
      /^<!--\s*@md-file:\s*[^|>]+\|\s*lang:\s*([a-z0-9_+#.-]+)\s*-->$/i
    );
    if (sectionMetaMatch) {
      currentSectionLanguage = sectionMetaMatch[1].trim().toLowerCase() || 'general';
      continue;
    }

    const activeLangTag =
      (currentSectionLanguage || 'GEN')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 6) || langTag;

    // 1. Line length directive (e.g., "Line length <= 160 chars" or "max line length 120")
    const lineLengthMatch = trimmed.match(/line\s+length\s*(?:<=|≤|<|max(?:\s+of)?|:)?\s*(\d{2,3})/i);
    const lineLenKey = `${currentSectionLanguage}:__LINE_LENGTH__`;
    if (lineLengthMatch && !seenTokens.has(lineLenKey)) {
      const maxLen = Number(lineLengthMatch[1]);
      if (maxLen >= 60 && maxLen <= 300) {
        seenTokens.add(lineLenKey);
        idxCounter += 1;
        rules.push({
          id: `MD-${activeLangTag}-${idxCounter}`,
          title: `[${standardTitle}] Line Length Exceeds ${maxLen} Characters`,
          description: `Guideline "${standardTitle}" enforces maximum line length ≤ ${maxLen} characters.`,
          severity: 'low',
          category: 'code_quality',
          token: `line>${maxLen}`,
          targetLanguage: currentSectionLanguage,
          checkLine: (c) => c.length > maxLen,
        });
      }
    }

    // 2. Relative imports prohibition (e.g., "No deep relative imports", "Path aliases only")
    const relKey = `${currentSectionLanguage}:__RELATIVE_IMPORT__`;
    if (
      /(no\s+(deep\s+)?relative\s+imports|path\s+aliases\s+only)/i.test(trimmed) &&
      !seenTokens.has(relKey)
    ) {
      seenTokens.add(relKey);
      idxCounter += 1;
      rules.push({
        id: `MD-${activeLangTag}-${idxCounter}`,
        title: `[${standardTitle}] Relative Parent Import Violates Path Alias Rule`,
        description: `Guideline "${standardTitle}" requires path aliases instead of parent relative imports (../).`,
        severity: 'low',
        category: 'code_quality',
        token: '../',
        targetLanguage: currentSectionLanguage,
        checkLine: (c) => /\bfrom\s+['"]\.\.\//.test(c),
      });
    }

    // 3. Explicit backticked tokens on prohibition sub-clauses (never bleed across positive clauses)
    if (PROHIBITION_REGEX.test(stripBacktickedText(trimmed))) {
      const clauses = splitOutsideBackticks(
        trimmed,
        /^(?:[;|]|(?:\.(?:\*\*|\*)?\s+)|(?:\s+[—–-]\s+)|(?:,\s+))/
      );
      for (const clause of clauses) {
        const plainClause = stripBacktickedText(clause);
        if (!PROHIBITION_REGEX.test(plainClause)) continue;
        if (NON_CODE_PROHIBITION_VERB_REGEX.test(plainClause)) continue;

        const backtickMatches = Array.from(clause.matchAll(/`([^`]+)`/g));
        for (const m of backtickMatches) {
          const token = m[1].trim();
          const key = `${currentSectionLanguage}:${token.toLowerCase()}`;
          if (seenTokens.has(key)) continue;

          const beforeIdx = m.index ?? 0;
          const beforeInClause = clause.slice(0, beforeIdx).toLowerCase();
          const plainBefore = stripBacktickedText(beforeInClause);
          const afterInClause = clause.slice(beforeIdx + m[0].length).toLowerCase();

          const hasProhibitionBefore = PROHIBITION_REGEX.test(plainBefore);
          const hasPassiveProhibitionAfter =
            /^\s*(?:is|are)\s+(?:prohibited|forbidden|disallowed|banned|never\s+allowed)\b/i.test(
              afterInClause
            );

          if (!hasProhibitionBefore && !hasPassiveProhibitionAfter) {
            continue;
          }

          // Avoid treating positive alternatives ("prefer X", "always use Y") inside the same clause as forbidden
          const immediatePrefix = plainBefore.slice(-36);
          if (/(prefer|always\s+use|must\s+use|replace\s+with|use\s+central|wrapping)\s*$/i.test(immediatePrefix)) {
            continue;
          }

          const matcher = buildTokenMatcher(token);
          if (!matcher) continue;

          seenTokens.add(key);
          idxCounter += 1;
          const cleanDesc = trimmed.replace(/^[-*•\d.)\s]+/, '').slice(0, 220);
          rules.push({
            id: `MD-${activeLangTag}-${idxCounter}`,
            title: `[${standardTitle}] Forbidden Pattern "${token}"`,
            description: `Violates ${standardTitle}: "${cleanDesc}"`,
            severity: inferSeverityFromLine(trimmed, token),
            category: inferCategoryFromLine(trimmed, token),
            token,
            targetLanguage: currentSectionLanguage,
            checkLine: matcher,
          });
        }
      }
    }
  }

  return rules;
}

export function evaluateMarkdownStandardsOnComparison(
  comparison: CommitComparisonData,
  standards: CodingStandardRecord[]
): Array<{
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
  source: 'static_engine';
}> {
  if (standards.length === 0) return [];

  const findings: Array<{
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
    source: 'static_engine';
  }> = [];

  const seen = new Set<string>();

  for (const std of standards) {
    // Personal review memory is passed to the AI as context; never duplicate static rules from it
    if (std.standardKind === 'review_memory') continue;
    const rules = extractMarkdownRules(std.content, std.language, std.title);
    if (rules.length === 0) continue;

    for (const file of comparison.files) {
      if (TEST_FILE_PATTERN.test(file.filename)) continue;
      if (!languageMatchesFile(std.language, file.filename)) continue;

      for (const hunk of file.hunks) {
        for (const line of hunk.lines) {
          if (line.type !== 'add') continue;
          if (/^\s*(?:\/\/|\/\*|\*|\#(?!include|define))/.test(line.content)) continue;

          for (const rule of rules) {
            if (rule.token === 'process.env' && ENV_CONFIG_FILE_PATTERN.test(file.filename)) {
              continue;
            }
            if (
              (rule.token === 'console.log' || rule.token === 'console.log()') &&
              /(?:^|\/)(?:log-helper|logger)\.[jt]sx?$/i.test(file.filename)
            ) {
              continue;
            }
            if (!languageMatchesFile(rule.targetLanguage || std.language, file.filename)) {
              continue;
            }
            if (!rule.checkLine(line.content)) continue;

            const dedupeKey = `${rule.id}:${file.filename}:${line.newLineNumber ?? 0}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);

            // Cap noisy style/type rules per file and per review to keep signal-to-noise high
            const isAnyRule = rule.token === 'any' || rule.token === ': any';
            const isLineLenRule = rule.token.startsWith('line>');
            const isRelImportRule = rule.token === '../';
            const fileLimit = isAnyRule ? 1 : isLineLenRule ? 2 : 3;
            const reviewLimit = isAnyRule ? 5 : isLineLenRule || isRelImportRule ? 6 : 20;

            const countForRuleInFile = findings.filter(
              (f) => f.ruleId === rule.id && f.filePath === file.filename
            ).length;
            if (countForRuleInFile >= fileLimit) continue;

            const countForTokenInReview = findings.filter(
              (f) => f.title === rule.title
            ).length;
            if (countForTokenInReview >= reviewLimit) continue;

            findings.push({
              severity: rule.severity,
              category: rule.category,
              title: rule.title,
              description: rule.description,
              productionImpact: `Violates team ${std.language} coding standard "${std.fileName}" (${std.title}), increasing production maintenance or runtime risk.`,
              recommendation: `Update this line to comply with ${std.fileName} guidelines (remove or replace "${rule.token}").`,
              filePath: file.filename,
              lineNumber: line.newLineNumber,
              codeSnippet: line.content.trim().slice(0, 220),
              ruleId: rule.id,
              source: 'static_engine',
            });
          }
        }
      }
    }
  }

  return findings;
}

export function formatMarkdownStandardsForLlm(
  standards: CodingStandardRecord[],
  maxChars = 16000
): string {
  if (standards.length === 0) return '';
  const parts: string[] = [];
  let used = 0;

  for (const std of standards) {
    const header = `\n--- CODING STANDARD: ${std.title} (${std.fileName} | Language: ${std.language}) ---\n`;
    const entry = header + std.content;
    if (used + entry.length > maxChars) {
      const remaining = maxChars - used;
      if (remaining > 250) {
        parts.push(entry.slice(0, remaining) + '\n... [guideline truncated]');
      }
      break;
    }
    parts.push(entry);
    used += entry.length;
  }

  return parts.join('\n');
}

const MD_IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);

export function guessLanguageFromMarkdown(fileName: string, content = ''): string {
  const lower = `${fileName} ${content.slice(0, 600)}`.toLowerCase();
  if (/(react|jsx|hooks|component)/.test(lower)) return 'react';
  if (/(typescript|\.ts\.md|\.ts\b|tsx|tsconfig|ts[-_])/.test(lower)) return 'typescript';
  if (/(nodejs|node\.js|node[-_]|express|bull|socket\.io)/.test(lower)) return 'nodejs';
  if (/(javascript|\.js\.md|\.js\b|es6|js[-_])/.test(lower)) return 'javascript';
  if (/(python|django|fastapi|flask|pytest|\.py\b)/.test(lower)) return 'python';
  if (/(golang|\bgo[-_.]|\bgo\b|goroutine|go\.mod)/.test(lower)) return 'go';
  if (/(csharp|c#|unity|monobehaviour|\.cs\b)/.test(lower)) return 'csharp';
  if (/\bjava\b|spring|maven|gradle/.test(lower)) return 'java';
  if (/\brust\b|cargo|\.rs\b/.test(lower)) return 'rust';
  if (/\bsql\b|postgres|mysql|prisma|migration/.test(lower)) return 'sql';
  if (/docker|kubernetes|helm|terraform|ci\/cd|k8s|devops/.test(lower)) return 'docker';
  return 'general';
}

export function isIgnoredMarkdownRelativePath(relPath: string): boolean {
  const segments = relPath.split(/[\\/]+/).map((s) => s.toLowerCase());
  return segments.some((seg) => MD_IGNORED_DIRS.has(seg));
}

export async function loadSingleMarkdownFileFromPath(
  filePath: string,
  baseFolder?: string
): Promise<CodingStandardRecord> {
  const resolved = path.resolve(filePath.trim());
  const st = await fs.stat(resolved);
  if (!st.isFile()) {
    throw new Error(`Not a valid .md file: "${resolved}"`);
  }
  const content = await fs.readFile(resolved, 'utf8');
  const fileName = baseFolder
    ? path.relative(baseFolder, resolved).split(path.sep).join('/')
    : path.basename(resolved);
  const title = path.basename(resolved).replace(/\.(md|markdown|txt)$/i, '');
  const language = guessLanguageFromMarkdown(fileName, content);
  const rules = extractMarkdownRules(content, language, title);
  const ts = st.mtime.toISOString();

  return {
    id: `folder-file:${resolved}`,
    title,
    fileName,
    language,
    description: `Loaded from ${resolved}`,
    content,
    isDefault: false,
    extractedRulesCount: rules.length,
    ownerUserId: null,
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function scanMarkdownFolder(folderPath: string): Promise<{
  resolvedPath: string;
  standards: CodingStandardRecord[];
}> {
  const trimmed = folderPath.trim();
  if (!trimmed) {
    throw new Error('Markdown folder path is required.');
  }
  const resolvedPath = path.resolve(trimmed);
  let st;
  try {
    st = await fs.stat(resolvedPath);
  } catch {
    throw new Error(`Markdown folder does not exist: "${resolvedPath}"`);
  }
  if (!st.isDirectory()) {
    throw new Error(`Path is not a directory: "${resolvedPath}"`);
  }

  const standards: CodingStandardRecord[] = [];
  const maxFiles = 50;

  async function walk(dir: string): Promise<void> {
    if (standards.length >= maxFiles) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (standards.length >= maxFiles) break;
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (MD_IGNORED_DIRS.has(entry.name)) continue;
        await walk(fullPath);
      } else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name)) {
        try {
          const fileStat = await fs.stat(fullPath);
          if (fileStat.size > 150 * 1024) continue;
          const record = await loadSingleMarkdownFileFromPath(fullPath, resolvedPath);
          standards.push(record);
        } catch {
          // ignore unreadable md file
        }
      }
    }
  }

  await walk(resolvedPath);
  return { resolvedPath, standards };
}

export function bundleMarkdownFolderStandard(params: {
  folderName: string;
  files: Array<{ relativePath: string; content: string }>;
}): {
  title: string;
  fileName: string;
  language: string;
  description: string;
  content: string;
  extractedRulesCount: number;
  fileCount: number;
} {
  const cleanFolderName =
    params.folderName
      .trim()
      .replace(/[\\/]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'md-folder';

  const sorted = [...params.files].sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath)
  );
  const subLangs = new Set<string>();
  const sections: string[] = [];

  for (const item of sorted) {
    const lang = guessLanguageFromMarkdown(item.relativePath, item.content);
    subLangs.add(lang);
    sections.push(
      [
        `<!-- @md-file: ${item.relativePath} | lang: ${lang} -->`,
        `## File: ${item.relativePath} (\`${lang}\`)`,
        item.content.trim(),
      ].join('\n\n')
    );
  }

  const unifiedLanguage = subLangs.size === 1 ? Array.from(subLangs)[0] : 'general';
  const title = `${cleanFolderName} (.md Folder • ${sorted.length} files)`;
  const fileName = `${cleanFolderName}/`;
  const filePreview = sorted
    .slice(0, 5)
    .map((f) => f.relativePath)
    .join(', ');
  const description = `Bundled .md folder "${cleanFolderName}" (${sorted.length} files: ${filePreview}${sorted.length > 5 ? ', ...' : ''})`;

  const content = [
    `# Folder: ${cleanFolderName} (${sorted.length} .md files)`,
    ``,
    `> Bundled coding-standard folder attached as one unit. Includes: ${sorted.map((f) => `\`${f.relativePath}\``).join(', ')}`,
    ``,
    ...sections,
    ``,
  ].join('\n');

  const rules = extractMarkdownRules(content, unifiedLanguage, title);

  return {
    title,
    fileName,
    language: unifiedLanguage,
    description,
    content,
    extractedRulesCount: rules.length,
    fileCount: sorted.length,
  };
}
