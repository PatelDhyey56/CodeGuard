import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decryptSecret } from '../utils/crypto.js';
import { collectFolderTextFiles } from './localFolderProvider.js';
import { updateRepository } from '../db/database.js';
import { RepositoryRecord } from '../types/index.js';

const execFileAsync = promisify(execFile);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript/React', '.js': 'JavaScript', '.jsx': 'JavaScript/React',
  '.py': 'Python', '.cs': 'C#', '.java': 'Java', '.go': 'Go', '.rs': 'Rust', '.php': 'PHP',
  '.rb': 'Ruby', '.swift': 'Swift', '.kt': 'Kotlin', '.kts': 'Kotlin', '.c': 'C', '.h': 'C',
  '.cpp': 'C++', '.cc': 'C++', '.cxx': 'C++', '.hpp': 'C++', '.css': 'CSS', '.scss': 'SCSS',
  '.html': 'HTML', '.vue': 'Vue', '.svelte': 'Svelte', '.sql': 'SQL', '.sh': 'Shell', '.ps1': 'PowerShell',
  '.yaml': 'YAML', '.yml': 'YAML', '.json': 'JSON', '.md': 'Markdown', '.xml': 'XML',
};

function uniqueSorted(values: string[], limit = 40): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b)).slice(0, limit);
}

function detectLanguages(files: Record<string, string>): string[] {
  const counts = new Map<string, number>();
  for (const fileName of Object.keys(files)) {
    const language = LANGUAGE_BY_EXTENSION[path.extname(fileName).toLowerCase()];
    if (language) counts.set(language, (counts.get(language) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([language]) => language);
}

function extractPackageSignals(files: Record<string, string>): string[] {
  const signals: string[] = [];
  for (const [fileName, content] of Object.entries(files)) {
    if (!/(^|\/)(package\.json|pyproject\.toml|Cargo\.toml|go\.mod|pom\.xml|\.csproj|Gemfile)$/i.test(fileName)) continue;
    const scripts = content.match(/"scripts"\s*:\s*\{([^}]*)\}/)?.[1];
    if (scripts) signals.push(`${fileName}: scripts ${scripts.replace(/\s+/g, ' ').slice(0, 500)}`);
    if (/express|fastify|nestjs|koa/i.test(content)) signals.push(`${fileName}: Node server framework detected`);
    if (/react|vue|next|vite|svelte/i.test(content)) signals.push(`${fileName}: Frontend framework/build tool detected`);
    if (/pytest|django|flask|fastapi/i.test(content)) signals.push(`${fileName}: Python framework/test tool detected`);
  }
  return uniqueSorted(signals, 25);
}

function buildMarkdown(repo: RepositoryRecord, branch: string, sourceSha: string, files: Record<string, string>): string {
  const now = new Date().toISOString();
  const languages = detectLanguages(files);
  const fileNames = Object.keys(files).sort();
  const directories = uniqueSorted(fileNames.map((fileName) => {
    const parts = fileName.split('/');
    return parts.length > 1 ? parts.slice(0, -1).join('/') : '(root)';
  }), 50);
  const entryCandidates = uniqueSorted(fileNames.filter((fileName) =>
    /(^|\/)(index\.(tsx?|jsx?|py|cs)|main\.(tsx?|jsx?|py|cs|go|rs)|app\.(tsx?|jsx?|py)|program\.cs|package\.json|pyproject\.toml|Cargo\.toml|go\.mod|README\.md)$/i.test(fileName)
  ), 35);
  const packageSignals = extractPackageSignals(files);
  const readme = files['README.md'] || files['readme.md'] || '';

  return `# Repository Agent Context: ${repo.name}\n\n` +
    `> Machine-maintained project map for AI agents. Refreshes after repository pulls, uploads, and code checks.\n\n` +
    `## Repository Identity\n\n- Repository: \`${repo.name}\`\n- Provider: \`${repo.provider}\`\n- Branch/Snapshot: \`${branch}\`\n- Source SHA: \`${sourceSha.slice(0, 12)}\`\n- Updated: \`${now}\`\n- Files Indexed: ${fileNames.length}\n\n` +
    `## Preferred Languages & Formats\n\n${languages.length ? languages.map((language) => `- ${language}`).join('\n') : '- Not detected'}\n\n` +
    `## Folder & Entry-Point Map\n\n### Directories\n${directories.map((directory) => `- \`${directory}\``).join('\n') || '- (root)'}\n\n### Likely Entry Points & Manifests\n${entryCandidates.map((fileName) => `- \`${fileName}\``).join('\n') || '- None detected'}\n\n` +
    `## Build, Runtime & Framework Signals\n\n${packageSignals.length ? packageSignals.map((signal) => `- ${signal}`).join('\n') : '- No package/build manifest signals detected'}\n\n` +
    `## Repository Flow Guidance\n\n- Start from the entry points above, then follow imports and folder ownership.\n- Use the coding standards attached to each review; this file is architecture and navigation context, not a replacement for standards.\n- For remote projects, refresh this file before major work when the source SHA changes.\n- Before changing a file, inspect its local callers, tests, package scripts, and nearby configuration.\n- When fixing production issues, evaluate whether a 1-line edit suffices or a full multi-line code block (error handling, validation, async flow, cleanup) should be updated together.\n- Preserve existing framework patterns and do not add abstractions without repeated local need.\n\n` +
    `## Key File Index\n\n${entryCandidates.concat(uniqueSorted(fileNames.filter((fileName) => /test|spec|config|eslint|tsconfig|vite|docker|workflow/i.test(fileName)), 25)).slice(0, 60).map((fileName) => `- \`${fileName}\``).join('\n') || '- No key files detected'}\n\n` +
    (readme.trim() ? `## Existing README Summary Source\n\n${readme.slice(0, 3000).replace(/^#+/gm, '###')}\n` : '');
}

