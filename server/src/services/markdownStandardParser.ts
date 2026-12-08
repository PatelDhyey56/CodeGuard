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
  react: /\.(tsx|jsx|ts|js)$/i,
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
    /(secret|credential|password|sql\s*injection|eval\(|new function|drop\s+table|rce|vulnerability|auth|bypass|rejectunauthorized)/.test(
      lower
    )
  ) {
    return 'critical';
  }
  if (
    /(never|must\s+not|prohibit|forbid|process\.env|settimeout|console\.log|blocking|sync|crash|production)/.test(
      lower
    )
  ) {
    return 'high';
  }
  if (/(avoid|do\s+not|don't|disallow|\bno\b)/.test(lower)) {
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
  'md',
  'json',
  'ts',
  'js',
  'py',
  'go',
]);

function buildTokenMatcher(rawToken: string): ((content: string) => boolean) | null {
  const token = rawToken.trim();
  if (!token || token.length < 2 || token.length > 64) return null;
  if (SKIPPED_GENERIC_TOKENS.has(token.toLowerCase())) return null;

  // Special common coding-standard tokens
  if (token === 'var') {
    const rx = /\bvar\s+[a-zA-Z_$]/;
    return (c) => rx.test(c);
  }
  if (token === 'any' || token === ': any' || token === 'unknown') {
    const rx = token === 'unknown' ? /:\s*unknown\b|\bas\s+unknown\b/ : /:\s*any\b|\bas\s+any\b/;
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

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence || !trimmed) continue;

    // 1. Line length directive (e.g., "Line length <= 160 chars" or "max line length 120")
    const lineLengthMatch = trimmed.match(/line\s+length\s*(?:<=|≤|<|max(?:\s+of)?|:)?\s*(\d{2,3})/i);
    if (lineLengthMatch && !seenTokens.has('__LINE_LENGTH__')) {
      const maxLen = Number(lineLengthMatch[1]);
      if (maxLen >= 60 && maxLen <= 300) {
        seenTokens.add('__LINE_LENGTH__');
        idxCounter += 1;
        rules.push({
          id: `MD-${langTag}-${idxCounter}`,
          title: `[${standardTitle}] Line Length Exceeds ${maxLen} Characters`,
          description: `Guideline "${standardTitle}" enforces maximum line length ≤ ${maxLen} characters.`,
          severity: 'low',
          category: 'code_quality',
          token: `line>${maxLen}`,
          checkLine: (c) => c.length > maxLen,
        });
      }
    }

    // 2. Relative imports prohibition (e.g., "No deep relative imports", "Path aliases only")
    if (
      /(no\s+(deep\s+)?relative\s+imports|path\s+aliases\s+only)/i.test(trimmed) &&
      !seenTokens.has('__RELATIVE_IMPORT__')
    ) {
      seenTokens.add('__RELATIVE_IMPORT__');
      idxCounter += 1;
      rules.push({
        id: `MD-${langTag}-${idxCounter}`,
        title: `[${standardTitle}] Relative Parent Import Violates Path Alias Rule`,
        description: `Guideline "${standardTitle}" requires path aliases instead of parent relative imports (../).`,
        severity: 'low',
        category: 'code_quality',
        token: '../',
        checkLine: (c) => /\bfrom\s+['"]\.\.\//.test(c),
      });
    }

    // 3. Explicit backticked tokens on prohibition lines
    if (PROHIBITION_REGEX.test(trimmed)) {
      const backtickMatches = Array.from(trimmed.matchAll(/`([^`]+)`/g));
      for (const m of backtickMatches) {
        const token = m[1].trim();
        const key = token.toLowerCase();
        if (seenTokens.has(key)) continue;

        // Avoid treating positive alternatives ("prefer X", "always use Y") as forbidden
        const beforeIdx = m.index ?? 0;
        const prefix = trimmed.slice(Math.max(0, beforeIdx - 32), beforeIdx).toLowerCase();
        if (/(prefer|instead\s+use|always\s+use|must\s+use|replace\s+with)\s*$/i.test(prefix)) {
          continue;
        }

        const matcher = buildTokenMatcher(token);
        if (!matcher) continue;

        seenTokens.add(key);
        idxCounter += 1;
        const cleanDesc = trimmed.replace(/^[-*•\d.)\s]+/, '').slice(0, 220);
        rules.push({
          id: `MD-${langTag}-${idxCounter}`,
          title: `[${standardTitle}] Forbidden Pattern "${token}"`,
          description: `Violates ${standardTitle}: "${cleanDesc}"`,
          severity: inferSeverityFromLine(trimmed, token),
          category: inferCategoryFromLine(trimmed, token),
          token,
          checkLine: matcher,
        });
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
    const rules = extractMarkdownRules(std.content, std.language, std.title);
    if (rules.length === 0) continue;

    for (const file of comparison.files) {
      if (TEST_FILE_PATTERN.test(file.filename)) continue;
      if (!languageMatchesFile(std.language, file.filename)) continue;

      for (const hunk of file.hunks) {
        for (const line of hunk.lines) {
          if (line.type !== 'add') continue;

          for (const rule of rules) {
            if (!rule.checkLine(line.content)) continue;

            const dedupeKey = `${rule.id}:${file.filename}:${line.newLineNumber ?? 0}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);

            // Cap per rule per file to keep output concise
            const countForRuleInFile = findings.filter(
              (f) => f.ruleId === rule.id && f.filePath === file.filename
            ).length;
            if (countForRuleInFile >= 3) continue;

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
  maxChars = 10000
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
