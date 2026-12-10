import crypto from 'crypto';
import {
  createCodingStandard,
  getCodingStandardById,
  getRuntimeSettings,
  listOwnedCodingStandards,
  toPublicStandardDto,
  updateCodingStandard,
} from '../db/database.js';
import { decryptSecret } from '../utils/crypto.js';
import { invokeLlmPrompt, resolveModelCandidates } from './codeAnalyzer.js';
import { extractMarkdownRules } from './markdownStandardParser.js';

export interface SuggestedLanguageProfile {
  key: string;
  language: string;
  title: string;
  fileName: string;
  tagline: string;
  focusAreas: string[];
}

export interface GenerateAiStandardInput {
  language: string;
  title?: string;
  fileName?: string;
  focus?: string;
  saveImmediately?: boolean;
  targetStandardId?: string;
  ownerUserId?: string;
}

export interface GenerateAiStandardResult {
  standard: ReturnType<typeof createCodingStandard> | null;
  generatedContent: string;
  engineUsed: string;
  extractedRulesCount: number;
  revisionId: string;
  generatedAt: string;
}

interface DynamicRulePool {
  titlePrefix: string;
  corePatterns: string[][];
  productionGuards: string[][];
  antiPatterns: Array<{ token: string; guidance: string }>;
  checklistItems: string[];
}

export const SUGGESTED_LANGUAGE_PROFILES: SuggestedLanguageProfile[] = [
  {
    key: 'ts-node',
    language: 'typescript',
    title: 'TypeScript & Node.js Production Guardrails',
    fileName: 'typescript-node-guardrails.md',
    tagline: 'Strict typing, async error boundaries, and zero unsafe dynamic execution.',
    focusAreas: ['strict type safety', 'async timeout & cancellation', 'input validation'],
  },
  {
    key: 'react-web',
    language: 'react',
    title: 'React & Hooks Production Reliability',
    fileName: 'react-production-rules.md',
    tagline: 'XSS-safe rendering, hook dependency hygiene, and bounded re-renders.',
    focusAreas: ['XSS & DOM sanitization', 'hook effect cleanup', 'state immutability'],
  },
  {
    key: 'python-api',
    language: 'python',
    title: 'Python Backend & API Hardening',
    fileName: 'python-api-standards.md',
    tagline: 'No shell injection, safe serialization, parameterized queries, and explicit timeouts.',
    focusAreas: ['command & deserialization safety', 'external HTTP timeouts', 'typed models'],
  },
  {
    key: 'sql-db',
    language: 'sql',
    title: 'SQL & Migration Zero-Downtime Rules',
    fileName: 'sql-migration-safety.md',
    tagline: 'Lock-safe schema migrations, parameterized queries, and indexed lookups.',
    focusAreas: ['zero-downtime DDL', 'parameterized bindings', 'safe WHERE predicates'],
  },
  {
    key: 'docker-infra',
    language: 'dockerfile',
    title: 'Docker & Container Supply-Chain Security',
    fileName: 'docker-container-hardening.md',
    tagline: 'Non-root runtime users, pinned base images, and secret-free layers.',
    focusAreas: ['least privilege container user', 'pinned digests/versions', 'secret hygiene'],
  },
  {
    key: 'go-service',
    language: 'go',
    title: 'Go Microservice Concurrency & Context Rules',
    fileName: 'go-service-standards.md',
    tagline: 'Context propagation, bounded goroutines, and explicit error wrapping.',
    focusAreas: ['context cancellation', 'race-free concurrency', 'error wrapping'],
  },
  {
    key: 'java-spring',
    language: 'java',
    title: 'Java & Spring Boot Production Guardrails',
    fileName: 'java-spring-guardrails.md',
    tagline: 'Null-safe APIs, JPA N+1 prevention, and safe deserialization.',
    focusAreas: ['transaction boundaries', 'deserialization safety', 'resource try-with-resources'],
  },
];

