import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  CodeReviewDetailDto,
  CodeSuggestionRecord,
  DiffFile,
  FindingRecord,
  RepositoryRecord,
} from '../types/index.js';
import ts from 'typescript';
import { decryptSecret } from '../utils/crypto.js';
import { buildZipBuffer } from '../utils/zipBuilder.js';
import { parseGitRepositoryUrl } from './gitProvider.js';

const execFileAsync = promisify(execFile);

export interface GeneratedSuggestionInput {
  findingId: string | null;
  ruleId: string;
  severity: FindingRecord['severity'];
  title: string;
  filePath: string;
  lineNumber: number | null;
  originalCode: string;
  suggestedCode: string;
  explanation: string;
}

function normalizeRepoPath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function findDiffFile(diffFiles: DiffFile[], filePath: string): DiffFile | undefined {
  const norm = normalizeRepoPath(filePath);
  return (
    diffFiles.find((f) => normalizeRepoPath(f.filename) === norm) ||
    diffFiles.find((f) => normalizeRepoPath(f.filename).toLowerCase() === norm.toLowerCase())
  );
}

function getExactDiffLine(
  diffFiles: DiffFile[],
  filePath: string,
  lineNumber: number | null,
  codeSnippet: string | null
): { content: string; lineNumber: number | null } | null {
  const file = findDiffFile(diffFiles, filePath);
  if (!file) return null;
  const currentLines = file.hunks.flatMap((hunk) =>
    hunk.lines.filter((line) => line.type !== 'del')
  );
  const rawSnippet = codeSnippet ? codeSnippet.replace(/\r\n/g, '\n') : '';
  const snippet = rawSnippet.trim();
  const collapseWs = (s: string) => s.replace(/\s+/g, ' ').trim();

  if (snippet) {
    if (snippet.includes('\n')) {
      const snippetLines = rawSnippet.split('\n').map((line) => line.trim());
      while (snippetLines.length > 0 && snippetLines[0] === '') snippetLines.shift();
      while (snippetLines.length > 0 && snippetLines[snippetLines.length - 1] === '') snippetLines.pop();
      if (snippetLines.length > 1) {
        const blockMatches: Array<{ content: string; lineNumber: number | null }> = [];
        for (const hunk of file.hunks) {
          const hunkCurrent = hunk.lines.filter((line) => line.type !== 'del');
          for (let i = 0; i <= hunkCurrent.length - snippetLines.length; i++) {
            const slice = hunkCurrent.slice(i, i + snippetLines.length);
            const exact = slice.every((line, offset) => line.content.trim() === snippetLines[offset]);
            const wsEq =
              !exact &&
              slice.every(
                (line, offset) => collapseWs(line.content) === collapseWs(snippetLines[offset])
              );
            if (exact || wsEq) {
              blockMatches.push({
                content: slice.map((line) => line.content).join('\n'),
                lineNumber: slice[0].newLineNumber,
              });
            }
          }
        }
        if (blockMatches.length === 1) return blockMatches[0];
        if (blockMatches.length > 1 && lineNumber !== null) {
          const exact = blockMatches.find((m) => m.lineNumber === lineNumber);
          if (exact) return exact;
          const sorted = [...blockMatches].sort(
            (a, b) => Math.abs((a.lineNumber ?? 0) - lineNumber) - Math.abs((b.lineNumber ?? 0) - lineNumber)
          );
          return sorted[0];
        }
        if (lineNumber !== null) {
          const firstNonEmpty = snippetLines[0];
          const atAnchor = currentLines.find((l) => l.newLineNumber === lineNumber);
          if (
            atAnchor &&
            (atAnchor.content.trim().includes(firstNonEmpty) ||
              firstNonEmpty.includes(atAnchor.content.trim()))
          ) {
            return { content: atAnchor.content, lineNumber: atAnchor.newLineNumber };
          }
        }
        return null;
      }
    }

    const matches = currentLines.filter((line) => line.content.trim() === snippet);
    if (matches.length === 1) {
      return { content: matches[0].content, lineNumber: matches[0].newLineNumber };
    }
    if (lineNumber !== null) {
      const exactNum = matches.find((line) => line.newLineNumber === lineNumber);
      if (exactNum) {
        return { content: exactNum.content, lineNumber: exactNum.newLineNumber };
      }
      const lineAtNum = currentLines.find((line) => line.newLineNumber === lineNumber);
      if (lineAtNum) {
        const lineTrim = lineAtNum.content.trim();
        if (
          lineTrim.includes(snippet) ||
          snippet.includes(lineTrim) ||
          collapseWs(lineTrim) === collapseWs(snippet)
        ) {
          return { content: lineAtNum.content, lineNumber: lineAtNum.newLineNumber };
        }
      }
      return null;
    }
    const partialMatches = currentLines.filter((line) => {
      const lt = line.content.trim();
      return lt.includes(snippet) || (snippet.length >= 12 && lt.includes(snippet.slice(0, 60)));
    });
    if (partialMatches.length === 1) {
      return { content: partialMatches[0].content, lineNumber: partialMatches[0].newLineNumber };
    }
    return null;
  }
  if (lineNumber !== null) {
    const match = currentLines.find((line) => line.newLineNumber === lineNumber);
    return match ? { content: match.content, lineNumber: match.newLineNumber } : null;
  }
  return null;
}

function getDeletedGuardRestoration(
  diffFiles: DiffFile[],
  filePath: string,
  lineNumber: number | null,
  codeSnippet: string | null
): { anchorLineNumber: number | null; originalCode: string; suggestedCode: string } | null {
  const file = findDiffFile(diffFiles, filePath);
  if (!file) return null;
  const snippetTrim = (codeSnippet || '').trim();

  for (const hunk of file.hunks) {
    for (let i = 0; i < hunk.lines.length; i += 1) {
      const line = hunk.lines[i];
      if (line.type !== 'del') continue;
      const matchesLine = lineNumber !== null && line.oldLineNumber === lineNumber;
      const matchesSnippet =
        Boolean(snippetTrim) &&
        (line.content.trim() === snippetTrim || line.content.trim().includes(snippetTrim));
      if (!matchesLine && !matchesSnippet) continue;

      let nextKept: typeof line | undefined;
      for (let j = i + 1; j < hunk.lines.length; j += 1) {
        if (hunk.lines[j].type !== 'del' && hunk.lines[j].content.trim()) {
          nextKept = hunk.lines[j];
          break;
        }
      }
      let prevKept: typeof line | undefined;
      for (let j = i - 1; j >= 0; j -= 1) {
        if (hunk.lines[j].type !== 'del' && hunk.lines[j].content.trim()) {
          prevKept = hunk.lines[j];
          break;
        }
      }

      if (nextKept && nextKept.type === 'context') {
        return {
          anchorLineNumber: nextKept.newLineNumber,
          originalCode: nextKept.content,
          suggestedCode: `${line.content}\n${nextKept.content}`,
        };
      }
      if (prevKept) {
        return {
          anchorLineNumber: prevKept.newLineNumber,
          originalCode: prevKept.content,
          suggestedCode: `${prevKept.content}\n${line.content}`,
        };
      }
      if (nextKept) {
        return {
          anchorLineNumber: nextKept.newLineNumber,
          originalCode: nextKept.content,
          suggestedCode: `${line.content}\n${nextKept.content}`,
        };
      }
    }
  }
  return null;
}

