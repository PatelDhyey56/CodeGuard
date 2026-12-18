import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decryptSecret } from '../utils/crypto.js';
import { collectFolderTextFiles } from './localFolderProvider.js';
import { getRuntimeSettings, updateRepository } from '../db/database.js';
import {
  ProductionVerdict,
  RepositoryRecord,
  RiskScoringPolicy,
} from '../types/index.js';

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

const POLICY_SECTION_HEADING = '## Release & Risk Policy (Owner Rules)';

function formatRuleList(
  items: Array<{ count: number | undefined; label: string }>
): string {
  const active = items
    .filter((i) => (i.count ?? 0) > 0)
    .map((i) => `${i.count}+ ${i.label}`);
  return active.length > 0 ? active.join(', ') : 'Disabled';
}

function buildOwnerPolicyMarkdownSection(params: {
  ownerUserId: string | null;
  policy: RiskScoringPolicy;
  latestReview?: {
    productionVerdict: ProductionVerdict;
    riskScore: number;
    commitSha: string;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
  } | null;
}): string {
  const { ownerUserId, policy, latestReview } = params;
  const blockRules = formatRuleList([
    { count: policy.blockCriticalCount ?? 1, label: 'Critical' },
    { count: policy.blockHighCount ?? 4, label: 'High' },
    { count: policy.blockMediumCount ?? 0, label: 'Medium' },
    { count: policy.blockLowCount ?? 0, label: 'Low' },
  ]);
  const reviewRules = formatRuleList([
    { count: policy.reviewCriticalCount ?? 1, label: 'Critical' },
    { count: policy.reviewHighCount ?? 1, label: 'High' },
    { count: policy.reviewMediumCount ?? 3, label: 'Medium' },
    { count: policy.reviewLowCount ?? 0, label: 'Low' },
  ]);
  const lines = [
    POLICY_SECTION_HEADING,
    ``,
    `- Policy Owner: \`${ownerUserId || 'default-workspace'}\``,
    `- Policy Synced At: \`${new Date().toISOString()}\``,
    `- Block Production Rules: ${blockRules}`,
    `- Needs Review Rules: ${reviewRules}`,
    `- Block Critical Area Changes: ${policy.blockOnCriticalAreaChanges ? 'Enabled' : 'Disabled'}`,
    `- Review Major Area Changes: ${(policy.reviewOnMajorChanges ?? true) ? 'Enabled' : 'Disabled'}`,
    `- Deleted Source Files Block Limit: ${(policy.maxDeletedFilesBeforeBlock ?? 0) > 0 ? `${policy.maxDeletedFilesBeforeBlock}+ deleted files` : 'Disabled'}`,
  ];

  if (latestReview) {
    lines.push(
      `- Latest Project Status: \`${latestReview.productionVerdict}\` (Risk ${latestReview.riskScore}/100, Commit \`${latestReview.commitSha.slice(0, 7)}\`, Issues: ${latestReview.criticalCount}C / ${latestReview.highCount}H / ${latestReview.mediumCount}M / ${latestReview.lowCount}L)`
    );
  }

  return `${lines.join('\n')}\n`;
}