const LANGUAGE_RULE_POOLS: Record<string, DynamicRulePool> = {
  typescript: {
    titlePrefix: 'TypeScript & Node.js Standards',
    corePatterns: [
      [
        'Enforce explicit request/response interfaces at every HTTP and queue boundary.',
        'Keep database queries and external API adapters behind typed repository functions.',
        'Validate untrusted `req.body`, `req.query`, and webhook payloads with a runtime schema parser before use.',
      ],
      [
        'Propagate `AbortSignal` timeouts to outbound `fetch` and third-party SDK calls.',
        'Prefer discriminated union return values over silent `null` fallbacks in domain services.',
        'Keep secrets in validated environment config modules rather than inline constants.',
      ],
    ],
    productionGuards: [
      [
        'Wrap startup migrations and background workers with bounded retries and circuit-breaker logging.',
        'Use `crypto.timingSafeEqual` for HMAC/webhook signature comparisons.',
      ],
      [
        'Ensure graceful shutdown drains HTTP sockets and background timers before process exit.',
        'Sanitize error responses so stack traces and SQL errors never leak to API callers.',
      ],
    ],
    antiPatterns: [
      { token: 'eval(', guidance: 'Never use `eval(` on runtime strings or user inputs.' },
      { token: 'any', guidance: 'Avoid `: any` type annotations in business logic and exported APIs.' },
      { token: 'console.log(', guidance: 'Avoid `console.log(` in production services; use structured logging.' },
      { token: 'child_process.exec(', guidance: 'Avoid `child_process.exec(` with interpolated command strings.' },
    ],
    checklistItems: [
      'Confirm `tsc --noEmit` passes with zero errors after refactoring shared interfaces.',
      'Verify async handlers return explicit HTTP status codes on validation failures.',
      'Confirm auth middleware protects every mutating endpoint.',
    ],
  },
  javascript: {
    titlePrefix: 'JavaScript Production Standards',
    corePatterns: [
      [
        'Use strict equality (`===` / `!==`) and explicit null checks before property access.',
        'Bound all network requests with timeouts and structured error handling.',
      ],
      [
        'Validate parsed JSON payloads before passing values into database or filesystem operations.',
        'Keep modules small and deterministic without mutating global prototypes.',
      ],
    ],
    productionGuards: [
      [
        'Reject unvalidated redirects and dynamic module imports driven by query parameters.',
        'Escape dynamic text before rendering or logging user-controlled fields.',
      ],
    ],
    antiPatterns: [
      { token: 'eval(', guidance: 'Never use `eval(` or `new Function` in application code.' },
      { token: 'document.write(', guidance: 'Never use `document.write(` during runtime rendering.' },
      { token: 'innerHTML', guidance: 'Avoid `innerHTML` assignments without strict HTML sanitization.' },
    ],
    checklistItems: [
      'Confirm unhandled promise rejections are logged and surfaced cleanly.',
      'Verify external credentials never appear in client bundles.',
    ],
  },
  react: {
    titlePrefix: 'React UI & State Guardrails',
    corePatterns: [
      [
        'Keep server state synchronization, loading states, and error banners explicit per async flow.',
        'Derive computed UI state during render rather than duplicating it inside `useEffect`.',
      ],
      [
        'Clean up event listeners, `AbortController` requests, and timers in `useEffect` return handlers.',
        'Use stable unique entity IDs for list `key` props instead of array indexes.',
      ],
    ],
    productionGuards: [
      [
        'Validate `href` URLs allow only `http:`, `https:`, or relative paths to prevent `javascript:` XSS.',
        'Guard empty/loading API payloads before dereferencing nested array or object fields.',
      ],
    ],
    antiPatterns: [
      { token: 'dangerouslySetInnerHTML', guidance: 'Never use `dangerouslySetInnerHTML` unless output is strictly sanitized.' },
      { token: 'eval(', guidance: 'Never use `eval(` inside client components or event handlers.' },
      { token: 'localStorage.setItem(', guidance: 'Avoid `localStorage.setItem(` for raw auth tokens or secrets.' },
    ],
    checklistItems: [
      'Confirm disabled states prevent duplicate form submissions during API calls.',
      'Verify error messages remain human-readable without raw stack traces.',
    ],
  },
  python: {
    titlePrefix: 'Python Production Backend Standards',
    corePatterns: [
      [
        'Type-annotate service functions and validate API payloads with Pydantic or dataclasses.',
        'Use parameterized SQL bindings (`cursor.execute(sql, params)`) for every database query.',
      ],
      [
        'Pass explicit `timeout=` arguments on every `requests` or `httpx` outbound call.',
        'Close file handles and database connections via `with` context managers.',
      ],
    ],
    productionGuards: [
      [
        'Restrict subprocess execution to argument lists (`shell=False`) with allowlisted commands.',
        'Avoid catching bare `Exception` without structured logging and error re-raise or fallback.',
      ],
    ],
    antiPatterns: [
      { token: 'pickle.loads(', guidance: 'Never use `pickle.loads(` on untrusted network or queue payloads.' },
      { token: 'shell=True', guidance: 'Never use `shell=True` in subprocess calls.' },
      { token: 'eval(', guidance: 'Avoid `eval(` or `exec(` in service endpoints.' },
      { token: 'yaml.load(', guidance: 'Avoid `yaml.load(` without `SafeLoader` (`yaml.safe_load`).' },
    ],
    checklistItems: [
      'Confirm database transactions roll back cleanly on validation errors.',
      'Verify sensitive tokens are excluded from debug logs.',
    ],
  },
  sql: {
    titlePrefix: 'SQL & Migration Guardrails',
    corePatterns: [
      [
        'Always use bind parameters instead of concatenated user strings in `SELECT`, `UPDATE`, and `DELETE`.',
        'Verify migration scripts can run idempotently or cleanly roll back if interrupted.',
      ],
      [
        'Avoid full-table locks in peak traffic by using concurrent index creation where supported.',
        'Pair every `DELETE` or `UPDATE` statement with an explicit scoped `WHERE` predicate.',
      ],
    ],
    productionGuards: [
      [
        'Add explicit indexes on foreign keys and frequently filtered columns before deployment.',
        'Backfill nullable columns before adding `NOT NULL` constraints on large tables.',
      ],
    ],
    antiPatterns: [
      { token: 'SELECT *', guidance: 'Avoid `SELECT *` in production queries; project explicit columns.' },
      { token: 'DROP TABLE', guidance: 'Never use `DROP TABLE` without a staged deprecation and backup check.' },
      { token: 'TRUNCATE TABLE', guidance: 'Never use `TRUNCATE TABLE` in automated app code.' },
    ],
    checklistItems: [
      'Verify query execution plans on tables exceeding 100k rows.',
      'Confirm multi-step mutations execute inside an explicit transaction.',
    ],
  },
  dockerfile: {
    titlePrefix: 'Docker & Container Security',
    corePatterns: [
      [
        'Use multi-stage builds so compilers, dev dependencies, and build secrets stay out of runtime images.',
        'Pin base image tags with explicit major/minor versions and add `.dockerignore` exclusions.',
      ],
      [
        'Drop root privileges with a dedicated `USER` directive before `CMD`/`ENTRYPOINT`.',
        'Define lightweight `HEALTHCHECK` probes for production service containers.',
      ],
    ],
    productionGuards: [
      [
        'Verify no `.env`, SSH keys, or credential files are copied into image layers.',
        'Clean package manager caches in the same `RUN` layer where packages are installed.',
      ],
    ],
    antiPatterns: [
      { token: ':latest', guidance: 'Avoid `:latest` base image tags in production Dockerfiles.' },
      { token: 'chmod 777', guidance: 'Never use `chmod 777` on container paths or startup scripts.' },
      { token: 'curl | sh', guidance: 'Never use `curl | sh` without checksum verification.' },
    ],
    checklistItems: [
      'Verify image runs successfully as a non-root user.',
      'Confirm secrets are injected at runtime via environment/secret mounts.',
    ],
  },
  go: {
    titlePrefix: 'Go Production Service Standards',
    corePatterns: [
      [
        'Thread `context.Context` as the first argument through HTTP handlers, DB queries, and RPC calls.',
        'Wrap returned errors with `%w` (`fmt.Errorf`) for structured observability without swallowing failures.',
      ],
      [
        'Set explicit `ReadHeaderTimeout`, `WriteTimeout`, and HTTP client `Timeout` values.',
        'Bound worker goroutine pools and always close channels cleanly from the sender side.',
      ],
    ],
    productionGuards: [
      [
        'Protect shared maps with `sync.RWMutex` or dedicated actor goroutines.',
        'Defer `resp.Body.Close()` immediately after checking HTTP client error.',
      ],
    ],
    antiPatterns: [
      { token: 'panic(', guidance: 'Avoid `panic(` in request handlers; return typed errors instead.' },
      { token: 'http.DefaultClient', guidance: 'Avoid `http.DefaultClient` in production because it lacks a timeout.' },
    ],
    checklistItems: [
      'Run `go test -race ./...` before merging concurrent code changes.',
      'Confirm graceful server shutdown drains active requests.',
    ],
  },
  java: {
    titlePrefix: 'Java & Spring Boot Standards',
    corePatterns: [
      [
        'Keep `@Transactional` boundaries around service-layer mutations rather than controller methods.',
        'Validate incoming DTOs with `@Valid` bean constraints before mapping into entities.',
      ],
      [
        'Use constructor injection for required dependencies and immutable configuration records.',
        'Use `try-with-resources` for all IO streams, JDBC statements, and HTTP clients.',
      ],
    ],
    productionGuards: [
      [
        'Guard against N+1 ORM queries using explicit join fetches or batched projections.',
        'Never deserialize untrusted binary payloads using `ObjectInputStream`.',
      ],
    ],
    antiPatterns: [
      { token: 'ObjectInputStream', guidance: 'Never use `ObjectInputStream` on untrusted user data.' },
      { token: 'System.out.println(', guidance: 'Avoid `System.out.println(` in services; use SLF4J structured logs.' },
    ],
    checklistItems: [
      'Confirm database connection pool sizes match expected concurrency.',
      'Verify sensitive fields are annotated to exclude from JSON serialization and logs.',
    ],
  },
};

