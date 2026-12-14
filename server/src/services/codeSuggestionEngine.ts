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

function getExactDiffLine(
  diffFiles: DiffFile[],
  filePath: string,
  lineNumber: number | null,
  codeSnippet: string | null
): { content: string; lineNumber: number | null } | null {
  const file = diffFiles.find((f) => f.filename === filePath);
  if (!file) return null;
  const currentLines = file.hunks.flatMap((hunk) =>
    hunk.lines.filter((line) => line.type !== 'del')
  );
  const snippet = codeSnippet?.trim();
  if (snippet) {
    const matches = currentLines.filter((line) => line.content.trim() === snippet);
    if (matches.length === 1) {
      return { content: matches[0].content, lineNumber: matches[0].newLineNumber };
    }
    if (lineNumber !== null) {
      const match = matches.find((line) => line.newLineNumber === lineNumber);
      return match ? { content: match.content, lineNumber: match.newLineNumber } : null;
    }
    return null;
  }
  if (lineNumber !== null) {
    const match = currentLines.find((line) => line.newLineNumber === lineNumber);
    return match ? { content: match.content, lineNumber: match.newLineNumber } : null;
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

function getSafeBuiltInReplacement(ruleId: string, originalLine: string): string | null {
  if (
    ruleId === 'QUAL-DEBUG-LEFTOVER' &&
    /^\s*(?:console\.log\s*\(.*\);?|debugger\s*;?|pdb\.set_trace\s*\(\);?)\s*$/.test(originalLine)
  ) {
    return '';
  }
  return null;
}

export function generateCodeSuggestionsForFindings(params: {
  findings: FindingRecord[];
  diffFiles: DiffFile[];
  aiSuggestedCodeByFindingKey?: Map<string, string>;
}): GeneratedSuggestionInput[] {
  const results: GeneratedSuggestionInput[] = [];
  const seen = new Set<string>();

  for (const f of params.findings) {
    const isGenericPath = !f.filePath || f.filePath === 'repository' || f.filePath === 'general';
    const targetFilePath =
      isGenericPath && params.diffFiles.length > 0
        ? params.diffFiles[0].filename
        : f.filePath;
    if (!targetFilePath || targetFilePath === 'repository' || targetFilePath === 'general') {
      continue;
    }

    const matchedLine = getExactDiffLine(
      params.diffFiles,
      targetFilePath,
      f.lineNumber,
      f.codeSnippet
    );
    if (!matchedLine || !matchedLine.content.trim()) continue;
    const rawSnippet = matchedLine.content;

    const lookupKey = `${f.filePath}:${f.lineNumber ?? 0}:${f.category}`;
    const rawAiCode = params.aiSuggestedCodeByFindingKey?.get(lookupKey);
    let aiCode = rawAiCode?.trim()
      ? rawAiCode
          .replace(/^```[\w+-]*\r?\n/, '')
          .replace(/\r?\n```$/, '')
          .trimEnd()
      : getSafeBuiltInReplacement(f.ruleId, rawSnippet);
    if (aiCode === null || aiCode === undefined) continue;
    if (aiCode.trim() && aiCode.trim() === rawSnippet.trim()) continue;

    if (aiCode.trim()) {
      const originalIndent = rawSnippet.match(/^[\t ]*/)?.[0] || '';
      const firstReplacementLine = aiCode.split('\n')[0] || '';
      if (originalIndent && firstReplacementLine && !/^[\t ]/.test(firstReplacementLine)) {
        aiCode = `${originalIndent}${aiCode}`;
      }
    }

    const key = `${targetFilePath}:${rawSnippet.trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      findingId: f.id,
      ruleId: f.ruleId,
      severity: f.severity,
      title: f.title,
      filePath: targetFilePath,
      lineNumber: matchedLine.lineNumber,
      originalCode: rawSnippet,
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
  const targetLines = sug.originalCode.split('\n').map((line) => line.trim());
  if (targetLines.length === 0 || targetLines.some((line) => !line)) return -1;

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

  const matches = lines.flatMap((_line, index) => matchesAt(index) ? [index] : []);
  return matches.length === 1 ? matches[0] : -1;
}

export function applySuggestionsToFileContent(
  fileContent: string,
  suggestions: CodeSuggestionRecord[]
): { updatedContent: string; appliedCount: number } {
  const lines = fileContent.split('\n');
  let appliedCount = 0;

  // Apply bottom-up by lineNumber so earlier edits don't shift later line numbers
  const sorted = [...suggestions].sort(
    (a, b) => (b.lineNumber ?? 0) - (a.lineNumber ?? 0)
  );

  for (const sug of sorted) {
    const matchedIdx = locateSuggestionLineIndex(lines, sug);
    if (matchedIdx !== -1) {
      const originalLineCount = sug.originalCode.split('\n').length;
      const replacementLines = sug.suggestedCode === '' ? [] : sug.suggestedCode.split('\n');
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

  const lines = originalContent.split('\n');
  const fileSuggestions = params.suggestions.filter((s) => s.filePath === params.filePath);
  const suggestionLineMap: Record<string, number> = {};
  for (const s of fileSuggestions) {
    const idx = locateSuggestionLineIndex(lines, s);
    if (idx !== -1) {
      suggestionLineMap[s.id] = idx + 1;
    }
  }

  const activeSuggestions = fileSuggestions.filter((s) => s.status !== 'rejected');
  const applied = applySuggestionsToFileContent(originalContent, activeSuggestions);

  return {
    filePath: params.filePath,
    branch: targetBranch,
    originalContent,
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
  const oldLines = originalContent.split('\n');
  const newLines = updatedContent.split('\n');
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
