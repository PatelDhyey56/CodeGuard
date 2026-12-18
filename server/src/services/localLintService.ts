import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { DiffFile } from '../types/index.js';
import type { AnalyzedFinding } from './codeAnalyzer.js';

const execFileAsync = promisify(execFile);
const SERVICE_DIR = path.dirname(fileURLToPath(import.meta.url));
const CHECKERS_ROOT = path.resolve(SERVICE_DIR, '../../../data/checkers');
const CHECKER_PROFILES_ROOT = path.resolve(SERVICE_DIR, '../../checkers');

interface LintCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface LocalLintResult {
  findings: AnalyzedFinding[];
  report: string;
  languages: string[];
}

function isWithinDirectory(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
}

function changedSourcePaths(root: string, files: DiffFile[], extensions: Set<string>): string[] {
  return [...new Set(files
    .filter((file) => file.status !== 'removed' && extensions.has(path.extname(file.filename).toLowerCase()))
    .map((file) => path.resolve(root, file.filename))
    .filter((filePath) => isWithinDirectory(root, filePath)))];
}

function relativePosix(root: string, filePath: string): string {
  return path.relative(root, filePath).split(path.sep).join('/');
}

function languageSummary(sourceFiles: Record<string, string>): string[] {
  const counts = new Map<string, number>();
  const extensions: Record<string, string> = {
    '.js': 'JavaScript', '.jsx': 'JavaScript/React', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
    '.ts': 'TypeScript', '.tsx': 'TypeScript/React', '.mts': 'TypeScript', '.cts': 'TypeScript',
    '.py': 'Python', '.php': 'PHP', '.cs': 'C#',
  };
  for (const [fileName, content] of Object.entries(sourceFiles)) {
    if (!content.trim()) continue;
    const language = extensions[path.extname(fileName).toLowerCase()];
    if (language) counts.set(language, (counts.get(language) || 0) + 1);
  }
  const isUnityProject =
    Object.keys(sourceFiles).some((fileName) => /^ProjectSettings\/ProjectVersion\.txt$/i.test(fileName)) ||
    (Object.keys(sourceFiles).some((fileName) => /^Assets\//i.test(fileName)) &&
      Object.keys(sourceFiles).some((fileName) => /^Packages\/manifest\.json$/i.test(fileName)));
  if (isUnityProject && counts.has('C#')) {
    counts.delete('C#');
    counts.set('Unity C#', (counts.get('Unity C#') || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([language, count]) => `${language} (${count} files)`);
}

async function runCommand(
  command: string,
  args: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv
): Promise<LintCommandResult> {
  try {
    const result = await execFileAsync(command, args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      timeout: 60000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    return { stdout: result.stdout, stderr: result.stderr, exitCode: 0 };
  } catch (error) {
    const execError = error as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      code?: number | string;
    };
    if (typeof execError.code === 'number') {
      return {
        stdout: execError.stdout || '',
        stderr: execError.stderr || '',
        exitCode: execError.code,
      };
    }
    throw new Error(
      `Could not execute local checker "${command}": ${execError.message || String(error)}`
    );
  }
}

function lintFinding(params: {
  filePath: string;
  lineNumber: number | null;
  ruleId: string;
  message: string;
  severity: 'low' | 'medium';
}): AnalyzedFinding {
  return {
    severity: params.severity,
    category: 'code_quality',
    title: `Local lint: ${params.ruleId}`,
    description: params.message,
    productionImpact: 'This is a deterministic local checker result; confirm the reported rule against the project configuration.',
    recommendation: `Resolve ${params.ruleId} in ${params.filePath}.`,
    filePath: params.filePath,
    lineNumber: params.lineNumber,
    codeSnippet: null,
    ruleId: `LINT-${params.ruleId}`,
    source: 'static_engine',
  };
}

function normalizeDiffPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function filterFindingsToChangedLines(
  findings: AnalyzedFinding[],
  changedFiles: DiffFile[]
): AnalyzedFinding[] {
  const addedLinesByFile = new Map<string, Set<number>>();
  for (const file of changedFiles) {
    if (file.status === 'removed') continue;
    const addedLines = new Set(
      file.hunks.flatMap((hunk) =>
        hunk.lines
          .filter((line) => line.type === 'add' && line.newLineNumber !== null)
          .map((line) => line.newLineNumber as number)
      )
    );
    addedLinesByFile.set(normalizeDiffPath(file.filename), addedLines);
  }

  return findings.filter((finding) => {
    if (finding.lineNumber === null) return false;
    return addedLinesByFile
      .get(normalizeDiffPath(finding.filePath))
      ?.has(finding.lineNumber) === true;
  });
}

function parseEslintOutput(output: string, root: string): AnalyzedFinding[] {
  const results = JSON.parse(output) as Array<{
    filePath: string;
    messages?: Array<{ line?: number; ruleId?: string | null; message: string; severity: number }>;
  }>;
  const LOW_SEVERITY_LINT_RULES = new Set([
    'no-empty',
    'no-extra-boolean-cast',
    'no-useless-escape',
    'prefer-const',
    'no-unused-vars',
  ]);
  return results.flatMap((result) =>
    (result.messages || []).map((message) => {
      const ruleName = message.ruleId || 'eslint';
      const isMinorStyle = LOW_SEVERITY_LINT_RULES.has(ruleName);
      return lintFinding({
        filePath: relativePosix(root, result.filePath),
        lineNumber: message.line ?? null,
        ruleId: ruleName,
        message: message.message,
        severity: !isMinorStyle && message.severity === 2 ? 'medium' : 'low',
      });
    })
  );
}

function parseRuffOutput(output: string, root: string): AnalyzedFinding[] {
  const results = JSON.parse(output) as Array<{
    filename: string;
    location?: { row?: number };
    code?: string;
    message: string;
  }>;
  return results.map((message) =>
    lintFinding({
      filePath: relativePosix(root, path.resolve(root, message.filename)),
      lineNumber: message.location?.row ?? null,
      ruleId: message.code || 'ruff',
      message: message.message,
      severity: 'medium',
    })
  );
}

function parsePhpcsOutput(output: string, root: string): AnalyzedFinding[] {
  const report = JSON.parse(output) as {
    files?: Record<string, { messages?: Array<{ line?: number; source?: string; message: string; type?: string }> }>;
  };
  return Object.entries(report.files || {}).flatMap(([filePath, result]) =>
    (result.messages || []).map((message) =>
      lintFinding({
        filePath: relativePosix(root, path.resolve(root, filePath)),
        lineNumber: message.line ?? null,
        ruleId: message.source || 'phpcs',
        message: message.message,
        severity: message.type === 'ERROR' ? 'medium' : 'low',
      })
    )
  );
}

export async function runLocalLinters(params: {
  workspaceRoot: string;
  changedFiles: DiffFile[];
  sourceFiles: Record<string, string>;
}): Promise<LocalLintResult> {
  const root = path.resolve(params.workspaceRoot);
  const findings: AnalyzedFinding[] = [];
  const reports: string[] = [];
  const languages = languageSummary(params.sourceFiles);
  const changedPaths = params.changedFiles
    .filter((file) => file.status !== 'removed')
    .map((file) => path.resolve(root, file.filename))
    .filter((filePath) => isWithinDirectory(root, filePath));

  reports.push(`Detected repository languages: ${languages.join(', ') || 'none recognized'}.`);

  const jsFiles = changedSourcePaths(root, params.changedFiles, new Set([
    '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts',
  ]));
  if (jsFiles.length > 0) {
    const eslint = path.join(CHECKERS_ROOT, 'javascript', 'node_modules', '.bin', 'eslint');
    try {
      await fs.access(eslint);
      const config = path.join(CHECKERS_ROOT, 'javascript', 'codeguard-eslint.config.mjs');
      const result = await runCommand(eslint, ['--config', config, '--format', 'json', ...jsFiles], root);
      findings.push(...parseEslintOutput(result.stdout || '[]', root));
      reports.push(`ESLint checked ${jsFiles.length} changed JavaScript/TypeScript file(s); findings are limited to added diff lines; exit code ${result.exitCode}.`);
    } catch (error) {
      reports.push(`ESLint was not run: ${error instanceof Error ? error.message : String(error)}. Run "npm run checkers:install" to install local checkers.`);
    }
  }

  const pyFiles = changedSourcePaths(root, params.changedFiles, new Set(['.py']));
  if (pyFiles.length > 0) {
    const ruff = path.join(CHECKERS_ROOT, 'python', 'ruff', 'ruff');
    try {
      let result: LintCommandResult;
      try {
        await fs.access(path.join(CHECKERS_ROOT, 'python', 'site-packages', 'ruff'));
        result = await runCommand('python3', ['-m', 'ruff', 'check', '--output-format', 'json', ...pyFiles], root, {
          PYTHONPATH: path.join(CHECKERS_ROOT, 'python', 'site-packages'),
        });
      } catch {
        await fs.access(ruff);
        result = await runCommand(ruff, ['check', '--output-format', 'json', ...pyFiles], root);
      }
      findings.push(...parseRuffOutput(result.stdout || '[]', root));
      reports.push(`Ruff checked ${pyFiles.length} changed Python file(s); findings are limited to added diff lines; exit code ${result.exitCode}.`);
    } catch (error) {
      reports.push(`Ruff was not run: ${error instanceof Error ? error.message : String(error)}. Run "npm run checkers:install" to install local checkers.`);
    }
  }

  const phpFiles = changedSourcePaths(root, params.changedFiles, new Set(['.php']));
  if (phpFiles.length > 0) {
    const phpcs = path.join(CHECKERS_ROOT, 'php', 'vendor', 'bin', 'phpcs');
    try {
      await fs.access(phpcs);
      const result = await runCommand(phpcs, ['--standard=PSR12', '--report=json', ...phpFiles], root);
      findings.push(...parsePhpcsOutput(result.stdout || '{"files":{}}', root));
      reports.push(`PHP_CodeSniffer checked ${phpFiles.length} changed PHP file(s); findings are limited to added diff lines; exit code ${result.exitCode}.`);
      const pintLocations = [
        path.join(CHECKERS_ROOT, 'php', 'vendor', 'bin', 'pint'),
        path.join(CHECKERS_ROOT, 'php', 'laravel-pint', 'vendor', 'bin', 'pint'),
      ];
      try {
        const pint = (await Promise.all(pintLocations.map(async (candidate) => {
          try {
            await fs.access(candidate);
            return candidate;
          } catch {
            return null;
          }
        }))).find((candidate): candidate is string => candidate !== null);
        if (!pint) throw new Error('Laravel Pint is not installed locally.');
        const pintResult = await runCommand(pint, ['--test', ...phpFiles], root);
        if (pintResult.exitCode !== 0) {
          findings.push(lintFinding({
            filePath: relativePosix(root, phpFiles[0]),
            lineNumber: null,
            ruleId: 'laravel-pint',
            message: (pintResult.stdout || pintResult.stderr).trim().slice(0, 1000) || 'Laravel Pint reported formatting differences.',
            severity: 'low',
          }));
        }
        reports.push(`Laravel Pint checked ${phpFiles.length} changed PHP file(s); exit code ${pintResult.exitCode}.`);
      } catch (error) {
        reports.push(`Laravel Pint was not run: ${error instanceof Error ? error.message : String(error)}.`);
      }
    } catch (error) {
      reports.push(`PHP_CodeSniffer was not run: ${error instanceof Error ? error.message : String(error)}. Run "npm run checkers:install" to install local checkers.`);
    }
  }

  const csharpFiles = changedSourcePaths(root, params.changedFiles, new Set(['.cs']));
  if (csharpFiles.length > 0) {
    const projectFiles = Object.keys(params.sourceFiles).filter((fileName) =>
      /\.(sln|csproj)$/i.test(fileName)
    );
    if (projectFiles.length === 0) {
      reports.push('C# files were detected, but dotnet format requires a .sln or .csproj in the repository; no C# checker was run.');
    } else {
      const relativeProject = projectFiles[0].split(path.sep).join('/');
      const relativeCsharpFiles = csharpFiles.map((filePath) => relativePosix(root, filePath));
      const dotnet = await runCommand('dotnet', ['format', relativeProject, '--verify-no-changes', '--include', ...relativeCsharpFiles], root)
        .catch((error: Error) => ({ stdout: '', stderr: error.message, exitCode: -1 }));
      if (dotnet.exitCode !== -1) {
        reports.push(`dotnet format checked ${csharpFiles.length} changed C# file(s); exit code ${dotnet.exitCode}.`);
        if (dotnet.exitCode !== 0) {
          findings.push(lintFinding({
            filePath: relativePosix(root, csharpFiles[0]),
            lineNumber: null,
            ruleId: 'dotnet-format',
            message: (dotnet.stdout || dotnet.stderr).trim().slice(0, 1000) || 'dotnet format reported formatting or analyzer issues.',
            severity: 'low',
          }));
        }
      } else {
        reports.push(`dotnet format was not run: ${dotnet.stderr}. Install the .NET SDK with dotnet format available to enable C# and Unity C# checks.`);
      }
    }
  }

  if (changedPaths.length === 0) {
    reports.push('No supported changed source files were available for local linting.');
  }
  const relevantProfiles = languages.flatMap((language) => {
    if (language.startsWith('JavaScript') || language.startsWith('TypeScript')) return ['javascript-typescript.md'];
    if (language.startsWith('Python')) return ['python.md'];
    if (language.startsWith('PHP')) return ['php-laravel.md'];
    if (language.startsWith('C#') || language.startsWith('Unity C#')) return ['csharp-unity.md'];
    return [];
  });
  const profileContents = await Promise.all([...new Set(relevantProfiles)].map(async (profile) => {
    const content = await fs.readFile(path.join(CHECKER_PROFILES_ROOT, profile), 'utf8');
    return `### ${profile}\n${content}`;
  }));
  if (profileContents.length > 0) {
    reports.push(`Local checker guidance:\n${profileContents.join('\n\n')}`);
  }
  const filteredFindings = filterFindingsToChangedLines(findings, params.changedFiles);
  reports.push(
    filteredFindings.length > 0
      ? `Changed-line local lint findings (${filteredFindings.length}):\n${filteredFindings
          .slice(0, 25)
          .map((f) => `- ${f.filePath}:${f.lineNumber ?? '?'} [${f.ruleId}] ${f.description}`)
          .join('\n')}`
      : 'Changed-line local lint findings: 0 (all added lines passed local linter checks).'
  );
  return {
    findings: filteredFindings,
    report: reports.join('\n'),
    languages,
  };
}