async function cloneRemoteRepository(repo: RepositoryRecord, branch: string): Promise<{ dir: string; sha: string }> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codeguard-repo-context-'));
  const token = decryptSecret(repo.encryptedToken);
  const args = ['-c', 'advice.detachedHead=false'];
  if (token) args.push('-c', `http.extraHeader=Authorization: Bearer ${token}`);
  args.push('clone', '--depth', '1', '--single-branch');
  if (branch) args.push('--branch', branch);
  args.push(repo.url, tempDir);
  await execFileAsync('git', args, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 120000 });
  const { stdout } = await execFileAsync('git', ['-C', tempDir, 'rev-parse', 'HEAD'], { timeout: 10000 });
  return { dir: tempDir, sha: stdout.trim() };
}

export async function refreshRepositoryContext(
  repo: RepositoryRecord,
  branchOverride?: string,
  inspectWorkspace?: (workspace: { root: string; files: Record<string, string> }) => Promise<void>
): Promise<RepositoryRecord> {
  let tempDir: string | null = null;
  let files: Record<string, string>;
  let workspaceRoot: string;
  let sourceSha = repo.lastCheckedCommitSha || crypto.createHash('sha1').update(`${repo.url}:${repo.updatedAt}`).digest('hex');
  const branch = branchOverride || repo.selectedBranch || repo.defaultBranch || 'main';

  try {
    if (repo.provider === 'local') {
      workspaceRoot = repo.url;
      files = await collectFolderTextFiles(repo.url);
      sourceSha = crypto.createHash('sha1').update(JSON.stringify(files)).digest('hex');
    } else {
      const cloned = await cloneRemoteRepository(repo, branch);
      tempDir = cloned.dir;
      workspaceRoot = cloned.dir;
      sourceSha = cloned.sha;
      files = await collectFolderTextFiles(cloned.dir);
    }
    if (inspectWorkspace) {
      await inspectWorkspace({ root: workspaceRoot, files });
    }
  } finally {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }

  const markdown = buildMarkdown(repo, branch, sourceSha, files);
  const updated = updateRepository(repo.id, {
    repositoryContextMarkdown: markdown,
    repositoryContextUpdatedAt: new Date().toISOString(),
    repositoryContextSourceSha: sourceSha,
  });
  return updated || repo;
}
