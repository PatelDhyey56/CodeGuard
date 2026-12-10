export interface GitignoreRule {
  baseDir: string;
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  regex: RegExp;
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function globToRegexSource(glob: string): string {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '\\' && i + 1 < glob.length) {
      out += escapeRegexChar(glob[i + 1]);
      i += 1;
      continue;
    }
    if (ch === '*') {
      const next = glob[i + 1];
      if (next === '*') {
        const after = glob[i + 2];
        if (after === '/') {
          out += '(?:.*/)?';
          i += 2;
          continue;
        }
        out += '.*';
        i += 1;
        continue;
      }
      out += '[^/]*';
      continue;
    }
    if (ch === '?') {
      out += '[^/]';
      continue;
    }
    if (ch === '[') {
      const closeIdx = glob.indexOf(']', i + 1);
      if (closeIdx > i + 1) {
        const inner = glob.slice(i + 1, closeIdx);
        const normalizedInner = inner.startsWith('!') ? `^${inner.slice(1)}` : inner;
        out += `[${normalizedInner}]`;
        i = closeIdx;
        continue;
      }
    }
    out += escapeRegexChar(ch);
  }
  return out;
}

/**
 * Parses `.gitignore` file contents scoped to `baseDir` ('' for repository root).
 */
export function parseGitignoreContent(content: string, baseDir = ''): GitignoreRule[] {
  const normBase = baseDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const rules: GitignoreRule[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.replace(/\r$/, '');
    if (!line.trim()) continue;
    if (line.startsWith('#')) continue;

    // Trim unescaped trailing whitespace
    line = line.replace(/(?<!\\)\s+$/, '');
    if (!line) continue;

    let negated = false;
    if (line.startsWith('!')) {
      negated = true;
      line = line.slice(1);
    } else if (line.startsWith('\\#') || line.startsWith('\\!')) {
      line = line.slice(1);
    }

    if (!line) continue;

    let dirOnly = false;
    if (line.endsWith('/')) {
      dirOnly = true;
      line = line.replace(/\/+$/, '');
    }
    if (!line) continue;

    const startsWithSlash = line.startsWith('/');
    if (startsWithSlash) {
      line = line.replace(/^\/+/, '');
    }

    const anchored = startsWithSlash || line.includes('/');
    const globSource = globToRegexSource(line);
    const pattern = anchored
      ? `^${globSource}(?:$|/)`
      : `(?:^|/)${globSource}(?:$|/)`;

    rules.push({
      baseDir: normBase,
      negated,
      dirOnly,
      anchored,
      regex: new RegExp(pattern),
    });
  }

  return rules;
}

/**
 * Evaluates parsed `.gitignore` rules against normalized POSIX relative paths.
 */
export function createGitignoreMatcher(
  sources: Array<{ baseDir?: string; content: string }>
): {
  isIgnored: (relPath: string, isDirectory?: boolean) => boolean;
  hasNegations: boolean;
} {
  const ordered = [...sources].sort(
    (a, b) => (a.baseDir || '').length - (b.baseDir || '').length
  );
  const rules: GitignoreRule[] = [];
  for (const src of ordered) {
    rules.push(...parseGitignoreContent(src.content, src.baseDir || ''));
  }
  const hasNegations = rules.some((r) => r.negated);

  const isIgnored = (relPath: string, isDirectory = false): boolean => {
    if (rules.length === 0) return false;
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!norm || norm === '.gitignore' || norm.endsWith('/.gitignore')) {
      return false;
    }

    let ignored = false;
    for (const rule of rules) {
      let targetPath = norm;
      if (rule.baseDir) {
        if (!norm.startsWith(`${rule.baseDir}/`)) continue;
        targetPath = norm.slice(rule.baseDir.length + 1);
      }

      if (rule.dirOnly && !isDirectory) {
        // Directory-only patterns (e.g. `logs/`) match parent segments of a file path
        const slashIdx = targetPath.lastIndexOf('/');
        if (slashIdx === -1) continue;
        const parentOnly = targetPath.slice(0, slashIdx);
        if (rule.regex.test(parentOnly)) {
          ignored = !rule.negated;
        }
        continue;
      }

      if (rule.regex.test(targetPath)) {
        ignored = !rule.negated;
      }
    }
    return ignored;
  };

  return { isIgnored, hasNegations };
}