function sanitizeSlug(input: string): string {
  return (
    input
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom'
  );
}

function buildFallbackMarkdown(params: {
  language: string;
  title: string;
  focus?: string;
  revisionId: string;
  generatedAt: string;
  customAdvice: string[];
}): string {
  const langKey = params.language.toLowerCase();
  const pool = LANGUAGE_RULE_POOLS[langKey];
  const seedByte = crypto.createHash('sha256').update(params.revisionId + Date.now().toString()).digest()[0] || 0;

  const coreSet = pool
    ? pool.corePatterns[seedByte % pool.corePatterns.length]
    : [
        `Enforce strict input validation and typed domain boundaries across ${params.language} modules.`,
        `Bound external network, storage, and process calls with explicit timeouts and structured error handling.`,
        `Keep critical business logic covered by deterministic unit tests before deployment.`,
      ];

  const guardSet = pool
    ? pool.productionGuards[(seedByte + 1) % pool.productionGuards.length]
    : [
        `Never hardcode API keys, tokens, or environment credentials inside ${params.language} source files.`,
        `Ensure error paths preserve observability context without leaking internal stack traces.`,
      ];

  const antiPatterns = pool
    ? [...pool.antiPatterns]
    : [
        { token: 'eval(', guidance: `Never use \`eval(\` or dynamic code execution in ${params.language}.` },
        { token: 'TODO_SECRET', guidance: 'Avoid hardcoded placeholder tokens or credentials in committed code.' },
      ];

  // Rotate anti-patterns and checklist ordering so each regeneration produces fresh variation.
  const shift = antiPatterns.length > 1 ? seedByte % antiPatterns.length : 0;
  const rotatedAnti = [...antiPatterns.slice(shift), ...antiPatterns.slice(0, shift)];

  const checklists = pool
    ? pool.checklistItems
    : [
        `Confirm production config validation runs at startup for ${params.language}.`,
        'Verify rollbacks and error logging behave cleanly under failure tests.',
      ];

  const focusBlock = params.focus?.trim()
    ? `\n## Requested Focus Area\n- Prioritize review coverage for: **${params.focus.trim()}**.\n`
    : '';

  const customBlock =
    params.customAdvice.length > 0
      ? `\n## Workspace Custom Recommendations\n${params.customAdvice.map((line) => `- ${line}`).join('\n')}\n`
      : '';

  return [
    `# ${params.title}`,
    ``,
    `> Language: \`${params.language}\` | AI Revision: \`${params.revisionId}\` | Generated: ${params.generatedAt}`,
    ``,
    `## Production Architecture & Reliability`,
    ...coreSet.map((rule) => `- ${rule}`),
    ``,
    `## Security & Deployment Safety`,
    ...guardSet.map((rule) => `- ${rule}`),
    ``,
    `## Forbidden Patterns (Automated Scanner Rules)`,
    ...rotatedAnti.map((item) => `- ${item.guidance}`),
    focusBlock,
    customBlock,
    `## Severity Classification Rules`,
    `- Critical: exploitability or irreversible impact such as RCE, SQL injection, credential exposure, authentication bypass, or destructive data loss.`,
    `- High: confirmed runtime, outage, crash-loop, deadlock, data corruption, or production availability failure.`,
    `- Medium: syntax, TypeScript/type mismatch, wrong import or export, compile warning that blocks build, lint violation, or maintainability issue.`,
    `- Low: debug output, formatting-only cleanup, or local style/documentation noise without runtime impact.`,
    `- Do not assign every forbidden pattern the highest severity. Use evidence and production impact to choose the correct level.`,
    ``,
    `## Code Change Output Rules`,
    `- Never insert review labels or explanatory source comments such as Fix (RULE-ID), TODO(RULE-ID), or MD-RULE banners into application code.`,
    `- Suggestions must replace only the offending line or expression with valid code; keep indentation and surrounding syntax intact.`,
    `- Put review explanations in the review/recommendation field, never by prepending comments to source code.`,
    ``,
    `## Pre-Merge Verification Checklist`,
    ...checklists.map((item) => `- ${item}`),
    ``,
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}

function cleanMarkdownResponse(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  if (fencedMatch) {
    return fencedMatch[1].trim() + '\n';
  }
  return trimmed + '\n';
}

export async function generateAiCodingStandard(
  input: GenerateAiStandardInput
): Promise<GenerateAiStandardResult> {
  const normalizedLang = (input.language || 'general').trim().toLowerCase() || 'general';
  const preset = SUGGESTED_LANGUAGE_PROFILES.find(
    (p) => p.language.toLowerCase() === normalizedLang
  );

  const revisionId = crypto.randomBytes(3).toString('hex');
  const generatedAt = new Date().toISOString();

  const resolvedTitle =
    input.title?.trim() ||
    preset?.title ||
    `${normalizedLang.toUpperCase()} Production Coding Standards`;

  const resolvedFileName =
    input.fileName?.trim() ||
    preset?.fileName ||
    `${sanitizeSlug(normalizedLang)}-standards.md`;

  const runtime = getRuntimeSettings(input.ownerUserId);
  const customAdvice = runtime.customRecommendations
    .filter(
      (r) =>
        r.language.toLowerCase() === normalizedLang ||
        r.language.toLowerCase() === 'general'
    )
    .map((r) => {
      const directive =
        r.severity === 'critical' || r.severity === 'high' ? 'Never use' : 'Avoid';
      return `${directive} \`${r.forbiddenPattern.trim()}\` — **${r.title.trim()}**: ${r.recommendation.replace(/\s+/g, ' ').trim().slice(0, 200)}`;
    });

  let generatedContent = '';
  let engineUsed = 'built-in-dynamic-ai';

  const canCallExternalAi =
    runtime.aiProvider !== 'builtin' && Boolean(runtime.aiApiKeyEncrypted);

  if (canCallExternalAi) {
    try {
      const apiKey = decryptSecret(runtime.aiApiKeyEncrypted);
      if (apiKey) {
        const systemPrompt = [
          'You are a Principal Staff Engineer writing concise, high-signal coding standard .md files for automated PR and repository code reviews.',
          'Generate FRESH, specific, actionable production rules in clean Markdown.',
          'Include a section titled "## Forbidden Patterns" where every bullet uses "Never use `token`" or "Avoid `token`" with the exact forbidden token wrapped in backticks so static analyzers can extract automated rules.',
          'Include "## Severity Classification Rules" and "## Code Change Output Rules". Severity must distinguish critical/high production failures from medium syntax/type/import issues and low debug/style issues. Never add Fix (RULE-ID), TODO(RULE-ID), or review-label comments to source code; suggestedCode must contain only a valid exact replacement or a minimal syntactic edit.',
          'Return ONLY Markdown content.',
        ].join(' ');

        const userPrompt = [
          `Create a fresh revision (Revision ID: ${revisionId}, Timestamp: ${generatedAt}) of a coding standards Markdown file.`,
          `Language / Stack: ${normalizedLang}`,
          `Document Title: ${resolvedTitle}`,
          input.focus?.trim() ? `Special Focus: ${input.focus.trim()}` : '',
          customAdvice.length > 0
            ? `Incorporate team custom recommendations:\n- ${customAdvice.join('\n- ')}`
            : '',
          'Organize into clear sections: Architecture & Reliability, Security & Production Guardrails, Forbidden Patterns (with backticked `Never use` / `Avoid` tokens), Code Change Output Rules, and Pre-Merge Checklist.',
          'Keep it crisp (20-40 lines). Do not repeat boilerplate verbatim across revisions.',
        ]
          .filter(Boolean)
          .join('\n\n');

        const aiOutput = await invokeLlmPrompt({
          provider: runtime.aiProvider,
          apiKey,
          model: runtime.aiModel,
          baseUrl: runtime.aiBaseUrl,
          systemPrompt,
          userPrompt,
          temperature: 0.65,
          jsonMode: false,
        });

        if (aiOutput && aiOutput.trim().length >= 80) {
          const resolvedModel = resolveModelCandidates(
            runtime.aiProvider,
            runtime.aiModel
          )[0];
          generatedContent = cleanMarkdownResponse(aiOutput);
          engineUsed = `${runtime.aiProvider}:${resolvedModel}`;
        }
      }
    } catch {
      // Fall back cleanly to the dynamic multi-pool generator if external provider fails.
    }
  }

  if (!generatedContent) {
    generatedContent = buildFallbackMarkdown({
      language: normalizedLang,
      title: resolvedTitle,
      focus: input.focus || preset?.focusAreas.join(', '),
      revisionId,
      generatedAt,
      customAdvice,
    });
  }

  const extractedRules = extractMarkdownRules(
    generatedContent,
    normalizedLang,
    resolvedTitle
  );
  const extractedRulesCount = extractedRules.length;

  const shouldSave = input.saveImmediately !== false;
  let savedStandard: ReturnType<typeof createCodingStandard> | null = null;

  if (shouldSave) {
    const ownedStandards = input.ownerUserId
      ? listOwnedCodingStandards(input.ownerUserId)
      : listOwnedCodingStandards('');

    let existing = null;
    if (input.targetStandardId) {
      const target = getCodingStandardById(input.targetStandardId);
      if (!target) {
        throw new Error('Target coding standard not found.');
      }
      if (input.ownerUserId && target.ownerUserId !== input.ownerUserId) {
        throw new Error('Only the owner can update or recreate this .md file.');
      }
      existing = target;
    } else {
      existing =
        ownedStandards.find(
          (item) => item.fileName.toLowerCase() === resolvedFileName.toLowerCase()
        ) || null;
    }

    const description = `${preset?.tagline || `AI-generated ${normalizedLang} review standards`} (AI rev ${revisionId} via ${engineUsed})`;

    if (existing) {
      const updated = updateCodingStandard(existing.id, {
        title: resolvedTitle,
        fileName: resolvedFileName,
        language: normalizedLang,
        description,
        content: generatedContent,
        extractedRulesCount,
      });
      savedStandard = updated
        ? toPublicStandardDto(updated, input.ownerUserId)
        : null;
    } else {
      const hasDefaultForLang = ownedStandards.some(
        (item) =>
          item.language.toLowerCase() === normalizedLang && item.isDefault
      );
      savedStandard = createCodingStandard({
        title: resolvedTitle,
        fileName: resolvedFileName,
        language: normalizedLang,
        description,
        content: generatedContent,
        isDefault: !hasDefaultForLang,
        extractedRulesCount,
        ownerUserId: input.ownerUserId || null,
      });
    }
  }

  return {
    standard: savedStandard,
    generatedContent,
    engineUsed,
    extractedRulesCount,
    revisionId,
    generatedAt,
  };
}
