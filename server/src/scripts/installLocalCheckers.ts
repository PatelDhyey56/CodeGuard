import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const checkerRoot = path.resolve(serverRoot, '../data/checkers');

async function run(command: string, args: string[], cwd: string): Promise<void> {
  const result = await execFileAsync(command, args, {
    cwd,
    timeout: 300000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.stdout.trim()) process.stdout.write(result.stdout);
  if (result.stderr.trim()) process.stderr.write(result.stderr);
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function install(): Promise<void> {
  const javascriptDir = path.join(checkerRoot, 'javascript');
  const pythonDir = path.join(checkerRoot, 'python');
  const phpDir = path.join(checkerRoot, 'php');
  await Promise.all([
    fs.mkdir(javascriptDir, { recursive: true }),
    fs.mkdir(pythonDir, { recursive: true }),
    fs.mkdir(phpDir, { recursive: true }),
  ]);
  await fs.copyFile(
    path.join(serverRoot, 'checkers', 'eslint.config.mjs'),
    path.join(javascriptDir, 'codeguard-eslint.config.mjs')
  );

  await run('npm', [
    'install', '--prefix', javascriptDir, '--no-audit', '--no-fund',
    'eslint@9.17.0', '@eslint/js@9.17.0', 'globals@15.14.0', '@typescript-eslint/parser@8.19.1',
  ], serverRoot);

  const existingRuff = path.join(pythonDir, 'ruff', 'ruff');
  if (await exists(existingRuff)) {
    process.stdout.write('Using the existing local Ruff installation.\n');
  } else {
    await run('python3', [
      '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input',
      '--target', path.join(pythonDir, 'site-packages'), 'ruff==0.8.6',
    ], serverRoot);
  }

  await run('composer', [
    'require', '--working-dir', phpDir, '--no-interaction', '--no-progress',
    'squizlabs/php_codesniffer:3.13.6', 'laravel/pint:1.18.2',
  ], serverRoot);

  process.stdout.write(
    'Local JavaScript/TypeScript, Python, PHP, and Laravel checkers are installed under data/checkers. ' +
    'C# and Unity checks use dotnet format from the .NET SDK when a solution/project is present.\n'
  );
}

install().catch((error: unknown) => {
  process.stderr.write(`Local checker installation failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