function transformLineForRule(
  ruleId: string,
  originalLine: string,
  recommendation: string
): string {
  const indentMatch = originalLine.match(/^(\s*)/);
  const indent = indentMatch ? indentMatch[1] : '';
  const trimmed = originalLine.trim();

  switch (ruleId) {
    case 'SEC-TLS-DISABLED':
      return originalLine
        .replace(/rejectUnauthorized\s*:\s*false/gi, 'rejectUnauthorized: true')
        .replace(/NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]0['"]/gi, "NODE_TLS_REJECT_UNAUTHORIZED='1'")
        .replace(/verify\s*=\s*False/g, 'verify=True')
        .replace(/InsecureSkipVerify\s*:\s*true/gi, 'InsecureSkipVerify: false');

    case 'SEC-CORS-WILDCARD':
      return originalLine
        .replace(/origin\s*:\s*['"]\*['"]/g, "origin: process.env.ALLOWED_ORIGIN || ''")
        .replace(/ignoreExpiration\s*:\s*true/g, 'ignoreExpiration: false')
        .replace(/ALLOW_ALL_ORIGINS\s*=\s*True/g, 'ALLOW_ALL_ORIGINS = False');

    case 'QUAL-DEBUG-LEFTOVER': {
      if (/\bdebugger\s*;?$/.test(trimmed)) {
        return '';
      }
      if (/pdb\.set_trace\s*\(\)/.test(trimmed)) {
        return '';
      }
      if (/console\.log\s*\(/.test(trimmed)) {
        return originalLine.replace(/console\.log\s*\(/g, 'logger.info(');
      }
      return '';
    }

    case 'QUAL-TS-ANY-BYPASS':
      return originalLine
        .replace(/:\s*any\b/g, ': unknown')
        .replace(/\bas\s+any\b/g, 'as unknown')
        .replace(/@ts-ignore/g, '@ts-expect-error')
        .replace(/@ts-nocheck/g, '// Strict TypeScript checks enabled');

    case 'SEC-RCE-EVAL': {
      if (/\beval\s*\(([^)]+)\)/.test(trimmed)) {
        return originalLine.replace(/\beval\s*\(([^)]+)\)/g, 'JSON.parse($1)');
      }
      if (/shell\s*:\s*true/i.test(trimmed)) {
        return originalLine.replace(/shell\s*:\s*true/gi, 'shell: false');
      }
      if (/shell\s*=\s*True/.test(trimmed)) {
        return originalLine.replace(/shell\s*=\s*True/g, 'shell=False');
      }
      if (/yaml\.load\s*\(/.test(trimmed)) {
        return originalLine.replace(/yaml\.load\s*\(/g, 'yaml.safe_load(');
      }
      return originalLine;
    }

    case 'SEC-SECRET-KEY': {
      const assignMatch = originalLine.match(
        /^(\s*(?:const|let|var)?\s*[A-Za-z0-9_.]+\s*[:=]\s*)(['"`][^'"`]+['"`])(.*)$/
      );
      if (assignMatch) {
        const keyName =
          assignMatch[1]
            .replace(/^\s*(?:const|let|var)\s+/, '')
            .replace(/[:=\s]+$/, '')
            .replace(/[^A-Za-z0-9_]/g, '_')
            .toUpperCase() || 'APP_SECRET';
        return `${assignMatch[1]}process.env.${keyName} || ''${assignMatch[3]}`;
      }
      return originalLine;
    }

    case 'SEC-SQL-INJECTION': {
      const templateSql = originalLine.match(/`([^`]*\$\{([^}]+)\}[^`]*)`/);
      if (templateSql) {
        let paramIdx = 0;
        const params: string[] = [];
        const parameterized = templateSql[1].replace(/\$\{([^}]+)\}/g, (_m, expr) => {
          paramIdx += 1;
          params.push(String(expr).trim());
          return `$${paramIdx}`;
        });
        return originalLine.replace(
          templateSql[0],
          `'${parameterized}', [${params.join(', ')}]`
        );
      }
      return originalLine;
    }

    case 'SEC-XSS-HTML': {
      const reactDanger = originalLine.match(
        /dangerouslySetInnerHTML=\{\{\s*__html\s*:\s*([^}]+)\}\}/
      );
      if (reactDanger) {
        return originalLine.replace(
          reactDanger[0],
          `data-sanitized="true">{/* Render safely or sanitize with DOMPurify */} `
        ).replace(/>\s*data-sanitized="true">/, '>');
      }
      if (/\.innerHTML\s*=/.test(trimmed)) {
        return originalLine.replace(/\.innerHTML\s*=/g, '.textContent =');
      }
      if (/document\.write\s*\(/.test(trimmed)) {
        return originalLine;
      }
      return originalLine;
    }

    case 'PROD-PROCESS-EXIT':
      if (/process\.exit\s*\(/.test(trimmed)) {
        return `${indent}throw new Error('Graceful shutdown error: avoid abrupt process.exit()');`;
      }
      if (/sys\.exit\s*\(/.test(trimmed)) {
        return `${indent}raise RuntimeError('Graceful shutdown error: avoid abrupt sys.exit()')`;
      }
      return `${indent}return; // Avoid hard process exit`;

    case 'PROD-LOCALHOST-HARDCODED':
      return originalLine.replace(
        /(['"`])(https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?[^'"`]*)\1/gi,
        (_m, _q, url) => `process.env.SERVICE_BASE_URL || '${url}'`
      );

    case 'PERF-SYNC-IO':
      return originalLine
        .replace(/\bfs\.readFileSync\s*\(/g, 'await fs.promises.readFile(')
        .replace(/\bfs\.writeFileSync\s*\(/g, 'await fs.promises.writeFile(')
        .replace(/\bfs\.appendFileSync\s*\(/g, 'await fs.promises.appendFile(')
        .replace(/\breadFileSync\s*\(/g, 'await fs.promises.readFile(')
        .replace(/\bwriteFileSync\s*\(/g, 'await fs.promises.writeFile(')
        .replace(/\bexecSync\s*\(/g, 'await execFileAsync(');

    case 'DB-UNBOUNDED-QUERY':
      if (/SELECT\s+\*\s+FROM/i.test(trimmed) && !/\bLIMIT\b/i.test(trimmed)) {
        return originalLine.replace(/;?\s*$/, ' LIMIT 100;');
      }
      if (/\.findMany\s*\(\s*\)/.test(trimmed)) {
        return originalLine.replace(/\.findMany\s*\(\s*\)/g, '.findMany({ take: 100 })');
      }
      if (/\.findAll\s*\(\s*\)/.test(trimmed)) {
        return originalLine.replace(/\.findAll\s*\(\s*\)/g, '.findAll({ limit: 100 })');
      }
      return originalLine;

    case 'BUG-UNSAFE-JSON-PARSE': {
      const assign = originalLine.match(/^(\s*(?:const|let|var)\s+[A-Za-z0-9_]+\s*=\s*)(JSON\.parse\([^;]+)\s*;?\s*$/);
      if (assign) {
        return `${assign[1]}(() => { try { return ${assign[2]}; } catch { return null; } })();`;
      }
      return `${indent}try {\n${indent}  ${trimmed}\n${indent}} catch (err) {\n${indent}  throw new Error('Invalid JSON payload');\n${indent}}`;
    }

    case 'REL-ERROR-SWALLOWED':
      return originalLine.replace(
        /catch\s*(\([^)]*\))?\s*\{\s*(\/\/.*)?\}/,
        'catch (err) { throw err instanceof Error ? err : new Error(String(err)); }'
      );

    case 'PROD-DOCKER-LATEST':
      return originalLine.replace(/^(FROM\s+[^\s:]+)(?::latest)?\s*$/i, '$1:20-alpine');

    default: {
      if (ruleId.startsWith('MD-')) {
        if (/console\.log\s*\(/.test(trimmed)) {
          return originalLine.replace(/console\.log\s*\(/g, 'logger.info(');
        }
        if (/\bvar\s+/.test(trimmed)) {
          return originalLine.replace(/\bvar\s+/, 'const ');
        }
        if (/:\s*any\b/.test(trimmed)) {
          return originalLine.replace(/:\s*any\b/g, ': unknown');
        }
      }
      return originalLine;
    }
  }
}

export function getSafeBuiltInReplacement(ruleId: string, originalLine: string): string | null {
  if (
    ruleId === 'QUAL-DEBUG-LEFTOVER' &&
    /^\s*(?:console\.log\s*\(.*\);?|debugger\s*;?|pdb\.set_trace\s*\(\);?)\s*$/.test(originalLine)
  ) {
    return '';
  }

  if (ruleId === 'LINT-no-extra-boolean-cast' || ruleId === 'LINT-@eslint/no-extra-boolean-cast') {
    const replaced = originalLine
      .replace(/(\b(?:if|while)\s*\(\s*)!!(?=[A-Za-z_$(])/g, '$1')
      .replace(/(\bBoolean\s*\(\s*)!!(?=[A-Za-z_$(])/g, '$1')
      .replace(/=\s*!!([A-Za-z_$][A-Za-z0-9_$.]*)\s*\?/g, '= $1 ?')
      .replace(/([?:&|,(]\s*)!!([A-Za-z_$][A-Za-z0-9_$.]*)\s*(?=[?:&|)])/g, '$1$2');
    if (replaced !== originalLine) return replaced;
  }

  if (ruleId === 'SEC-TLS-DISABLED') {
    const replaced = originalLine
      .replace(/rejectUnauthorized\s*:\s*false/g, 'rejectUnauthorized: true')
      .replace(/NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*(['"])0\1/g, "NODE_TLS_REJECT_UNAUTHORIZED='1'")
      .replace(/\bverify\s*=\s*False\b/g, 'verify=True')
      .replace(/InsecureSkipVerify\s*:\s*true/g, 'InsecureSkipVerify: false');
    if (replaced !== originalLine) return replaced;
  }

  if (ruleId === 'SEC-CORS-WILDCARD') {
    const replaced = originalLine
      .replace(/ignoreExpiration\s*:\s*true/g, 'ignoreExpiration: false')
      .replace(/\bALLOW_ALL_ORIGINS\s*=\s*True\b/g, 'ALLOW_ALL_ORIGINS = False');
    if (replaced !== originalLine) return replaced;
  }

  if (ruleId === 'SEC-RCE-EVAL') {
    const replaced = originalLine
      .replace(/shell\s*:\s*true\b/g, 'shell: false')
      .replace(/\bshell\s*=\s*True\b/g, 'shell=False')
      .replace(/\byaml\.load\s*\(/g, 'yaml.safe_load(');
    if (replaced !== originalLine) return replaced;
  }

  if (ruleId === 'SEC-SENSITIVE-LOG') {
    const templateRedacted = originalLine.replace(
      /\$\{\s*(?:token|jwt|authToken|accessToken|refreshToken|password|secret|apiKey|privateKey)\s*\}/gi,
      '[REDACTED]'
    );
    if (templateRedacted !== originalLine) return templateRedacted;
    const argRedacted = originalLine.replace(
      /,\s*(?:token|jwt|authToken|accessToken|refreshToken|password|secret|apiKey|privateKey)\b/gi,
      ", '[REDACTED]'"
    );
    if (argRedacted !== originalLine) return argRedacted;
  }

  if (ruleId === 'BUG-LOGICAL-AND-OR-CRASH') {
    const replaced = originalLine.replace(
      /(\bif\s*\(\s*!([A-Za-z_$][A-Za-z0-9_$]*)\s*)&&(\s*!\2\s*(?:\[\s*\d+\s*\]|\.(?:length|size)\b))/g,
      '$1||$3'
    );
    if (replaced !== originalLine) return replaced;
  }

  return null;
}

function findMatchingParenEnd(text: string, openParenIdx: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  for (let i = openParenIdx; i < text.length; i++) {
    const ch = text[i];
    if (inSingle || inDouble || inTemplate) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function buildJsonParseCandidates(originalLine: string): string[] {
  const candidates: string[] = [];
  const pushUnique = (val: string) => {
    if (val !== originalLine && !candidates.includes(val)) candidates.push(val);
  };

  // 1. Simplify JSON.parse(JSON.stringify(x)) -> x cleanly
  const cloneMatch = /JSON\.parse\s*\(\s*JSON\.stringify\s*\(/.exec(originalLine);
  if (cloneMatch) {
    const outerOpen = originalLine.indexOf('(', cloneMatch.index + 'JSON.parse'.length);
    const innerOpen = cloneMatch.index + cloneMatch[0].length - 1;
    const innerClose = findMatchingParenEnd(originalLine, innerOpen);
    const outerClose = outerOpen !== -1 ? findMatchingParenEnd(originalLine, outerOpen) : -1;
    if (innerClose !== -1 && outerClose !== -1 && outerClose > innerClose) {
      const innerExpr = originalLine.slice(innerOpen + 1, innerClose).trim();
      if (innerExpr) {
        pushUnique(
          `${originalLine.slice(0, cloneMatch.index)}${innerExpr}${originalLine.slice(outerClose + 1)}`
        );
      }
    }
  }

  // 2. Guard remaining JSON.parse(arg) calls inside expressions / properties
  const parseMatch = /\bJSON\.parse\s*\(/.exec(originalLine);
  if (parseMatch) {
    const openIdx = parseMatch.index + parseMatch[0].length - 1;
    const closeIdx = findMatchingParenEnd(originalLine, openIdx);
    if (closeIdx !== -1) {
      const argExpr = originalLine.slice(openIdx + 1, closeIdx).trim();
      const before = originalLine.slice(0, parseMatch.index);
      const after = originalLine.slice(closeIdx + 1);
      const hintText = `${before} ${argExpr}`;
      const fallbacks: string[] = [];
      if (/(?:ids|list|items|arr|bricks|rows|cols|keys)\b/i.test(hintText)) {
        fallbacks.push('[]', 'null', '{}');
      } else if (/(?:players|data|config|map|obj|meta|settings|options)\b/i.test(hintText)) {
        fallbacks.push('{}', '[]', 'null');
      } else {
        fallbacks.push('null', '[]', '{}');
      }
      for (const fb of fallbacks) {
        pushUnique(`${before}(() => { try { return JSON.parse(${argExpr}); } catch { return ${fb}; } })()${after}`);
      }
    }
  }

  return candidates;
}

function buildEmptyBlockEdit(
  diffFiles: DiffFile[],
  filePath: string,
  lineNumber: number | null,
  rawSnippet: string
): { originalCode: string; suggestedCode: string } | null {
  if (!/\}\s*else\s*\{\s*$/.test(rawSnippet) && !/^\s*else\s*\{\s*$/.test(rawSnippet)) {
    return null;
  }
  const df = diffFiles.find((f) => f.filename === filePath);
  if (!df) return null;
  const lines = df.hunks.flatMap((h) => h.lines.filter((l) => l.type !== 'del'));
  const startIdx =
    lineNumber !== null
      ? lines.findIndex((l) => l.newLineNumber === lineNumber)
      : lines.findIndex((l) => l.content.trim() === rawSnippet.trim());
  if (startIdx === -1) return null;

  const collected: string[] = [lines[startIdx].content];
  for (let i = startIdx + 1; i < Math.min(lines.length, startIdx + 10); i++) {
    const txt = lines[i].content;
    collected.push(txt);
    if (/^\s*\}\s*$/.test(txt)) {
      const indentMatch = rawSnippet.match(/^(\s*)/);
      const indent = indentMatch ? indentMatch[1] : '';
      return {
        originalCode: collected.join('\n'),
        suggestedCode: `${indent}}`,
      };
    }
    if (txt.trim() !== '' && !txt.trim().startsWith('//')) {
      return null;
    }
  }
  return null;
}

function isTypeSafetyBypassFinding(ruleId: string, originalLine: string): boolean {
  if (ruleId === 'QUAL-TS-ANY-BYPASS') return true;
  if (
    (ruleId.startsWith('MD-') || ruleId.startsWith('LINT-')) &&
    /(@ts-ignore|@ts-nocheck|:\s*any\b|\bas\s+any\b)/.test(originalLine)
  ) {
    return true;
  }
  return false;
}

function isAnyIdentifierSafeInDiff(
  diffFiles: DiffFile[],
  filePath: string,
  lineNumber: number | null,
  originalLine: string
): boolean {
  if (/@ts-ignore|@ts-nocheck/.test(originalLine) && !/:\s*any\b|\bas\s+any\b/.test(originalLine)) {
    return true;
  }
  if (/\bcatch\s*\(/.test(originalLine)) {
    // Only safe without tsconfig inspection if we know catch variable isn't dereferenced
    const catchVar = originalLine.match(/\bcatch\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*any\s*\)/)?.[1];
    if (!catchVar) return false;
    const df = diffFiles.find((f) => f.filename === filePath);
    if (!df) return false;
    const lines = df.hunks.flatMap((h) => h.lines.filter((l) => l.type !== 'del'));
    const startIdx = lineNumber !== null ? lines.findIndex((l) => l.newLineNumber === lineNumber) : -1;
    const windowLines = lines.slice(startIdx >= 0 ? startIdx + 1 : 0, (startIdx >= 0 ? startIdx : 0) + 15);
    const propRegex = new RegExp(`\\b${catchVar}\\s*(?:\\.|\\[|\\()`, 'g');
    return !windowLines.some((l) => propRegex.test(l.content));
  }

  const typedIdentifiers: string[] = [];
  const paramRegex = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*any\b/g;
  let m: RegExpExecArray | null;
  while ((m = paramRegex.exec(originalLine)) !== null) {
    typedIdentifiers.push(m[1]);
  }
  if (typedIdentifiers.length === 0) {
    return /\bas\s+any\b/.test(originalLine);
  }

  const df = diffFiles.find((f) => f.filename === filePath);
  if (!df) return false;
  const lines = df.hunks.flatMap((h) => h.lines.filter((l) => l.type !== 'del'));
  const startIdx = lineNumber !== null ? lines.findIndex((l) => l.newLineNumber === lineNumber) : -1;
  const windowLines = lines.slice(
    startIdx >= 0 ? startIdx + 1 : 0,
    (startIdx >= 0 ? startIdx : 0) + 25
  );
  for (const ident of typedIdentifiers) {
    const usageRegex = new RegExp(`\\b${ident}\\s*(?:\\.|\\[|\\()`, 'g');
    if (windowLines.some((l) => usageRegex.test(l.content))) {
      return false;
    }
  }
  return true;
}

function buildTypeSafetyCandidates(
  originalLine: string,
  hasProjectTsVerifier: boolean
): string[] {
  const candidates: string[] = [];
  const pushUnique = (val: string) => {
    if (val !== originalLine && !candidates.includes(val)) {
      candidates.push(val);
    }
  };

  if (/@ts-ignore|@ts-nocheck/.test(originalLine)) {
    pushUnique(
      originalLine
        .replace(/@ts-ignore/g, '@ts-expect-error')
        .replace(/@ts-nocheck/g, '// Strict TypeScript checks enabled')
    );
  }

  const catchMatch = /\bcatch\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*any\s*\)/.exec(originalLine);
  if (catchMatch) {
    const catchVar = catchMatch[1];
    pushUnique(
      originalLine.replace(/\bcatch\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*any\s*\)/g, 'catch ($1: unknown)')
    );
    if (hasProjectTsVerifier) {
      pushUnique(
        originalLine.replace(/\bcatch\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*any\s*\)/g, 'catch ($1)')
      );
      if (/\{\s*$/.test(originalLine)) {
        const baseIndent = originalLine.match(/^([\t ]*)/)?.[1] || '';
        const narrowedLine = originalLine.replace(
          /\bcatch\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*any\s*\)/,
          'catch (_caughtErr: unknown)'
        );
        pushUnique(
          `${narrowedLine}\n${baseIndent}  const ${catchVar} = _caughtErr instanceof Error ? _caughtErr : new Error(String(_caughtErr));`
        );
      }
    }
  }

  if (hasProjectTsVerifier && /\breq\s*:\s*any\b/.test(originalLine) && /\bres\s*:\s*any\b/.test(originalLine)) {
    const httpQualified = originalLine
      .replace(/\breq\s*:\s*any\b/g, 'req: http.IncomingMessage')
      .replace(/\bres\s*:\s*any\b/g, 'res: http.ServerResponse')
      .replace(/\bnext\s*:\s*any\b/g, 'next: () => void');
    pushUnique(httpQualified);
    const directNamed = originalLine
      .replace(/\breq\s*:\s*any\b/g, 'req: IncomingMessage')
      .replace(/\bres\s*:\s*any\b/g, 'res: ServerResponse')
      .replace(/\bnext\s*:\s*any\b/g, 'next: () => void');
    pushUnique(directNamed);
  }

  const objInitMatch = originalLine.match(
    /^(\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*:\s*)any(\s*=\s*\{\s*\}\s*;?\s*)$/
  );
  if (objInitMatch) {
    pushUnique(`${objInitMatch[1]}Record<string, string>${objInitMatch[2]}`);
    pushUnique(`${objInitMatch[1]}Record<string, unknown>${objInitMatch[2]}`);
  }

  const arrInitMatch = originalLine.match(
    /^(\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*:\s*)any(\s*=\s*\[\s*\]\s*;?\s*)$/
  );
  if (arrInitMatch) {
    pushUnique(`${arrInitMatch[1]}unknown[]${arrInitMatch[2]}`);
    pushUnique(`${arrInitMatch[1]}Record<string, unknown>[]${arrInitMatch[2]}`);
  }

  if (/:\s*any\b|\bas\s+any\b/.test(originalLine)) {
    pushUnique(
      originalLine
        .replace(/:\s*any\b/g, ': unknown')
        .replace(/\bas\s+any\b/g, 'as unknown')
    );
  }

  return candidates;
}

interface TsCandidateVerifier {
  verifyAndCommitCandidate: (params: {
    filePath: string;
    lineNumber: number | null;
    originalCode: string;
    candidateCode: string;
  }) => boolean;
  synthesizeTypedParamCandidates: (params: {
    filePath: string;
    lineNumber: number | null;
    originalCode: string;
  }) => string[];
}

function createTsCandidateVerifier(rawProjectRoot?: string): TsCandidateVerifier | null {
  if (!rawProjectRoot) {
    return null;
  }
  const projectRoot = path.resolve(rawProjectRoot);
  if (!ts.sys.directoryExists(projectRoot)) {
    return null;
  }

  const candidateConfigPath = path.join(projectRoot, 'tsconfig.json');
  const configPath = ts.sys.fileExists(candidateConfigPath) ? candidateConfigPath : null;
  if (!configPath) {
    return null;
  }

  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) {
    return null;
  }

  const parsedConfig = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath));
  const compilerOptions: ts.CompilerOptions = {
    ...parsedConfig.options,
    noEmit: true,
  };
  const rootNames = new Set(parsedConfig.fileNames.map((f) => path.resolve(f)));
  let baselineProgram: ts.Program | null = null;
  let baselineCounts: Map<string, number> | null = null;
  const acceptedFileOverrides = new Map<string, string>();
  const diagnosticKey = (diagnostic: ts.Diagnostic) =>
    [
      diagnostic.file ? path.resolve(diagnostic.file.fileName) : '',
      diagnostic.code,
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    ].join(':');

  const ensureBaseline = () => {
    if (baselineProgram && baselineCounts) return;
    baselineProgram = ts.createProgram([...rootNames], compilerOptions);
    baselineCounts = new Map<string, number>();
    for (const d of ts.getPreEmitDiagnostics(baselineProgram)) {
      if (d.category !== ts.DiagnosticCategory.Error) continue;
      const key = diagnosticKey(d);
      baselineCounts.set(key, (baselineCounts.get(key) || 0) + 1);
    }
  };

  return {
    verifyAndCommitCandidate: ({ filePath, lineNumber, originalCode, candidateCode }) => {
      const ext = path.extname(filePath).toLowerCase();
      if (!['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) {
        return true;
      }
      if (/^\.[cm]?jsx?$/i.test(ext) && !compilerOptions.allowJs) {
        try {
          validateGeneratedFileSyntax(filePath, candidateCode);
          return true;
        } catch {
          return false;
        }
      }

      const absPath = path.resolve(projectRoot, filePath);
      const currentContent = acceptedFileOverrides.get(absPath) ?? ts.sys.readFile(absPath);
      if (typeof currentContent !== 'string') return false;

      const applied = applySuggestionsToFileContent(currentContent, [
        {
          id: 'verify-candidate',
          reviewId: 'verify',
          repositoryId: 'verify',
          findingId: null,
          ruleId: 'VERIFY',
          severity: 'medium',
          title: 'Verify candidate',
          filePath,
          lineNumber,
          originalCode,
          suggestedCode: candidateCode,
          explanation: '',
          status: 'pending',
          reviewedByUserId: null,
          committedSha: null,
          createdAt: '',
          updatedAt: '',
        },
      ]);
      if (applied.appliedCount !== 1) {
        return false;
      }

      try {
        validateGeneratedFileSyntax(filePath, applied.updatedContent);
      } catch {
        return false;
      }

      ensureBaseline();
      if (!baselineProgram || !baselineCounts) return false;

      const trialOverrides = new Map(acceptedFileOverrides);
      trialOverrides.set(absPath, applied.updatedContent);
      const allRootNames = new Set(rootNames);
      allRootNames.add(absPath);

      const host = ts.createCompilerHost(compilerOptions);
      const originalGetSourceFile = host.getSourceFile.bind(host);
      const originalReadFile = host.readFile.bind(host);
      host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
        const resolved = path.resolve(fileName);
        const overrideText = trialOverrides.get(resolved);
        if (overrideText !== undefined) {
          return ts.createSourceFile(fileName, overrideText, languageVersion, true);
        }
        const cached = baselineProgram?.getSourceFile(fileName);
        return cached ?? originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile);
      };
      host.readFile = (fileName) => {
        const resolved = path.resolve(fileName);
        return trialOverrides.get(resolved) ?? originalReadFile(fileName);
      };

      const trialProgram = ts.createProgram([...allRootNames], compilerOptions, host, baselineProgram);
      const remainingBaseline = new Map(baselineCounts);
      for (const diagnostic of ts.getPreEmitDiagnostics(trialProgram)) {
        if (diagnostic.category !== ts.DiagnosticCategory.Error) continue;
        const key = diagnosticKey(diagnostic);
        const count = remainingBaseline.get(key) || 0;
        if (count > 0) {
          remainingBaseline.set(key, count - 1);
        } else {
          return false;
        }
      }

      acceptedFileOverrides.set(absPath, applied.updatedContent);
      return true;
    },
    synthesizeTypedParamCandidates: ({ filePath, lineNumber, originalCode }) => {
      if (lineNumber === null || path.extname(filePath).toLowerCase().search(/\.tsx?$/) === -1) {
        return [];
      }
      const paramMatch = /\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*any\b/.exec(originalCode);
      if (!paramMatch) return [];
      const paramName = paramMatch[1];

      ensureBaseline();
      if (!baselineProgram) return [];
      const absPath = path.resolve(projectRoot, filePath);
      const sourceFile = baselineProgram.getSourceFile(absPath);
      if (!sourceFile) return [];

      type ConcreteFn =
        | ts.FunctionDeclaration
        | ts.ArrowFunction
        | ts.FunctionExpression
        | ts.MethodDeclaration;

      const isConcreteFunction = (node: ts.Node): node is ConcreteFn =>
        ts.isFunctionDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node) ||
        ts.isMethodDeclaration(node);

      const checker = baselineProgram.getTypeChecker();
      const findFn = (node: ts.Node): ConcreteFn | null => {
        if (
          isConcreteFunction(node) &&
          node.parameters.some((p) => {
            if (!ts.isIdentifier(p.name) || p.name.text !== paramName) return false;
            const pos = sourceFile.getLineAndCharacterOfPosition(p.getStart(sourceFile));
            return pos.line + 1 === lineNumber;
          })
        ) {
          return node;
        }
        return ts.forEachChild(node, findFn) ?? null;
      };
      const foundFn = findFn(sourceFile);
      if (!foundFn?.body) return [];

      const propTypes = new Map<string, string>();
      const inspectExpr = (node: ts.Node) => {
        if (
          ts.isPropertyAccessExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === paramName
        ) {
          const propName = node.name.text;
          let inferred = 'unknown';

          // Check if directly assigned inside an object literal property with contextual type
          const checkParent: ts.Node | undefined = node.parent;
          if (ts.isPropertyAssignment(checkParent) && checkParent.initializer === node && ts.isObjectLiteralExpression(checkParent.parent)) {
            const ctxType = checker.getContextualType(checkParent.parent);
            const targetKey = ts.isIdentifier(checkParent.name) ? checkParent.name.text : propName;
            const sym = ctxType?.getProperty(targetKey);
            if (sym) {
              const propType = checker.getTypeOfSymbolAtLocation(sym, checkParent);
              const str = checker.typeToString(propType, undefined, ts.TypeFormatFlags.NoTruncation);
              if (str && !/\bany\b/.test(str)) {
                inferred = str;
              }
            }
          }

          const prev = propTypes.get(propName);
          if (!prev || prev === 'unknown') {
            propTypes.set(propName, inferred);
          } else if (prev !== inferred && inferred !== 'unknown' && !prev.includes(inferred)) {
            propTypes.set(propName, `${prev} & ${inferred}`);
          }
        }
        ts.forEachChild(node, inspectExpr);
      };
      if (foundFn.body) {
        inspectExpr(foundFn.body);
      }
      if (propTypes.size === 0) return [];

      const typeLiteral = `{ ${Array.from(propTypes.entries())
        .map(([k, t]) => `${k}: ${t}`)
        .join('; ')} }`;
      const exactRegex = new RegExp(`(\\b${paramName}\\s*:\\s*)any\\b`);
      const replaced = originalCode.replace(exactRegex, `$1${typeLiteral}`);
      return replaced !== originalCode ? [replaced] : [];
    },
  };
}

function readTsAliasConfig(projectRoot?: string): {
  baseUrlRel: string | null;
  paths: Array<{ prefix: string; suffix: string; targetPrefix: string; targetSuffix: string }>;
} {
  if (!projectRoot) return { baseUrlRel: null, paths: [] };
  const tsconfigPath = path.join(projectRoot, 'tsconfig.json');
  if (!ts.sys.fileExists(tsconfigPath)) return { baseUrlRel: null, paths: [] };
  const cfg = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (cfg.error || !cfg.config) return { baseUrlRel: null, paths: [] };
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, path.dirname(tsconfigPath));
  const rawBaseUrl = parsed.options.baseUrl
    ? path.relative(projectRoot, parsed.options.baseUrl).split(path.sep).join('/').replace(/\/+$/, '')
    : null;
  const pathRules: Array<{
    prefix: string;
    suffix: string;
    targetPrefix: string;
    targetSuffix: string;
  }> = [];
  for (const [aliasPattern, targets] of Object.entries(parsed.options.paths || {})) {
    if (!Array.isArray(targets) || targets.length === 0) continue;
    const starIdx = aliasPattern.indexOf('*');
    const prefix = starIdx >= 0 ? aliasPattern.slice(0, starIdx) : aliasPattern;
    const suffix = starIdx >= 0 ? aliasPattern.slice(starIdx + 1) : '';
    for (const target of targets) {
      const resolvedTarget = rawBaseUrl
        ? path.posix.normalize(path.posix.join(rawBaseUrl, target))
        : target.replace(/^\.\//, '');
      const tStar = resolvedTarget.indexOf('*');
      pathRules.push({
        prefix,
        suffix,
        targetPrefix: tStar >= 0 ? resolvedTarget.slice(0, tStar) : resolvedTarget,
        targetSuffix: tStar >= 0 ? resolvedTarget.slice(tStar + 1) : '',
      });
    }
  }
  return { baseUrlRel: rawBaseUrl, paths: pathRules };
}

function buildRelativeImportAliasCandidates(
  filePath: string,
  originalLine: string,
  projectRoot?: string
): string[] {
  const match = originalLine.match(
    /^(\s*(?:import\b[\s\S]*?\bfrom\s+|import\s+|export\b[\s\S]*?\bfrom\s+|require\s*\(\s*))(['"])(\.\.\/[^'"]+)\2(.*)$/
  );
  if (!match) return [];
  const [, before, quote, relSpec, after] = match;
  const normFile = normalizeRepoPath(filePath);
  const resolvedTarget = path.posix.normalize(
    path.posix.join(path.posix.dirname(normFile), relSpec)
  );
  if (resolvedTarget.startsWith('..')) return [];

  const candidates: string[] = [];
  const pushSpec = (spec: string) => {
    const clean = spec.replace(/^\/+/, '');
    if (!clean || clean.startsWith('.')) return;
    const line = `${before}${quote}${clean}${quote}${after}`;
    if (line !== originalLine && !candidates.includes(line)) {
      candidates.push(line);
    }
  };

  const tsAlias = readTsAliasConfig(projectRoot);
  for (const rule of tsAlias.paths) {
    if (
      resolvedTarget.startsWith(rule.targetPrefix) &&
      resolvedTarget.endsWith(rule.targetSuffix)
    ) {
      const middle = resolvedTarget.slice(
        rule.targetPrefix.length,
        rule.targetSuffix.length ? resolvedTarget.length - rule.targetSuffix.length : undefined
      );
      pushSpec(`${rule.prefix}${middle}${rule.suffix}`);
    }
  }

  if (tsAlias.baseUrlRel !== null) {
    const prefix = tsAlias.baseUrlRel ? `${tsAlias.baseUrlRel}/` : '';
    if (!prefix || resolvedTarget.startsWith(prefix)) {
      pushSpec(prefix ? resolvedTarget.slice(prefix.length) : resolvedTarget);
    }
  }

  if (normFile.startsWith('src/') && resolvedTarget.startsWith('src/')) {
    pushSpec(resolvedTarget.slice('src/'.length));
    pushSpec(`@/${resolvedTarget.slice('src/'.length)}`);
  } else {
    pushSpec(resolvedTarget);
  }

  return candidates;
}

function splitTopLevelByComma(inner: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (inSingle || inDouble || inTemplate) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === '(') paren += 1;
    else if (ch === ')' && paren > 0) paren -= 1;
    else if (ch === '{') brace += 1;
    else if (ch === '}' && brace > 0) brace -= 1;
    else if (ch === '[') bracket += 1;
    else if (ch === ']' && bracket > 0) bracket -= 1;
    else if (ch === ',' && paren === 0 && brace === 0 && bracket === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function findMatchingDelimiter(
  text: string,
  openIdx: number,
  openCh: '(' | '{' | '[',
  closeCh: ')' | '}' | ']'
): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inSingle || inDouble || inTemplate) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitLongStringOrTemplate(
  expr: string,
  indent: string,
  maxLen: number,
  isContinuation = false
): string {
  if (`${indent}${expr}`.length <= maxLen) return `${indent}${expr}`;

  // Handle "prop: '...'" or "const x = '...';"
  const prefixAssign = expr.match(
    /^((?:[A-Za-z0-9_$"']+\s*:|(?:const|let|var)\s+[A-Za-z0-9_$]+\s*=)\s*)(`[\s\S]*`|'[^']*'|"[^"]*")(\s*[,;]?)$/
  );
  if (prefixAssign) {
    const splitLiteral = splitLongStringOrTemplate(
      prefixAssign[2],
      `${indent}  `,
      maxLen,
      true
    );
    const trimmedSplit = splitLiteral.replace(/^[\t ]+/, '');
    if (`${indent}${prefixAssign[1]}`.length + trimmedSplit.split('\n')[0].length <= maxLen) {
      return `${indent}${prefixAssign[1]}${trimmedSplit}${prefixAssign[3]}`;
    }
    return `${indent}${prefixAssign[1].trimEnd()}\n${splitLiteral}${prefixAssign[3]}`;
  }

  const trailingMatch = expr.match(/^(`[\s\S]*`|'[^']*'|"[^"]*")(\s*[,;]?)$/);
  const literal = trailingMatch ? trailingMatch[1] : expr;
  const trailing = trailingMatch ? trailingMatch[2] : '';

  const isTemplate = literal.startsWith('`') && literal.endsWith('`');
  const isSingle = literal.startsWith("'") && literal.endsWith("'");
  const isDouble = literal.startsWith('"') && literal.endsWith('"');
  if (!isTemplate && !isSingle && !isDouble) return `${indent}${expr}`;
  const quote = literal[0];
  const body = literal.slice(1, -1);
  const avail = Math.max(40, maxLen - indent.length - 6);
  if (body.length <= avail) return `${indent}${expr}`;

  // Choose a safe split point outside ${...} interpolations
  const candidateOffsets: number[] = [];
  let braceDepth = 0;
  for (let i = 0; i < body.length; i += 1) {
    if (isTemplate && body[i] === '$' && body[i + 1] === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (braceDepth > 0) {
      if (body[i] === '}') braceDepth -= 1;
      continue;
    }
    if (body[i] === '\\') {
      i += 1;
      continue;
    }
    if (body[i] === ' ' && i >= 20 && i <= avail) {
      candidateOffsets.push(i + 1);
    }
  }
  const splitAt = candidateOffsets.length > 0 ? candidateOffsets[candidateOffsets.length - 1] : -1;
  if (splitAt === -1) return `${indent}${expr}`;

  const left = body.slice(0, splitAt);
  const right = body.slice(splitAt);
  const nextIndent = isContinuation ? indent : `${indent}  `;
  return `${indent}${quote}${left}${quote} +\n${splitLongStringOrTemplate(`${quote}${right}${quote}${trailing}`, nextIndent, maxLen, true)}`;
}

function wrapLongSegment(
  segment: string,
  indent: string,
  maxLen: number,
  depth = 0
): string {
  if (`${indent}${segment}`.length <= maxLen || depth > 3) {
    if (`${indent}${segment}`.length > maxLen) {
      return splitLongStringOrTemplate(segment, indent, maxLen);
    }
    return `${indent}${segment}`;
  }

  let openIdx = -1;
  let openCh: '(' | '{' | '[' = '(';
  let closeCh: ')' | '}' | ']' = ')';
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (inSingle || inDouble || inTemplate) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === '(' || ch === '{' || ch === '[') {
      const candidateClose = ch === '(' ? ')' : ch === '{' ? '}' : ']';
      const matchClose = findMatchingDelimiter(segment, i, ch, candidateClose);
      if (matchClose > i + 1) {
        const innerParts = splitTopLevelByComma(segment.slice(i + 1, matchClose));
        if (innerParts.length >= 2 || `${indent}${segment.slice(i + 1, matchClose)}`.length > maxLen - 10) {
          openIdx = i;
          openCh = ch;
          closeCh = candidateClose;
          break;
        }
      }
    }
  }

  if (openIdx === -1) {
    return splitLongStringOrTemplate(segment, indent, maxLen);
  }

  const closeIdx = findMatchingDelimiter(segment, openIdx, openCh, closeCh);
  if (closeIdx === -1) return `${indent}${segment}`;
  const prefix = segment.slice(0, openIdx + 1);
  const inner = segment.slice(openIdx + 1, closeIdx);
  const suffix = segment.slice(closeIdx);
  const parts = splitTopLevelByComma(inner);
  if (parts.length === 0) return `${indent}${segment}`;

  const childIndent = `${indent}  `;
  const wrappedChildren = parts.map((part, idx) => {
    const comma = idx < parts.length - 1 ? ',' : '';
    const wrapped = wrapLongSegment(`${part}${comma}`, childIndent, maxLen, depth + 1);
    return wrapped;
  });
  const tail = suffix.length > 1 ? wrapLongSegment(suffix, indent, maxLen, depth + 1) : `${indent}${suffix}`;
  return [`${indent}${prefix}`, ...wrappedChildren, tail].join('\n');
}

function buildLineLengthWrapCandidates(originalLine: string, maxLen = 160): string[] {
  if (originalLine.length <= maxLen) return [];
  const indent = originalLine.match(/^([\t ]*)/)?.[1] || '';
  const body = originalLine.slice(indent.length);
  const wrapped = wrapLongSegment(body, indent, maxLen, 0);
  if (wrapped === originalLine) return [];
  const maxResultLen = Math.max(...wrapped.split('\n').map((l) => l.length));
  if (maxResultLen >= originalLine.length) return [];
  return [wrapped];
}

function inferEffectiveRuleId(
  ruleId: string,
  originalLine: string,
  title = '',
  description = ''
): string {
  const meta = `${ruleId} ${title} ${description}`;
  if (ruleId === 'LINT-no-var' || (ruleId.startsWith('MD-') && /\bvar\b/i.test(meta) && /\bvar\s+[A-Za-z_$]/.test(originalLine))) {
    return 'MD-NO-VAR';
  }
  if (ruleId.startsWith('MD-') && /(?:relative\s+parent\s+import|path\s+alias|"..\/")/i.test(meta) && /\.\.\//.test(originalLine)) {
    return 'MD-RELATIVE-IMPORT';
  }
  if (ruleId.startsWith('MD-') && /line\s+length\s+exceeds|line>\d+/i.test(meta)) {
    return 'MD-LINE-LENGTH';
  }
  if (!ruleId.startsWith('AI-') && !ruleId.startsWith('MD-')) {
    return ruleId;
  }
  if (/(rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]0['"]|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true)/i.test(originalLine)) {
    return 'SEC-TLS-DISABLED';
  }
  if (/(origin\s*:\s*['"]\*['"]|ignoreExpiration\s*:\s*true|ALLOW_ALL_ORIGINS\s*=\s*True)/.test(originalLine)) {
    return 'SEC-CORS-WILDCARD';
  }
  if (/(\beval\s*\(|shell\s*:\s*true|shell\s*=\s*True|yaml\.load\s*\([^)]*\)(?!.*SafeLoader))/.test(originalLine)) {
    return 'SEC-RCE-EVAL';
  }
  if (/\b(?:console\.(?:log|info|warn|debug|error)|logHelper\.[A-Za-z0-9_]+|logger\.[A-Za-z0-9_]+)\s*\([^)]*(?:token|jwt|authToken|accessToken|refreshToken|password|secret|apiKey|privateKey|authorization)/i.test(originalLine)) {
    return 'SEC-SENSITIVE-LOG';
  }
  if (/(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9\-_]{16,}|sk_live_[A-Za-z0-9]{16,}|(?:api_?key|secret_?key|jwt_?secret|db_?password|auth_?token)\s*[:=]\s*['"`][A-Za-z0-9_\-/+=]{12,}['"`])/i.test(originalLine)) {
    return 'SEC-SECRET-KEY';
  }
  if (/\bJSON\.parse\s*\(/.test(originalLine)) {
    return 'BUG-UNSAFE-JSON-PARSE';
  }
  if (/\bif\s*\(\s*!([A-Za-z_$][A-Za-z0-9_$]*)\s*&&\s*!\1\s*(?:\[\s*\d+\s*\]|\.(?:length|size)\b)/.test(originalLine)) {
    return 'BUG-LOGICAL-AND-OR-CRASH';
  }
  if (/(process\.exit\s*\(|sys\.exit\s*\()/.test(originalLine)) {
    return 'PROD-PROCESS-EXIT';
  }
  if (/catch\s*(\([^)]*\))?\s*\{\s*(\/\/.*)?\}|except(\s+Exception)?(\s+as\s+\w+)?:\s*pass\b/.test(originalLine)) {
    return 'REL-ERROR-SWALLOWED';
  }
  if (/(@ts-ignore|@ts-nocheck|:\s*any\b|\bas\s+any\b)/.test(originalLine)) {
    return 'QUAL-TS-ANY-BYPASS';
  }
  if (/(SELECT\s+\*\s+FROM\s+(?!.*LIMIT)|\.(?:findAll|findMany)\s*\(\s*\))/i.test(originalLine)) {
    return 'DB-UNBOUNDED-QUERY';
  }
  return ruleId;
}

function buildRuleCandidateList(
  rawRuleId: string,
  originalLine: string,
  filePath: string,
  options?: { title?: string; description?: string; projectRoot?: string }
): string[] {
  const ruleId = inferEffectiveRuleId(
    rawRuleId,
    originalLine,
    options?.title,
    options?.description
  );
  const candidates: string[] = [];
  const pushUnique = (val: string | null | undefined) => {
    if (typeof val === 'string' && val !== originalLine && !candidates.includes(val)) {
      candidates.push(val);
    }
  };

  const ext = path.extname(filePath).toLowerCase();
  const isFrontendClient = /\.(?:tsx|jsx)$/i.test(ext) || /(?:^|\/)client\//i.test(filePath);
  const isPython = ext === '.py';
  const indent = originalLine.match(/^(\s*)/)?.[1] || '';
  const trimmed = originalLine.trim();

  switch (ruleId) {
    case 'SEC-SECRET-KEY': {
      const assignMatch = originalLine.match(
        /^(\s*(?:(?:export|const|let|var|private|public|readonly)\s+)*[A-Za-z0-9_.]+\s*[:=]\s*)(['"`][^'"`]+['"`])(.*)$/
      );
      if (assignMatch) {
        const keyName =
          assignMatch[1]
            .replace(/^\s*(?:export|const|let|var|private|public|readonly)\s+/g, '')
            .replace(/[:=\s]+$/, '')
            .replace(/[^A-Za-z0-9_]/g, '_')
            .toUpperCase() || 'APP_SECRET';
        if (isPython) {
          pushUnique(`${assignMatch[1]}os.environ.get('${keyName}', '')${assignMatch[3]}`);
        } else if (isFrontendClient) {
          pushUnique(`${assignMatch[1]}import.meta.env.VITE_${keyName} || ''${assignMatch[3]}`);
          pushUnique(`${assignMatch[1]}process.env.${keyName} || ''${assignMatch[3]}`);
        } else {
          pushUnique(`${assignMatch[1]}process.env.${keyName} || ''${assignMatch[3]}`);
        }
      }
      break;
    }

    case 'SEC-SQL-INJECTION': {
      const templateSql = originalLine.match(/`([^`]*\$\{([^}]+)\}[^`]*)`/);
      if (templateSql) {
        let paramIdx = 0;
        const sqlParams: string[] = [];
        const parameterized = templateSql[1].replace(/\$\{([^}]+)\}/g, (_m, expr) => {
          paramIdx += 1;
          sqlParams.push(String(expr).trim());
          return `$${paramIdx}`;
        });
        pushUnique(
          originalLine.replace(
            templateSql[0],
            `'${parameterized}', [${sqlParams.join(', ')}]`
          )
        );
      }
      const concatSql = originalLine.match(
        /(['"])([^'"]*(?:SELECT|INSERT|UPDATE|DELETE)[^'"]*)\1\s*\+\s*([A-Za-z_$][A-Za-z0-9_$.]*)/i
      );
      if (concatSql) {
        pushUnique(
          originalLine.replace(
            concatSql[0],
            `${concatSql[1]}${concatSql[2]}$1${concatSql[1]}, [${concatSql[3]}]`
          )
        );
      }
      break;
    }

    case 'SEC-RCE-EVAL': {
      if (/\beval\s*\(/.test(originalLine)) {
        const evalMatch = /\beval\s*\(/.exec(originalLine);
        if (evalMatch) {
          const openIdx = evalMatch.index + evalMatch[0].length - 1;
          const closeIdx = findMatchingParenEnd(originalLine, openIdx);
          if (closeIdx !== -1) {
            const innerExpr = originalLine.slice(openIdx + 1, closeIdx).trim();
            if (innerExpr) {
              pushUnique(
                `${originalLine.slice(0, evalMatch.index)}JSON.parse(${innerExpr})${originalLine.slice(closeIdx + 1)}`
              );
            }
          }
        }
      }
      if (/shell\s*:\s*true\b/i.test(originalLine)) {
        pushUnique(originalLine.replace(/shell\s*:\s*true\b/gi, 'shell: false'));
      }
      if (/shell\s*=\s*True\b/.test(originalLine)) {
        pushUnique(originalLine.replace(/shell\s*=\s*True\b/g, 'shell=False'));
      }
      if (/yaml\.load\s*\(/.test(originalLine)) {
        pushUnique(originalLine.replace(/yaml\.load\s*\(/g, 'yaml.safe_load('));
      }
      break;
    }

    case 'SEC-CORS-WILDCARD': {
      if (/origin\s*:\s*['"]\*['"]/.test(originalLine)) {
        pushUnique(
          originalLine.replace(
            /origin\s*:\s*['"]\*['"]/g,
            "origin: process.env.ALLOWED_ORIGIN ? process.env.ALLOWED_ORIGIN.split(',') : false"
          )
        );
        pushUnique(
          originalLine.replace(/origin\s*:\s*['"]\*['"]/g, "origin: process.env.ALLOWED_ORIGIN || ''")
        );
      }
      if (/ignoreExpiration\s*:\s*true/.test(originalLine)) {
        pushUnique(originalLine.replace(/ignoreExpiration\s*:\s*true/g, 'ignoreExpiration: false'));
      }
      if (/ALLOW_ALL_ORIGINS\s*=\s*True/.test(originalLine)) {
        pushUnique(originalLine.replace(/ALLOW_ALL_ORIGINS\s*=\s*True/g, 'ALLOW_ALL_ORIGINS = False'));
      }
      break;
    }

    case 'SEC-XSS-HTML': {
      if (/\.innerHTML\s*=/.test(originalLine)) {
        pushUnique(originalLine.replace(/\.innerHTML\s*=/g, '.textContent ='));
      }
      const jsxMatch = originalLine.match(
        /<([A-Za-z][A-Za-z0-9]*)\s+dangerouslySetInnerHTML=\{\{\s*__html\s*:\s*([^}]+)\}\}\s*\/>/
      );
      if (jsxMatch) {
        pushUnique(
          originalLine.replace(
            jsxMatch[0],
            `<${jsxMatch[1]}>{String(${jsxMatch[2].trim()} ?? '')}</${jsxMatch[1]}>`
          )
        );
      }
      break;
    }

    case 'SEC-SENSITIVE-LOG': {
      const redactedTemplate = originalLine.replace(
        /\$\{\s*[^}]*(?:token|jwt|authToken|accessToken|refreshToken|password|secret|apiKey|privateKey|authorization)[^}]*\}/gi,
        '[REDACTED]'
      );
      pushUnique(redactedTemplate);
      const redactedArg = originalLine.replace(
        /(,\s*|\+\s*)(?:[A-Za-z_$][A-Za-z0-9_$]*\.)*(?:token|jwt|authToken|accessToken|refreshToken|password|secret|apiKey|privateKey|authorization)\b(?:\s*\?\.headers)?/gi,
        (_m, sep) => `${sep}'[REDACTED]'`
      );
      pushUnique(redactedArg);
      break;
    }

    case 'PROD-PROCESS-EXIT': {
      if (/process\.exit\s*\([^)]*\)/.test(trimmed)) {
        pushUnique(
          originalLine.replace(
            /process\.exit\s*\([^)]*\)\s*;?/g,
            "throw new Error('Graceful abort: avoid process.exit()');"
          )
        );
      } else if (/sys\.exit\s*\([^)]*\)/.test(trimmed)) {
        pushUnique(
          originalLine.replace(
            /sys\.exit\s*\([^)]*\)/g,
            "raise RuntimeError('Graceful abort: avoid sys.exit()')"
          )
        );
      }
      break;
    }

    case 'PROD-LOCALHOST-HARDCODED': {
      if (isFrontendClient) {
        pushUnique(
          originalLine.replace(
            /(['"`])(https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?[^'"`]*)\1/gi,
            (_m, _q, url) => `import.meta.env.VITE_API_BASE_URL || '${url}'`
          )
        );
      }
      pushUnique(
        originalLine.replace(
          /(['"`])(https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?[^'"`]*)\1/gi,
          (_m, _q, url) => `process.env.SERVICE_BASE_URL || '${url}'`
        )
      );
      break;
    }

    case 'PERF-SYNC-IO': {
      pushUnique(
        originalLine
          .replace(/\bfs\.readFileSync\s*\(/g, 'await fs.promises.readFile(')
          .replace(/\bfs\.writeFileSync\s*\(/g, 'await fs.promises.writeFile(')
          .replace(/\bfs\.appendFileSync\s*\(/g, 'await fs.promises.appendFile(')
      );
      break;
    }

    case 'REL-ERROR-SWALLOWED': {
      if (/except(\s+Exception)?(\s+as\s+[A-Za-z0-9_]+)?:\s*pass\b/.test(trimmed)) {
        pushUnique(originalLine.replace(/:\s*pass\b/, `:\n${indent}    raise`));
      } else if (/catch\s*(\([^)]*\))?\s*\{\s*(\/\/.*)?\}/.test(originalLine)) {
        pushUnique(
          originalLine.replace(
            /catch\s*(\([^)]*\))?\s*\{\s*(\/\/.*)?\}/,
            'catch (err) { throw err instanceof Error ? err : new Error(String(err)); }'
          )
        );
      }
      break;
    }

    case 'DB-UNBOUNDED-QUERY': {
      if (/SELECT\s+\*\s+FROM/i.test(trimmed) && !/\bLIMIT\b/i.test(trimmed)) {
        pushUnique(originalLine.replace(/;?\s*$/, ' LIMIT 100;'));
      } else if (/\.findMany\s*\(\s*\)/.test(trimmed)) {
        pushUnique(originalLine.replace(/\.findMany\s*\(\s*\)/g, '.findMany({ take: 100 })'));
      } else if (/\.findAll\s*\(\s*\)/.test(trimmed)) {
        pushUnique(originalLine.replace(/\.findAll\s*\(\s*\)/g, '.findAll({ limit: 100 })'));
      }
      break;
    }

    case 'PROD-DOCKER-LATEST': {
      if (/^FROM\s+node(?::latest)?\s*$/i.test(trimmed)) {
        pushUnique(originalLine.replace(/^(FROM\s+node)(?::latest)?\s*$/i, '$1:20-alpine'));
      } else if (/^FROM\s+([^\s:]+)(?::latest)?\s*$/i.test(trimmed)) {
        pushUnique(originalLine.replace(/^(FROM\s+[^\s:]+)(?::latest)?\s*$/i, '$1:lts'));
      }
      break;
    }

    case 'MD-NO-VAR': {
      if (/\bvar\s+[A-Za-z_$]/.test(originalLine)) {
        pushUnique(originalLine.replace(/\bvar\s+/, 'const '));
        pushUnique(originalLine.replace(/\bvar\s+/, 'let '));
      }
      break;
    }

    case 'MD-RELATIVE-IMPORT': {
      for (const aliasCand of buildRelativeImportAliasCandidates(
        filePath,
        originalLine,
        options?.projectRoot
      )) {
        pushUnique(aliasCand);
      }
      break;
    }

    case 'MD-LINE-LENGTH': {
      const lenMatch = `${options?.title || ''} ${options?.description || ''}`.match(
        /(\d{2,3})/
      );
      const maxLen = lenMatch ? Math.max(60, Math.min(300, Number(lenMatch[1]))) : 160;
      for (const wrappedCand of buildLineLengthWrapCandidates(originalLine, maxLen)) {
        pushUnique(wrappedCand);
      }
      break;
    }

    case 'LINT-no-unused-vars': {
      if (/\bcatch\s*\(\s*[A-Za-z_$][A-Za-z0-9_$]*\s*(?::\s*[^)]+)?\)\s*\{/.test(originalLine)) {
        pushUnique(
          originalLine.replace(
            /\bcatch\s*\(\s*[A-Za-z_$][A-Za-z0-9_$]*\s*(?::\s*[^)]+)?\)\s*\{/,
            'catch {'
          )
        );
      }
      break;
    }

    case 'LINT-no-useless-escape': {
      const escMatch = (options?.description || '').match(
        /Unnecessary escape character:\s*\\(.)/
      );
      if (escMatch && escMatch[1]) {
        const ch = escMatch[1];
        const escapedChar = ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        pushUnique(originalLine.replace(new RegExp(`\\\\${escapedChar}`), ch));
      }
      break;
    }

    default:
      break;
  }

  return candidates;
}

export function generateCodeSuggestionsForFindings(params: {
  findings: FindingRecord[];
  diffFiles: DiffFile[];
  aiSuggestedCodeByFindingKey?: Map<string, string>;
  aiOriginalCodeByFindingKey?: Map<string, string>;
  projectRoot?: string;
}): GeneratedSuggestionInput[] {
  const results: GeneratedSuggestionInput[] = [];
  const seen = new Set<string>();
  const tsVerifier = createTsCandidateVerifier(params.projectRoot);

  const acceptCandidate = (
    targetFilePath: string,
    lineNumber: number | null,
    origCode: string,
    cand: string
  ): boolean => {
    if (cand.trim() === origCode.trim()) return false;
    if (tsVerifier) {
      return tsVerifier.verifyAndCommitCandidate({
        filePath: targetFilePath,
        lineNumber,
        originalCode: origCode,
        candidateCode: cand,
      });
    }
    try {
      validateGeneratedFileSyntax(targetFilePath, cand);
      return true;
    } catch {
      return false;
    }
  };

  for (const f of params.findings) {
    const isGenericPath = !f.filePath || f.filePath === 'repository' || f.filePath === 'general';
    const targetFilePath =
      isGenericPath && params.diffFiles.length > 0
        ? params.diffFiles[0].filename
        : f.filePath;
    if (!targetFilePath || targetFilePath === 'repository' || targetFilePath === 'general') {
      continue;
    }

    const normTarget = normalizeRepoPath(targetFilePath);
    const normOrigFile = normalizeRepoPath(f.filePath || targetFilePath);

    // Handle deleted guard findings (e.g. PROD-AUTH-REMOVED / REL-ERROR-HANDLER-REMOVED)
    if (f.ruleId === 'PROD-AUTH-REMOVED' || f.ruleId === 'REL-ERROR-HANDLER-REMOVED') {
      const restoration = getDeletedGuardRestoration(
        params.diffFiles,
        targetFilePath,
        f.lineNumber,
        f.codeSnippet
      );
      if (restoration) {
        const restoreKey =
          restoration.anchorLineNumber !== null
            ? `${normTarget}:line:${restoration.anchorLineNumber}`
            : `${normTarget}:del:${f.lineNumber ?? restoration.originalCode.trim()}`;
        if (!seen.has(restoreKey)) {
          if (
            acceptCandidate(
              targetFilePath,
              restoration.anchorLineNumber,
              restoration.originalCode,
              restoration.suggestedCode
            )
          ) {
            seen.add(restoreKey);
            results.push({
              findingId: f.id,
              ruleId: f.ruleId,
              severity: f.severity,
              title: f.title,
              filePath: targetFilePath,
              lineNumber: restoration.anchorLineNumber,
              originalCode: restoration.originalCode,
              suggestedCode: restoration.suggestedCode,
              explanation: f.recommendation || f.description,
            });
            continue;
          }
        }
      }
    }

    const aiOverrideOrig = f.id ? params.aiOriginalCodeByFindingKey?.get(f.id) : undefined;
    let matchedLine = aiOverrideOrig
      ? getExactDiffLine(params.diffFiles, targetFilePath, f.lineNumber, aiOverrideOrig)
      : null;
    const aiOrigMatched = Boolean(matchedLine);
    if (!matchedLine && f.codeSnippet) {
      matchedLine = getExactDiffLine(
        params.diffFiles,
        targetFilePath,
        f.lineNumber,
        f.codeSnippet
      );
    }
    if (!matchedLine && f.lineNumber !== null) {
      matchedLine = getExactDiffLine(params.diffFiles, targetFilePath, f.lineNumber, null);
    }
    if (!matchedLine || !matchedLine.content.trim()) continue;
    const rawSnippet = matchedLine.content;

    const key =
      matchedLine.lineNumber !== null
        ? `${normTarget}:line:${matchedLine.lineNumber}`
        : `${normTarget}:snip:${rawSnippet.trim()}`;
    if (seen.has(key)) continue;

    const snipKey = (f.codeSnippet || rawSnippet).trim();
    const rawAiCode =
      (!aiOverrideOrig || aiOrigMatched || !aiOverrideOrig.includes('\n'))
        ? (f.id && params.aiSuggestedCodeByFindingKey?.get(`id:${f.id}`)) ||
          params.aiSuggestedCodeByFindingKey?.get(`${normOrigFile}:${f.lineNumber ?? 0}:${f.category}`) ||
          params.aiSuggestedCodeByFindingKey?.get(`${normTarget}:${matchedLine.lineNumber ?? 0}:${f.category}`) ||
          params.aiSuggestedCodeByFindingKey?.get(`${normTarget}:${matchedLine.lineNumber ?? 0}`) ||
          params.aiSuggestedCodeByFindingKey?.get(`${normOrigFile}:0:${f.category}`) ||
          params.aiSuggestedCodeByFindingKey?.get(`${normTarget}:snip:${snipKey}`)
        : undefined;

    const safeBuiltIn = getSafeBuiltInReplacement(f.ruleId, rawSnippet);
    const cleanedAiCode =
      rawAiCode?.trim() && !/\b(?:Fix|TODO)\s*\([A-Z0-9_-]+\)/i.test(rawAiCode)
        ? rawAiCode
            .replace(/^```[\w+-]*\r?\n/, '')
            .replace(/\r?\n```$/, '')
            .trimEnd()
        : null;

    let aiCode: string | null = safeBuiltIn;
    let effectiveOriginalCode = rawSnippet;

    if (aiCode === null && cleanedAiCode !== null && cleanedAiCode.trim() !== rawSnippet.trim()) {
      const candidateOk = tsVerifier
        ? tsVerifier.verifyAndCommitCandidate({
            filePath: targetFilePath,
            lineNumber: matchedLine.lineNumber,
            originalCode: rawSnippet,
            candidateCode: cleanedAiCode,
          })
        : true;
      if (candidateOk) {
        aiCode = cleanedAiCode;
      }
    }

    if (aiCode === null && f.ruleId === 'BUG-NULL-DEREF-AFTER-CHECK' && rawSnippet.includes('\n')) {
      const lines = rawSnippet.replace(/\r\n/g, '\n').split('\n');
      if (lines.length >= 2) {
        const headerIndent = lines[0].match(/^([\t ]*)/)?.[1] || '';
        const innerLines = lines.slice(1, -1);
        const hasRealStatements = innerLines.some(
          (l) => l.trim() && !/^(?:\/\/|\/\*|\*)/.test(l.trim())
        );
        const blockCandidates = hasRealStatements
          ? [
              [...lines.slice(0, -1), `${headerIndent}  return;`, lines[lines.length - 1]].join('\n'),
              [lines[0], `${headerIndent}  return;`, lines[lines.length - 1]].join('\n'),
              [...lines.slice(0, -1), `${headerIndent}  return null;`, lines[lines.length - 1]].join('\n'),
            ]
          : [
              [lines[0], `${headerIndent}  return;`, lines[lines.length - 1]].join('\n'),
              [lines[0], `${headerIndent}  return null;`, lines[lines.length - 1]].join('\n'),
            ];
        for (const guardCandidate of blockCandidates) {
          const candidateOk = tsVerifier
            ? tsVerifier.verifyAndCommitCandidate({
                filePath: targetFilePath,
                lineNumber: matchedLine.lineNumber,
                originalCode: rawSnippet,
                candidateCode: guardCandidate,
              })
            : true;
          if (candidateOk) {
            aiCode = guardCandidate;
            break;
          }
        }
      }
    }

    if (aiCode === null && (f.ruleId === 'LINT-no-empty' || f.ruleId === 'LINT-@eslint/no-empty')) {
      const emptyBlockEdit = buildEmptyBlockEdit(
        params.diffFiles,
        targetFilePath,
        matchedLine.lineNumber,
        rawSnippet
      );
      if (emptyBlockEdit) {
        const candidateOk = tsVerifier
          ? tsVerifier.verifyAndCommitCandidate({
              filePath: targetFilePath,
              lineNumber: matchedLine.lineNumber,
              originalCode: emptyBlockEdit.originalCode,
              candidateCode: emptyBlockEdit.suggestedCode,
            })
          : true;
        if (candidateOk) {
          effectiveOriginalCode = emptyBlockEdit.originalCode;
          aiCode = emptyBlockEdit.suggestedCode;
        }
      }
    }

    if (aiCode === null && f.ruleId === 'BUG-UNSAFE-JSON-PARSE') {
      const jsonCandidates = buildJsonParseCandidates(rawSnippet);
      for (const candidate of jsonCandidates) {
        if (acceptCandidate(targetFilePath, matchedLine.lineNumber, rawSnippet, candidate)) {
          aiCode = candidate;
          break;
        }
      }
    }

    if (aiCode === null && isTypeSafetyBypassFinding(f.ruleId, rawSnippet)) {
      const candidates = [
        ...buildTypeSafetyCandidates(rawSnippet, Boolean(tsVerifier)),
        ...(tsVerifier
          ? tsVerifier.synthesizeTypedParamCandidates({
              filePath: targetFilePath,
              lineNumber: matchedLine.lineNumber,
              originalCode: rawSnippet,
            })
          : []),
      ];
      for (const candidate of candidates) {
        if (candidate.trim() === rawSnippet.trim()) continue;
        if (tsVerifier) {
          if (
            tsVerifier.verifyAndCommitCandidate({
              filePath: targetFilePath,
              lineNumber: matchedLine.lineNumber,
              originalCode: rawSnippet,
              candidateCode: candidate,
            })
          ) {
            aiCode = candidate;
            break;
          }
        } else if (
          /Record<|unknown\[\]/.test(candidate) ||
          isAnyIdentifierSafeInDiff(params.diffFiles, targetFilePath, matchedLine.lineNumber, rawSnippet)
        ) {
          try {
            validateGeneratedFileSyntax(targetFilePath, candidate);
            aiCode = candidate;
            break;
          } catch {
            // Try next candidate or skip
          }
        }
      }
    }

    if (aiCode === null) {
      const ruleCandidates = buildRuleCandidateList(f.ruleId, rawSnippet, targetFilePath, {
        title: f.title,
        description: f.description,
        projectRoot: params.projectRoot,
      });
      for (const candidate of ruleCandidates) {
        if (acceptCandidate(targetFilePath, matchedLine.lineNumber, rawSnippet, candidate)) {
          aiCode = candidate;
          break;
        }
      }
    }

    if (aiCode === null || aiCode === undefined) continue;
    if (aiCode.trim() && aiCode.trim() === effectiveOriginalCode.trim()) continue;

    if (aiCode.trim() && effectiveOriginalCode === rawSnippet) {
      const firstOrigLine = rawSnippet.split('\n')[0] || '';
      const originalIndent = firstOrigLine.match(/^[\t ]*/)?.[0] || '';
      const aiLines = aiCode.replace(/\r\n/g, '\n').split('\n');
      const firstReplacementLine = aiLines[0] || '';
      if (originalIndent && firstReplacementLine && !/^[\t ]/.test(firstReplacementLine)) {
        aiCode = aiLines
          .map((line) => (line.trim() && !/^[\t ]/.test(line) ? `${originalIndent}${line}` : line))
          .join('\n');
      }
    }

    seen.add(key);

    results.push({
      findingId: f.id,
      ruleId: f.ruleId,
      severity: f.severity,
      title: f.title,
      filePath: targetFilePath,
      lineNumber: matchedLine.lineNumber,
      originalCode: effectiveOriginalCode,
      suggestedCode: aiCode,
      explanation: f.recommendation || f.description,
    });
  }

  return results;
}

function locateSuggestionLineIndex(
  lines: string[],
  sug: Pick<CodeSuggestionRecord, 'lineNumber' | 'originalCode'>
): number {
  const targetLines = sug.originalCode
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim());
  if (targetLines.length === 0 || targetLines.every((line) => !line)) return -1;

  const matchesAt = (start: number) =>
    start >= 0 &&
    start + targetLines.length <= lines.length &&
    targetLines.every((target, offset) => lines[start + offset].trim() === target);
  if (
    sug.lineNumber !== null &&
    sug.lineNumber >= 1 &&
    matchesAt(sug.lineNumber - 1)
  ) {
    return sug.lineNumber - 1;
  }

  const matches = lines.flatMap((_line, index) => (matchesAt(index) ? [index] : []));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1 && sug.lineNumber !== null && sug.lineNumber >= 1) {
    const anchorIdx = sug.lineNumber - 1;
    const ranked = matches
      .map((idx) => ({ idx, dist: Math.abs(idx - anchorIdx) }))
      .filter((item) => item.dist <= 15)
      .sort((a, b) => a.dist - b.dist);
    if (ranked.length === 1 || (ranked.length > 1 && ranked[0].dist < ranked[1].dist)) {
      return ranked[0].idx;
    }
  }
  return -1;
}

export function applySuggestionsToFileContent(
  fileContent: string,
  suggestions: CodeSuggestionRecord[]
): { updatedContent: string; appliedCount: number } {
  const normalizedContent = fileContent.replace(/\r\n/g, '\n');
  const lines = normalizedContent.split('\n');
  let appliedCount = 0;

  // Apply bottom-up by lineNumber so earlier edits don't shift later line numbers
  const sorted = [...suggestions].sort(
    (a, b) => (b.lineNumber ?? 0) - (a.lineNumber ?? 0)
  );

  for (const sug of sorted) {
    const matchedIdx = locateSuggestionLineIndex(lines, sug);
    if (matchedIdx !== -1) {
      const normalizedOrig = sug.originalCode.replace(/\r\n/g, '\n');
      const normalizedSugg = sug.suggestedCode.replace(/\r\n/g, '\n');
      const originalLineCount = normalizedOrig.split('\n').length;
      const replacementLines = normalizedSugg === '' ? [] : normalizedSugg.split('\n');
      lines.splice(matchedIdx, originalLineCount, ...replacementLines);
      appliedCount += 1;
    }
  }

  return { updatedContent: lines.join('\n'), appliedCount };
}

export function validateGeneratedFileSyntax(filePath: string, content: string): void {
  const extension = path.extname(filePath).toLowerCase();
  if (!['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'].includes(extension)) return;

  const result = ts.transpileModule(content, {
    fileName: filePath,
    reportDiagnostics: true,
    compilerOptions: {
      allowJs: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const syntaxErrors = (result.diagnostics || [])
    .filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)
    .map((diagnostic) => {
      const position = diagnostic.file && diagnostic.start !== undefined
        ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
        : null;
      const location = position ? `:${position.line + 1}:${position.character + 1}` : '';
      return `${filePath}${location}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
    });
  if (syntaxErrors.length > 0) {
    throw new Error(`Updated code has syntax errors:\n${syntaxErrors.join('\n')}`);
  }
}

export function validateTypeScriptProjectChanges(
  projectRoot: string,
  changedFiles: Array<{ filePath: string; updatedContent: string }>
): void {
  const overrides = new Map(
    changedFiles
      .filter((file) => ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'].includes(path.extname(file.filePath).toLowerCase()))
      .map((file) => [path.resolve(projectRoot, file.filePath), file.updatedContent])
  );
  if (overrides.size === 0) return;

  const candidateConfigPath = path.join(projectRoot, 'tsconfig.json');
  const configPath = ts.sys.fileExists(candidateConfigPath) ? candidateConfigPath : null;
  const config = configPath ? ts.readConfigFile(configPath, ts.sys.readFile) : null;
  const parsedConfig = configPath && config && !config.error
    ? ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath))
    : null;
  const rootNames = new Set(parsedConfig?.fileNames || []);
  for (const filePath of overrides.keys()) rootNames.add(filePath);
  const compilerOptions: ts.CompilerOptions = {
    ...(parsedConfig?.options || {
      allowJs: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    }),
    noEmit: true,
  };

  const collectErrors = (fileOverrides: Map<string, string>): ts.Diagnostic[] => {
    const host = ts.createCompilerHost(compilerOptions);
    const originalGetSourceFile = host.getSourceFile.bind(host);
    const originalReadFile = host.readFile.bind(host);
    host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
      const replacement = fileOverrides.get(path.resolve(fileName));
      return replacement === undefined
        ? originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile)
        : ts.createSourceFile(fileName, replacement, languageVersion, true);
    };
    host.readFile = (fileName) => fileOverrides.get(path.resolve(fileName)) ?? originalReadFile(fileName);
    const program = ts.createProgram([...rootNames], compilerOptions, host);
    return ts.getPreEmitDiagnostics(program).filter(
      (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error
    );
  };

  const diagnosticKey = (diagnostic: ts.Diagnostic) => [
    diagnostic.file ? path.resolve(diagnostic.file.fileName) : '',
    diagnostic.code,
    ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
  ].join(':');
  const baselineCounts = new Map<string, number>();
  for (const diagnostic of collectErrors(new Map())) {
    const key = diagnosticKey(diagnostic);
    baselineCounts.set(key, (baselineCounts.get(key) || 0) + 1);
  }

  const introducedErrors: ts.Diagnostic[] = [];
  for (const diagnostic of collectErrors(overrides)) {
    const key = diagnosticKey(diagnostic);
    const baselineCount = baselineCounts.get(key) || 0;
    if (baselineCount > 0) baselineCounts.set(key, baselineCount - 1);
    else introducedErrors.push(diagnostic);
  }
  if (introducedErrors.length === 0) return;

  const messages = introducedErrors.map((diagnostic) => {
    const location = diagnostic.file && diagnostic.start !== undefined
      ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
      : null;
    const file = diagnostic.file ? path.relative(projectRoot, diagnostic.file.fileName) : 'tsconfig';
    const line = location ? `:${location.line + 1}:${location.character + 1}` : '';
    return `${file}${line}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
  });
  throw new Error(`Updated code introduces TypeScript compilation errors:\n${messages.join('\n')}`);
}

export async function loadFilePreviewWithSuggestions(params: {
  repo: RepositoryRecord;
  review: CodeReviewDetailDto;
  filePath: string;
  suggestions: CodeSuggestionRecord[];
  branch?: string;
}): Promise<{
  filePath: string;
  branch: string;
  originalContent: string;
  updatedContent: string;
  appliedCount: number;
  fromDiffFallback: boolean;
  suggestionLineMap: Record<string, number>;
}> {
  const targetBranch =
    params.branch?.trim() ||
    params.review.targetBranch ||
    params.review.branch ||
    params.repo.selectedBranch ||
    params.repo.defaultBranch ||
    'main';

  let originalContent = '';
  let fromDiffFallback = true;
  try {
    const fetched = await fetchRepoFileContent({
      repo: params.repo,
      branch: targetBranch,
      filePath: params.filePath,
      diffFiles: params.review.diffFiles,
    });
    originalContent = fetched.content;
    fromDiffFallback = fetched.fromDiffFallback;
  } catch {
    const df = params.review.diffFiles.find((f) => f.filename === params.filePath);
    originalContent = df ? reconstructContentFromDiff(df) : '';
  }

  const normalizedOriginal = originalContent.replace(/\r\n/g, '\n');
  const lines = normalizedOriginal.split('\n');
  const fileSuggestions = params.suggestions.filter((s) => s.filePath === params.filePath);
  const suggestionLineMap: Record<string, number> = {};
  for (const s of fileSuggestions) {
    const idx = locateSuggestionLineIndex(lines, s);
    if (idx !== -1) {
      suggestionLineMap[s.id] = idx + 1;
    }
  }

  const activeSuggestions = fileSuggestions.filter((s) => s.status !== 'rejected');
  const applied = applySuggestionsToFileContent(normalizedOriginal, activeSuggestions);

  return {
    filePath: params.filePath,
    branch: targetBranch,
    originalContent: normalizedOriginal,
    updatedContent: applied.updatedContent,
    appliedCount: applied.appliedCount,
    fromDiffFallback,
    suggestionLineMap,
  };
}

function reconstructContentFromDiff(diffFile: DiffFile): string {
  const lines: string[] = [];
  for (const hunk of diffFile.hunks) {
    for (const l of hunk.lines) {
      if (l.type === 'add' || l.type === 'context') {
        lines.push(l.content);
      }
    }
  }
  return lines.join('\n');
}

function assertSafeRelativePath(baseDir: string, relPath: string): string {
  const resolved = path.resolve(baseDir, relPath.replace(/^\/+/, ''));
  const normalizedBase = path.resolve(baseDir);
  if (
    resolved !== normalizedBase &&
    !resolved.startsWith(normalizedBase + path.sep)
  ) {
    throw new Error(`Unsafe file path blocked: ${relPath}`);
  }
  return resolved;
}

async function fetchRepoFileContent(params: {
  repo: RepositoryRecord;
  branch: string;
  filePath: string;
  diffFiles: DiffFile[];
  tokenOverride?: string;
}): Promise<{ content: string; remoteFileSha?: string; fromDiffFallback: boolean }> {
  if (params.repo.provider === 'local') {
    const absPath = assertSafeRelativePath(params.repo.url, params.filePath);
    try {
      const content = await fs.readFile(absPath, 'utf8');
      return { content, fromDiffFallback: false };
    } catch {
      const df = params.diffFiles.find((f) => f.filename === params.filePath);
      if (df) {
        return { content: reconstructContentFromDiff(df), fromDiffFallback: true };
      }
      throw new Error(`File not found in local workspace: ${params.filePath}`);
    }
  }

  const parsed = parseGitRepositoryUrl(params.repo.url, params.repo.provider);
  const token =
    params.tokenOverride?.trim() || decryptSecret(params.repo.encryptedToken);

  if (params.repo.provider === 'github') {
    const url = `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/contents/${encodeURIComponent(
      params.filePath
    ).replace(/%2F/g, '/')}?ref=${encodeURIComponent(params.branch)}`;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'CodeGuard-AI',
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(url, { headers });
    if (res.ok) {
      const data = (await res.json()) as {
        content?: string;
        encoding?: string;
        sha?: string;
      };
      if (data.content && data.encoding === 'base64') {
        return {
          content: Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8'),
          remoteFileSha: data.sha,
          fromDiffFallback: false,
        };
      }
    }
  } else if (params.repo.provider === 'gitlab') {
    const projectId = encodeURIComponent(parsed.fullPath);
    const encodedFile = encodeURIComponent(params.filePath);
    const url = `${parsed.apiBaseUrl}/api/v4/projects/${projectId}/repository/files/${encodedFile}?ref=${encodeURIComponent(
      params.branch
    )}`;
    const headers: Record<string, string> = { 'User-Agent': 'CodeGuard-AI' };
    if (token) headers['PRIVATE-TOKEN'] = token;

    const res = await fetch(url, { headers });
    if (res.ok) {
      const data = (await res.json()) as { content?: string; encoding?: string };
      if (data.content && data.encoding === 'base64') {
        return {
          content: Buffer.from(data.content, 'base64').toString('utf8'),
          fromDiffFallback: false,
        };
      }
    }
  }

  const df = params.diffFiles.find((f) => f.filename === params.filePath);
  if (df) {
    return { content: reconstructContentFromDiff(df), fromDiffFallback: true };
  }
  throw new Error(`Could not load "${params.filePath}" from ${params.repo.provider}.`);
}

function buildUnifiedPatchForFile(
  filePath: string,
  suggestions: CodeSuggestionRecord[]
): string {
  const header = `--- a/${filePath}\n+++ b/${filePath}`;
  const chunks = suggestions.map((s) => {
    const line = s.lineNumber ?? 1;
    const oldLines = s.originalCode.split('\n');
    const newLines = s.suggestedCode.split('\n');
    return [
      `@@ -${line},${oldLines.length} +${line},${newLines.length} @@ ${s.title}`,
      ...oldLines.map((l) => `-${l}`),
      ...newLines.map((l) => `+${l}`),
    ].join('\n');
  });
  return `${header}\n${chunks.join('\n')}`;
}

function buildUnifiedPatchFromStrings(
  filePath: string,
  originalContent: string,
  updatedContent: string,
  title = 'User edited code in Web VS Code'
): string {
  const oldLines = originalContent.replace(/\r\n/g, '\n').split('\n');
  const newLines = updatedContent.replace(/\r\n/g, '\n').split('\n');
  let start = 0;
  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  ) {
    start += 1;
  }
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (
    oldEnd >= start &&
    newEnd >= start &&
    oldLines[oldEnd] === newLines[newEnd]
  ) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  const removed = oldLines.slice(start, oldEnd + 1);
  const added = newLines.slice(start, newEnd + 1);
  if (removed.length === 0 && added.length === 0) {
    return '';
  }
  return [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${start + 1},${removed.length} +${start + 1},${added.length} @@ ${title}`,
    ...removed.map((l) => `-${l}`),
    ...added.map((l) => `+${l}`),
  ].join('\n');
}

export async function buildUpdatedCodeBundle(params: {
  repo: RepositoryRecord;
  review: CodeReviewDetailDto;
  suggestions: CodeSuggestionRecord[];
  customFileContents?: Record<string, string>;
  branch?: string;
}): Promise<{
  files: Array<{
    filePath: string;
    originalContent: string;
    updatedContent: string;
    appliedCount: number;
  }>;
  combinedPatch: string;
  zipBase64: string;
  zipFileName: string;
}> {
  const targetBranch =
    params.branch?.trim() ||
    (params.review.reviewType === 'branch_diff'
      ? params.review.targetBranch || params.review.branch
      : params.review.branch) ||
    params.repo.defaultBranch;

  const customMap = params.customFileContents || {};
  const byFile = new Map<string, CodeSuggestionRecord[]>();
  for (const s of params.suggestions) {
    const list = byFile.get(s.filePath) || [];
    list.push(s);
    byFile.set(s.filePath, list);
  }
  for (const customPath of Object.keys(customMap)) {
    if (!byFile.has(customPath)) {
      byFile.set(customPath, []);
    }
  }

  const files: Array<{
    filePath: string;
    originalContent: string;
    updatedContent: string;
    appliedCount: number;
  }> = [];
  const patchParts: string[] = [];

  for (const [filePath, fileSuggestions] of byFile.entries()) {
    const loaded = await fetchRepoFileContent({
      repo: params.repo,
      branch: targetBranch,
      filePath,
      diffFiles: params.review.diffFiles,
    });
    if (Object.prototype.hasOwnProperty.call(customMap, filePath)) {
      const updatedContent = customMap[filePath];
      validateGeneratedFileSyntax(filePath, updatedContent);
      files.push({
        filePath,
        originalContent: loaded.content,
        updatedContent,
        appliedCount: Math.max(1, fileSuggestions.length),
      });
      const patch = buildUnifiedPatchFromStrings(filePath, loaded.content, updatedContent);
      if (patch) patchParts.push(patch);
    } else {
      const applied = applySuggestionsToFileContent(loaded.content, fileSuggestions);
      if (applied.appliedCount !== fileSuggestions.length) {
        throw new Error(
          `Could not safely apply every selected suggestion in "${filePath}". The source may have changed; re-run the code review before applying fixes.`
        );
      }
      validateGeneratedFileSyntax(filePath, applied.updatedContent);
      files.push({
        filePath,
        originalContent: loaded.content,
        updatedContent: applied.updatedContent,
        appliedCount: applied.appliedCount,
      });
      const patch = buildUnifiedPatchFromStrings(filePath, loaded.content, applied.updatedContent);
      if (patch) patchParts.push(patch);
    }
  }

  if (params.repo.provider === 'local') {
    validateTypeScriptProjectChanges(params.repo.url, files);
  }

  const zipEntries = [
    ...files.map((f) => ({ filePath: f.filePath, content: f.updatedContent })),
    { filePath: 'CODEGUARD_FIXES.patch', content: patchParts.join('\n\n') + '\n' },
  ];
  const zipBuf = buildZipBuffer(zipEntries);

  return {
    files,
    combinedPatch: patchParts.join('\n\n') + '\n',
    zipBase64: zipBuf.toString('base64'),
    zipFileName: `${params.repo.name.replace(/[^a-zA-Z0-9._-]+/g, '-')}-approved-fixes.zip`,
  };
}

export async function commitApprovedSuggestions(params: {
  repo: RepositoryRecord;
  review: CodeReviewDetailDto;
  suggestions: CodeSuggestionRecord[];
  customFileContents?: Record<string, string>;
  branch?: string;
  commitMessage?: string;
  overrideToken?: string;
}): Promise<{
  commitSha: string;
  branch: string;
  filesUpdated: string[];
  commitUrl: string | null;
}> {
  const customMap = params.customFileContents || {};
  const customPaths = Object.keys(customMap);
  if (params.suggestions.length === 0 && customPaths.length === 0) {
    throw new Error('Approve at least one suggested code update or edit a file before creating a commit.');
  }

  const targetBranch =
    params.branch?.trim() ||
    (params.review.reviewType === 'branch_diff'
      ? params.review.targetBranch || params.review.branch
      : params.review.branch) ||
    params.repo.defaultBranch ||
    'main';

  const commitMessage =
    params.commitMessage?.trim() ||
    `fix: apply ${Math.max(params.suggestions.length, customPaths.length)} approved CodeGuard VS Code update(s)`;

  const byFile = new Map<string, CodeSuggestionRecord[]>();
  for (const s of params.suggestions) {
    const list = byFile.get(s.filePath) || [];
    list.push(s);
    byFile.set(s.filePath, list);
  }
  for (const customPath of customPaths) {
    if (!byFile.has(customPath)) {
      byFile.set(customPath, []);
    }
  }

  const preparedFiles: Array<{ filePath: string; updatedContent: string }> = [];
  for (const [filePath, fileSuggestions] of byFile.entries()) {
    if (Object.prototype.hasOwnProperty.call(customMap, filePath)) {
      assertSafeRelativePath(params.repo.url || '.', filePath);
      validateGeneratedFileSyntax(filePath, customMap[filePath]);
      preparedFiles.push({ filePath, updatedContent: customMap[filePath] });
      continue;
    }

    const loaded = await fetchRepoFileContent({
      repo: params.repo,
      branch: targetBranch,
      filePath,
      diffFiles: params.review.diffFiles,
      tokenOverride: params.overrideToken,
    });
    if (loaded.fromDiffFallback && params.repo.provider !== 'local') {
      throw new Error(
        `Unable to fetch full file "${filePath}" from ${params.repo.provider} to create a safe commit. Check your repository token or download the updated code instead.`
      );
    }
    const { updatedContent, appliedCount } = applySuggestionsToFileContent(
      loaded.content,
      fileSuggestions
    );
    if (appliedCount !== fileSuggestions.length) {
      throw new Error(
        `Could not safely apply every selected suggestion in "${filePath}" on branch "${targetBranch}". The source may have changed; re-run the code review or edit the full file in Web VS Code.`
      );
    }
    validateGeneratedFileSyntax(filePath, updatedContent);
    preparedFiles.push({ filePath, updatedContent });
  }

  if (params.repo.provider === 'local') {
    validateTypeScriptProjectChanges(params.repo.url, preparedFiles);
  }

  // 1. Local repository or uploaded workspace
  if (params.repo.provider === 'local') {
    for (const file of preparedFiles) {
      const absPath = assertSafeRelativePath(params.repo.url, file.filePath);
      await fs.mkdir(path.dirname(absPath), { recursive: true });
      await fs.writeFile(absPath, file.updatedContent, 'utf8');
    }

    if (params.repo.localHasGit) {
      const paths = preparedFiles.map((f) => f.filePath);
      await execFileAsync('git', ['-C', params.repo.url, 'add', '--', ...paths]);
      try {
        await execFileAsync('git', ['-C', params.repo.url, 'commit', '-m', commitMessage]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/user\.name|user\.email/i.test(msg)) {
          await execFileAsync('git', [
            '-C',
            params.repo.url,
            '-c',
            'user.name=CodeGuard AI',
            '-c',
            'user.email=codeguard@local',
            'commit',
            '-m',
            commitMessage,
          ]);
        } else {
          throw err;
        }
      }
      const { stdout } = await execFileAsync('git', [
        '-C',
        params.repo.url,
        'rev-parse',
        'HEAD',
      ]);
      return {
        commitSha: stdout.trim(),
        branch: targetBranch,
        filesUpdated: preparedFiles.map((f) => f.filePath),
        commitUrl: null,
      };
    }

    const snapshotSha = `local-fix-${crypto.randomBytes(4).toString('hex')}`;
    return {
      commitSha: snapshotSha,
      branch: targetBranch,
      filesUpdated: preparedFiles.map((f) => f.filePath),
      commitUrl: null,
    };
  }

  const token =
    params.overrideToken?.trim() || decryptSecret(params.repo.encryptedToken);
  if (!token) {
    throw new Error(
      `Creating a commit on ${params.repo.provider} requires a write-enabled Personal Access Token. Enter a token in the commit bar or use Download Updated Code.`
    );
  }

  const parsed = parseGitRepositoryUrl(params.repo.url, params.repo.provider);

  // 2. GitHub single-commit via Git Data API (one commit across all approved files)
  if (params.repo.provider === 'github') {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'CodeGuard-AI',
    };

    const refRes = await fetch(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/git/ref/heads/${encodeURIComponent(
        targetBranch
      )}`,
      { headers }
    );
    if (!refRes.ok) {
      const errText = await refRes.text();
      throw new Error(
        `GitHub branch lookup failed (${refRes.status}). Ensure your token has write ("Contents: Read & Write") permission: ${errText.slice(0, 200)}`
      );
    }
    const refData = (await refRes.json()) as { object: { sha: string } };
    const headCommitSha = refData.object.sha;

    const commitRes = await fetch(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/git/commits/${headCommitSha}`,
      { headers }
    );
    if (!commitRes.ok) {
      throw new Error(`Failed to fetch GitHub base commit (${commitRes.status}).`);
    }
    const baseCommit = (await commitRes.json()) as { tree: { sha: string } };

    const treeEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
    for (const file of preparedFiles) {
      const blobRes = await fetch(
        `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/git/blobs`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ content: file.updatedContent, encoding: 'utf-8' }),
        }
      );
      if (!blobRes.ok) {
        const errText = await blobRes.text();
        throw new Error(
          `GitHub refused creating commit blob (${blobRes.status}). Stored read-only tokens cannot push — provide a write-scoped PAT or download the updated code instead. (${errText.slice(0, 140)})`
        );
      }
      const blob = (await blobRes.json()) as { sha: string };
      treeEntries.push({
        path: file.filePath,
        mode: '100644',
        type: 'blob',
        sha: blob.sha,
      });
    }

    const treeRes = await fetch(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/git/trees`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          base_tree: baseCommit.tree.sha,
          tree: treeEntries,
        }),
      }
    );
    if (!treeRes.ok) {
      throw new Error(`Failed to create GitHub Git tree (${treeRes.status}).`);
    }
    const newTree = (await treeRes.json()) as { sha: string };

    const newCommitRes = await fetch(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/git/commits`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: commitMessage,
          tree: newTree.sha,
          parents: [headCommitSha],
        }),
      }
    );
    if (!newCommitRes.ok) {
      throw new Error(`Failed to create GitHub commit (${newCommitRes.status}).`);
    }
    const createdCommit = (await newCommitRes.json()) as { sha: string };

    const updateRefRes = await fetch(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/git/refs/heads/${encodeURIComponent(
        targetBranch
      )}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ sha: createdCommit.sha }),
      }
    );
    if (!updateRefRes.ok) {
      throw new Error(`Failed to update GitHub branch ref (${updateRefRes.status}).`);
    }

    return {
      commitSha: createdCommit.sha,
      branch: targetBranch,
      filesUpdated: preparedFiles.map((f) => f.filePath),
      commitUrl: `https://github.com/${parsed.owner}/${parsed.repoName}/commit/${createdCommit.sha}`,
    };
  }

  // 3. GitLab single-commit via Repository Commits API
  const projectId = encodeURIComponent(parsed.fullPath);
  const glRes = await fetch(
    `${parsed.apiBaseUrl}/api/v4/projects/${projectId}/repository/commits`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'PRIVATE-TOKEN': token,
        'User-Agent': 'CodeGuard-AI',
      },
      body: JSON.stringify({
        branch: targetBranch,
        commit_message: commitMessage,
        actions: preparedFiles.map((f) => ({
          action: 'update',
          file_path: f.filePath,
          content: f.updatedContent,
        })),
      }),
    }
  );
  if (!glRes.ok) {
    const errText = await glRes.text();
    throw new Error(
      `GitLab commit failed (${glRes.status}). Stored read-only tokens cannot push — provide a write-scoped PAT or download the updated code instead. (${errText.slice(0, 160)})`
    );
  }
  const glCommit = (await glRes.json()) as { id: string; web_url?: string };
  return {
    commitSha: glCommit.id,
    branch: targetBranch,
    filesUpdated: preparedFiles.map((f) => f.filePath),
    commitUrl: glCommit.web_url || null,
  };
}