function buildMarkdown(repo: RepositoryRecord, branch: string, sourceSha: string, files: Record<string, string>): string {
  const now = new Date().toISOString();
  const ownerSettings = getRuntimeSettings(repo.ownerUserId);
  const policySection = buildOwnerPolicyMarkdownSection({
    ownerUserId: repo.ownerUserId,
    policy: ownerSettings.riskScoringPolicy,
  });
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
  const specDocEntries = fileNames
    .filter((fileName) =>
      /(^|\/)(?:AGENTS?|GAME_STRUCTURE|ARCHITECTURE|CODING_STANDARDS|AI_CODE_REVIEW_CONTEXT|CONTRIBUTING|RULES)\.md$|(^|\/)\.cursorrules$/i.test(
        fileName
      )
    )
    .slice(0, 4)
    .map((fileName) => {
      const text = (files[fileName] || '').trim();
      return text
        ? `### ${fileName}\n${text.slice(0, 1800).replace(/^#+/gm, '####')}`
        : '';
    })
    .filter(Boolean);

  return `# Repository Agent Context: ${repo.name}\n\n` +
    `> Machine-maintained project map for AI agents. Refreshes after repository pulls, uploads, and code checks.\n\n` +
    `## Repository Identity\n\n- Repository: \`${repo.name}\`\n- Provider: \`${repo.provider}\`\n- Branch/Snapshot: \`${branch}\`\n- Source SHA: \`${sourceSha.slice(0, 12)}\`\n- Updated: \`${now}\`\n- Files Indexed: ${fileNames.length}\n\n` +
    `## Preferred Languages & Formats\n\n${languages.length ? languages.map((language) => `- ${language}`).join('\n') : '- Not detected'}\n\n` +
    `## Folder & Entry-Point Map\n\n### Directories\n${directories.map((directory) => `- \`${directory}\``).join('\n') || '- (root)'}\n\n### Likely Entry Points & Manifests\n${entryCandidates.map((fileName) => `- \`${fileName}\``).join('\n') || '- None detected'}\n\n` +
    `## Build, Runtime & Framework Signals\n\n${packageSignals.length ? packageSignals.map((signal) => `- ${signal}`).join('\n') : '- No package/build manifest signals detected'}\n\n` +
    `## Repository Flow Guidance\n\n- Start from the entry points above, then follow imports and folder ownership.\n- Use the coding standards attached to each review; this file is architecture and navigation context, not a replacement for standards.\n- For remote projects, refresh this file before major work when the source SHA changes.\n- Before changing a file, inspect its local callers, tests, package scripts, and nearby configuration.\n- When fixing production issues, evaluate whether a 1-line edit suffices or a full multi-line code block (error handling, validation, async flow, cleanup) should be updated together.\n- Preserve existing framework patterns and do not add abstractions without repeated local need.\n\n` +
    `${policySection}\n` +
    `## Key File Index\n\n${entryCandidates.concat(uniqueSorted(fileNames.filter((fileName) => /test|spec|config|eslint|tsconfig|vite|docker|workflow/i.test(fileName)), 25)).slice(0, 60).map((fileName) => `- \`${fileName}\``).join('\n') || '- No key files detected'}\n\n` +
    (specDocEntries.length ? `## Repository Architecture & Rule Specs\n\n${specDocEntries.join('\n\n')}\n\n` : '') +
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

export function syncProjectPolicyAndStatusMarkdown(params: {
  repository: Pick<
    RepositoryRecord,
    | 'id'
    | 'name'
    | 'provider'
    | 'defaultBranch'
    | 'selectedBranch'
    | 'ownerUserId'
    | 'repositoryContextMarkdown'
  >;
  policy: RiskScoringPolicy;
  latestReview?: {
    productionVerdict: ProductionVerdict;
    riskScore: number;
    commitSha: string;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
  } | null;
}): RepositoryRecord | null {
  const { repository, policy, latestReview } = params;
  const newSection = buildOwnerPolicyMarkdownSection({
    ownerUserId: repository.ownerUserId,
    policy,
    latestReview,
  });

  const existing = (repository.repositoryContextMarkdown || '').trim();
  let nextMarkdown = '';

  if (!existing) {
    nextMarkdown =
      `# Repository Agent Context: ${repository.name}\n\n` +
      `> Machine-maintained project map for AI agents. Refreshes after repository pulls, uploads, policy updates, and code checks.\n\n` +
      `## Repository Identity\n\n- Repository: \`${repository.name}\`\n- Provider: \`${repository.provider}\`\n- Branch/Snapshot: \`${repository.selectedBranch || repository.defaultBranch || 'main'}\`\n\n` +
      newSection;
  } else {
    const escapedHeading = POLICY_SECTION_HEADING.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const sectionRegex = new RegExp(
      `${escapedHeading}[\\s\\S]*?(?=\\n## |$)`,
      'm'
    );
    if (sectionRegex.test(existing)) {
      nextMarkdown = existing.replace(sectionRegex, newSection.trimEnd()) + '\n';
    } else {
      nextMarkdown = `${existing}\n\n${newSection}`;
    }
  }

  const updated = updateRepository(repository.id, {
    repositoryContextMarkdown: nextMarkdown,
    repositoryContextUpdatedAt: new Date().toISOString(),
  });
  return updated;
}
