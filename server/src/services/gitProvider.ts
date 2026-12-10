import crypto from 'node:crypto';
import path from 'node:path';
import envConfig from '../config/env.js';
import {
  BranchCommitSummary,
  CommitComparisonData,
  DiffFile,
  DiffHunk,
  DiffLine,
  GitProvider,
  RepositoryRecord,
} from '../types/index.js';
import { decryptSecret } from '../utils/crypto.js';
import { getRuntimeSettings } from '../db/database.js';
import {
  fetchLocalBranchComparison,
  fetchLocalBranches,
  testLocalFolderConnection,
} from './localFolderProvider.js';

export interface ParsedGitUrl {
  provider: GitProvider;
  owner: string;
  repoName: string;
  fullPath: string;
  apiBaseUrl: string;
  normalizedUrl: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  visibility: 'public' | 'private';
  defaultBranch: string;
  branches: string[];
  scopeSummary: string;
  hasExcessiveWriteScopes: boolean;
  hasGit?: boolean;
  gitUsername?: string | null;
  hostUrl?: string;
  warnings: string[];
}

export interface GitAccountVerificationResult {
  ok: boolean;
  provider: 'github' | 'gitlab';
  gitUsername: string;
  displayName: string | null;
  hostUrl: string;
  scopeSummary: string;
  hasExcessiveWriteScopes: boolean;
  warnings: string[];
}

export function parseGitRepositoryUrl(
  rawUrl: string,
  explicitProvider?: GitProvider
): ParsedGitUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Repository URL or local folder path is required.');
  }

  const looksLikeLocalPath =
    explicitProvider === 'local' ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    /^[a-zA-Z]:[\\/]/.test(trimmed);

  if (looksLikeLocalPath) {
    const resolved = path.resolve(trimmed);
    const repoName = path.basename(resolved) || 'local-folder';
    const owner = path.dirname(resolved);
    return {
      provider: 'local',
      owner,
      repoName,
      fullPath: resolved,
      apiBaseUrl: '',
      normalizedUrl: resolved,
    };
  }

  const cleanRemote = trimmed.replace(/\/+$/, '');

  let host = '';
  let pathPart = '';

  const sshMatch = cleanRemote.match(/^git@([^:]+):(.+?)(?:\.git)?$/i);
  if (sshMatch) {
    host = sshMatch[1].toLowerCase();
    pathPart = sshMatch[2].replace(/^\/+/, '');
  } else {
    let parsed: URL;
    try {
      parsed = new URL(
        cleanRemote.startsWith('http') ? cleanRemote : `https://${cleanRemote}`
      );
    } catch {
      throw new Error('Invalid Git repository URL format.');
    }
    host = parsed.hostname.toLowerCase();
    pathPart = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  }

  const segments = pathPart.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new Error('Repository URL must include owner/namespace and repository name.');
  }

  const invalidSegment = segments.some((s) => /[\s?#]/.test(s) || s === '.' || s === '..');
  if (invalidSegment) {
    throw new Error('Invalid characters in Git repository owner or name.');
  }

  const provider: GitProvider =
    explicitProvider || (host.includes('gitlab') ? 'gitlab' : 'github');

  if (provider === 'github') {
    if (host !== 'github.com' && !host.endsWith('.github.com')) {
      throw new Error(
        `Invalid GitHub repository host "${host}". Expected a github.com repository URL.`
      );
    }
    const owner = segments[0];
    const repoName = segments[1];
    return {
      provider: 'github',
      owner,
      repoName,
      fullPath: `${owner}/${repoName}`,
      apiBaseUrl: 'https://api.github.com',
      normalizedUrl: `https://github.com/${owner}/${repoName}`,
    };
  }

  if (host === 'github.com' || host.endsWith('.github.com')) {
    throw new Error(
      `Host "${host}" is a GitHub URL. Select GitHub as the provider or provide a valid GitLab URL.`
    );
  }
  if (!host.includes('.')) {
    throw new Error(`Invalid GitLab hostname "${host}".`);
  }

  const repoName = segments[segments.length - 1];
  const owner = segments.slice(0, -1).join('/');
  const settings = getRuntimeSettings();
  const baseHost = host === 'gitlab.com' ? 'https://gitlab.com' : `https://${host}`;
  const apiBaseUrl =
    host === 'gitlab.com' ? settings.gitlabBaseUrl || 'https://gitlab.com' : baseHost;

  return {
    provider: 'gitlab',
    owner,
    repoName,
    fullPath: `${owner}/${repoName}`,
    apiBaseUrl,
    normalizedUrl: `${baseHost}/${owner}/${repoName}`,
  };
}

export function parseUnifiedPatch(patch: string): {
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
} {
  if (!patch) {
    return { hunks: [], additions: 0, deletions: 0 };
  }

  const lines = patch.split('\n');
  const hunks: DiffHunk[] = [];
  let currentHunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  let additions = 0;
  let deletions = 0;

  for (const rawLine of lines) {
    const hunkMatch = rawLine.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
    if (hunkMatch) {
      if (currentHunk) hunks.push(currentHunk);
      oldLine = Number(hunkMatch[1]);
      const oldLines = hunkMatch[2] ? Number(hunkMatch[2]) : 1;
      newLine = Number(hunkMatch[3]);
      const newLines = hunkMatch[4] ? Number(hunkMatch[4]) : 1;
      currentHunk = {
        header: rawLine,
        oldStart: oldLine,
        oldLines,
        newStart: newLine,
        newLines,
        lines: [],
      };
      continue;
    }

    if (!currentHunk) continue;
    if (rawLine.startsWith('\\ No newline at end of file')) continue;

    let diffLine: DiffLine;
    if (rawLine.startsWith('+')) {
      additions += 1;
      diffLine = {
        type: 'add',
        oldLineNumber: null,
        newLineNumber: newLine,
        content: rawLine.slice(1),
      };
      newLine += 1;
    } else if (rawLine.startsWith('-')) {
      deletions += 1;
      diffLine = {
        type: 'del',
        oldLineNumber: oldLine,
        newLineNumber: null,
        content: rawLine.slice(1),
      };
      oldLine += 1;
    } else {
      diffLine = {
        type: 'context',
        oldLineNumber: oldLine,
        newLineNumber: newLine,
        content: rawLine.startsWith(' ') ? rawLine.slice(1) : rawLine,
      };
      oldLine += 1;
      newLine += 1;
    }
    currentHunk.lines.push(diffLine);
  }

  if (currentHunk) hunks.push(currentHunk);
  return { hunks, additions, deletions };
}

function buildGithubHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'CodeGuard-AI-Reviewer/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function buildGitlabHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'CodeGuard-AI-Reviewer/1.0',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 15000
): Promise<{ status: number; headers: Headers; data: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    const text = await res.text();
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { message: text };
    }
    if (!res.ok) {
      const msg =
        (parsed as { message?: string; error_description?: string; error?: string })?.message ||
        (parsed as { error_description?: string })?.error_description ||
        (parsed as { error?: string })?.error ||
        `HTTP ${res.status}`;
      throw new Error(`${msg} (HTTP ${res.status})`);
    }
    return { status: res.status, headers: res.headers, data: parsed as T };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveAuthenticatedGitUsername(params: {
  provider: 'github' | 'gitlab';
  apiBaseUrl: string;
  token: string;
}): Promise<{ gitUsername: string | null; displayName: string | null; scopesHeader: string }> {
  if (params.provider === 'github') {
    const headers = buildGithubHeaders(params.token);
    const resp = await fetchJsonWithTimeout<{ login?: string; name?: string | null }>(
      `${params.apiBaseUrl}/user`,
      headers
    );
    return {
      gitUsername: resp.data.login || null,
      displayName: resp.data.name || null,
      scopesHeader: resp.headers.get('x-oauth-scopes') || '',
    };
  }

  const headers = buildGitlabHeaders(params.token);
  const resp = await fetchJsonWithTimeout<{ username?: string; name?: string | null }>(
    `${params.apiBaseUrl}/api/v4/user`,
    headers
  );
  return {
    gitUsername: resp.data.username || null,
    displayName: resp.data.name || null,
    scopesHeader: '',
  };
}

export async function verifyGitAccountToken(params: {
  provider: 'github' | 'gitlab';
  token: string;
  hostUrl?: string;
}): Promise<GitAccountVerificationResult> {
  const token = params.token.trim();
  if (!token) {
    throw new Error('Access token / key is required to verify.');
  }
  const warnings: string[] = [];

  if (params.provider === 'github') {
    const hostUrl = 'https://github.com';
    const profile = await resolveAuthenticatedGitUsername({
      provider: 'github',
      apiBaseUrl: 'https://api.github.com',
      token,
    });
    const scopes = profile.scopesHeader
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const writeOrAdminScopes = scopes.filter((s) =>
      ['admin:org', 'delete_repo', 'admin:repo_hook', 'admin:public_key', 'write:org'].includes(s)
    );

    let scopeSummary = 'Read-Only Verified (Fine-Grained / GitHub App Token)';
    let hasExcessiveWriteScopes = false;
    if (writeOrAdminScopes.length > 0) {
      hasExcessiveWriteScopes = true;
      scopeSummary = `Warning: Excessive scopes (${scopes.join(', ')})`;
      warnings.push(
        `Token has administrative/write scopes (${writeOrAdminScopes.join(', ')}).`
      );
    } else if (scopes.length > 0) {
      scopeSummary = `Scopes: ${scopes.join(', ')}`;
      if (scopes.includes('repo')) {
        warnings.push(
          'Classic "repo" scope includes write access on GitHub (helpful for direct commits, optional for read-only scanning).'
        );
      }
    }

    return {
      ok: true,
      provider: 'github',
      gitUsername: profile.gitUsername || '',
      displayName: profile.displayName,
      hostUrl,
      scopeSummary,
      hasExcessiveWriteScopes,
      warnings,
    };
  }

  const hostUrl = (params.hostUrl || 'https://gitlab.com').trim().replace(/\/+$/, '') || 'https://gitlab.com';
  const normalizedHost =
    hostUrl.startsWith('http://') || hostUrl.startsWith('https://')
      ? hostUrl
      : `https://${hostUrl}`;
  const profile = await resolveAuthenticatedGitUsername({
    provider: 'gitlab',
    apiBaseUrl: normalizedHost,
    token,
  });

  let scopeSummary = 'GitLab Token Verified (read_repository / read_api)';
  let hasExcessiveWriteScopes = false;
  try {
    const tokenInfo = await fetchJsonWithTimeout<{ scopes?: string[] }>(
      `${normalizedHost}/api/v4/personal_access_tokens/self`,
      buildGitlabHeaders(token)
    );
    const scopes = tokenInfo.data.scopes || [];
    const forbidden = scopes.filter((s) =>
      ['api', 'write_repository', 'sudo', 'admin_mode'].includes(s)
    );
    if (forbidden.length > 0) {
      hasExcessiveWriteScopes = true;
      scopeSummary = `Scopes: ${scopes.join(', ')}`;
      warnings.push(
        `GitLab token includes write/admin scopes (${forbidden.join(', ')}).`
      );
    } else if (scopes.length > 0) {
      scopeSummary = `Read-Only Verified (${scopes.join(', ')})`;
    }
  } catch {
    // OAuth or restricted PATs may not allow /personal_access_tokens/self; /user already verified it
  }

  return {
    ok: true,
    provider: 'gitlab',
    gitUsername: profile.gitUsername || '',
    displayName: profile.displayName,
    hostUrl: normalizedHost,
    scopeSummary,
    hasExcessiveWriteScopes,
    warnings,
  };
}

export async function testRepositoryConnection(params: {
  url: string;
  provider?: GitProvider;
  token?: string | null;
}): Promise<ConnectionTestResult> {
  const parsed = parseGitRepositoryUrl(params.url, params.provider);
  const token = params.token?.trim() || null;
  const warnings: string[] = [];

  if (parsed.provider === 'local') {
    const info = await testLocalFolderConnection(parsed.normalizedUrl);
    return {
      ok: true,
      message: info.hasGit
        ? `Connected to local Git folder "${info.resolvedPath}"`
        : `Connected to local non-Git folder "${info.resolvedPath}" (${info.fileCount} files)`,
      visibility: 'private',
      defaultBranch: info.defaultBranch,
      branches: info.branches,
      scopeSummary: info.scopeSummary,
      hasExcessiveWriteScopes: false,
      hasGit: info.hasGit,
      warnings: info.hasGit
        ? []
        : [
            'No .git directory detected. CodeGuard AI will use filesystem snapshot diffs to track changes across scans.',
          ],
    };
  }

  if (parsed.provider === 'github') {
    const headers = buildGithubHeaders(token);
    const repoResp = await fetchJsonWithTimeout<{
      private: boolean;
      default_branch: string;
      permissions?: Record<string, boolean>;
    }>(`${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}`, headers);

    const scopesHeader = repoResp.headers.get('x-oauth-scopes') || '';
    const scopes = scopesHeader
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const writeOrAdminScopes = scopes.filter((s) =>
      ['admin:org', 'delete_repo', 'admin:repo_hook', 'admin:public_key', 'write:org'].includes(s)
    );

    let scopeSummary = 'Public Read-Only (No Token)';
    let hasExcessiveWriteScopes = false;

    if (token) {
      if (scopes.length === 0) {
        scopeSummary = 'Read-Only Verified (Fine-Grained / GitHub App Token)';
      } else if (writeOrAdminScopes.length > 0) {
        hasExcessiveWriteScopes = true;
        scopeSummary = `Warning: Excessive scopes detected (${scopes.join(', ')})`;
        warnings.push(
          `Token has administrative/write scopes (${writeOrAdminScopes.join(', ')}). Replace with a read-only Fine-Grained PAT (Contents: Read-only, Metadata: Read-only).`
        );
      } else {
        scopeSummary = `Scopes: ${scopes.join(', ')}`;
        if (scopes.includes('repo')) {
          warnings.push(
            'Classic "repo" scope includes write access on GitHub. For strict read-only access, prefer a Fine-Grained PAT with Contents: Read-only.'
          );
        }
      }
    }

    const branchesResp = await fetchJsonWithTimeout<Array<{ name: string }>>(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/branches?per_page=50`,
      headers
    );

    let gitUsername: string | null = null;
    if (token) {
      try {
        const identity = await resolveAuthenticatedGitUsername({
          provider: 'github',
          apiBaseUrl: parsed.apiBaseUrl,
          token,
        });
        gitUsername = identity.gitUsername;
      } catch {
        // Fine-grained PATs scoped only to a repo may not grant /user access
      }
    }

    return {
      ok: true,
      message: `Connected to GitHub repository ${parsed.fullPath}`,
      visibility: repoResp.data.private ? 'private' : 'public',
      defaultBranch: repoResp.data.default_branch || 'main',
      branches: branchesResp.data.map((b) => b.name),
      scopeSummary,
      hasExcessiveWriteScopes,
      gitUsername,
      hostUrl: 'https://github.com',
      warnings,
    };
  }

  // GitLab
  const encodedPath = encodeURIComponent(parsed.fullPath);
  const headers = buildGitlabHeaders(token);

  let scopeSummary = 'Public Read-Only (No Token)';
  let hasExcessiveWriteScopes = false;

  if (token) {
    try {
      const tokenInfo = await fetchJsonWithTimeout<{ scopes?: string[] }>(
        `${parsed.apiBaseUrl}/api/v4/personal_access_tokens/self`,
        headers
      );
      const scopes = tokenInfo.data.scopes || [];
      const forbidden = scopes.filter((s) => ['api', 'write_repository', 'sudo', 'admin_mode'].includes(s));
      if (forbidden.length > 0) {
        hasExcessiveWriteScopes = true;
        scopeSummary = `Excessive scopes (${scopes.join(', ')})`;
        warnings.push(
          `GitLab token includes write/admin scopes (${forbidden.join(', ')}). Please create a read-only token with ONLY "read_repository" and "read_api".`
        );
      } else {
        scopeSummary = `Read-Only Verified (${scopes.join(', ') || 'read_repository'})`;
      }
    } catch {
      scopeSummary = 'GitLab Token Attached (read_repository / read_api)';
    }
  }

  const projectResp = await fetchJsonWithTimeout<{
    visibility?: string;
    default_branch?: string;
  }>(`${parsed.apiBaseUrl}/api/v4/projects/${encodedPath}`, headers);

  const branchesResp = await fetchJsonWithTimeout<Array<{ name: string }>>(
    `${parsed.apiBaseUrl}/api/v4/projects/${encodedPath}/repository/branches?per_page=50`,
    headers
  );

  let gitUsername: string | null = null;
  if (token) {
    try {
      const identity = await resolveAuthenticatedGitUsername({
        provider: 'gitlab',
        apiBaseUrl: parsed.apiBaseUrl,
        token,
      });
      gitUsername = identity.gitUsername;
    } catch {
      // Token may restrict /user endpoint
    }
  }

  return {
    ok: true,
    message: `Connected to GitLab project ${parsed.fullPath}`,
    visibility: projectResp.data.visibility === 'public' ? 'public' : 'private',
    defaultBranch: projectResp.data.default_branch || 'main',
    branches: branchesResp.data.map((b) => b.name),
    scopeSummary,
    hasExcessiveWriteScopes,
    gitUsername,
    hostUrl: parsed.apiBaseUrl,
    warnings,
  };
}

export async function fetchRepositoryBranches(repo: RepositoryRecord): Promise<string[]> {
  if (repo.provider === 'local') {
    return fetchLocalBranches(repo);
  }
  const token = decryptSecret(repo.encryptedToken);
  const parsed = parseGitRepositoryUrl(repo.url, repo.provider);

  if (repo.provider === 'github') {
    const resp = await fetchJsonWithTimeout<Array<{ name: string }>>(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/branches?per_page=100`,
      buildGithubHeaders(token)
    );
    return resp.data.map((b) => b.name);
  }

  const encodedPath = encodeURIComponent(parsed.fullPath);
  const resp = await fetchJsonWithTimeout<Array<{ name: string }>>(
    `${parsed.apiBaseUrl}/api/v4/projects/${encodedPath}/repository/branches?per_page=100`,
    buildGitlabHeaders(token)
  );
  return resp.data.map((b) => b.name);
}

interface GitHubFileRaw {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

interface GitLabDiffRaw {
  old_path: string;
  new_path: string;
  new_file: boolean;
  renamed_file: boolean;
  deleted_file: boolean;
  diff: string;
}

function normalizeGithubFiles(rawFiles: GitHubFileRaw[]): DiffFile[] {
  return rawFiles.map((f) => {
    const patch = f.patch || '';
    const parsedPatch = parseUnifiedPatch(patch);
    const statusNormalized: DiffFile['status'] =
      f.status === 'added' || f.status === 'removed' || f.status === 'renamed'
        ? f.status
        : 'modified';
    return {
      filename: f.filename,
      previousFilename: f.previous_filename,
      status: statusNormalized,
      additions: f.additions ?? parsedPatch.additions,
      deletions: f.deletions ?? parsedPatch.deletions,
      patch,
      hunks: parsedPatch.hunks,
    };
  });
}

function normalizeGitlabDiffs(rawDiffs: GitLabDiffRaw[]): DiffFile[] {
  return rawDiffs.map((d) => {
    const parsedPatch = parseUnifiedPatch(d.diff || '');
    const status: DiffFile['status'] = d.new_file
      ? 'added'
      : d.deleted_file
      ? 'removed'
      : d.renamed_file
      ? 'renamed'
      : 'modified';
    return {
      filename: d.new_path || d.old_path,
      previousFilename: d.renamed_file ? d.old_path : undefined,
      status,
      additions: parsedPatch.additions,
      deletions: parsedPatch.deletions,
      patch: d.diff || '',
      hunks: parsedPatch.hunks,
    };
  });
}

function encodeGitRefPath(ref: string): string {
  return ref
    .trim()
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export async function fetchLatestCommitComparison(
  repo: RepositoryRecord,
  branchOverride?: string
): Promise<CommitComparisonData> {
  const branch = branchOverride || repo.selectedBranch || repo.defaultBranch || 'main';
  const token = decryptSecret(repo.encryptedToken);
  const parsed = parseGitRepositoryUrl(repo.url, repo.provider);

  if (repo.provider === 'github') {
    const headers = buildGithubHeaders(token);
    const commitsResp = await fetchJsonWithTimeout<
      Array<{
        sha: string;
        html_url: string;
        commit: {
          message: string;
          author: { name: string; email?: string; date: string };
        };
        parents: Array<{ sha: string }>;
      }>
    >(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/commits?sha=${encodeURIComponent(
        branch
      )}&per_page=1`,
      headers
    );

    const latest = commitsResp.data[0];
    if (!latest) {
      throw new Error(`No commits found on branch "${branch}".`);
    }

    const commitSha = latest.sha;
    const parentCommitSha = latest.parents?.[0]?.sha || null;

    let rawFiles: GitHubFileRaw[] = [];
    let compareUrl = latest.html_url;

    if (parentCommitSha) {
      const compareResp = await fetchJsonWithTimeout<{
        html_url?: string;
        files?: GitHubFileRaw[];
      }>(
        `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/compare/${parentCommitSha}...${commitSha}`,
        headers
      );
      rawFiles = compareResp.data.files || [];
      compareUrl = compareResp.data.html_url || latest.html_url;
    } else {
      const detailResp = await fetchJsonWithTimeout<{ files?: GitHubFileRaw[] }>(
        `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/commits/${commitSha}`,
        headers
      );
      rawFiles = detailResp.data.files || [];
    }

    const files = normalizeGithubFiles(rawFiles);
    const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
    const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);

    return {
      comparisonType: 'commit',
      branch,
      commitSha,
      parentCommitSha,
      commitMessage: latest.commit.message,
      commitAuthor: latest.commit.author?.name || 'Unknown',
      commitAuthorEmail: latest.commit.author?.email || null,
      committedAt: latest.commit.author?.date || new Date().toISOString(),
      compareUrl,
      files,
      totalAdditions,
      totalDeletions,
    };
  }

  // GitLab
  const encodedPath = encodeURIComponent(parsed.fullPath);
  const headers = buildGitlabHeaders(token);
  const commitsResp = await fetchJsonWithTimeout<
    Array<{
      id: string;
      message: string;
      author_name: string;
      author_email?: string;
      committed_date: string;
      parent_ids?: string[];
      web_url?: string;
    }>
  >(
    `${parsed.apiBaseUrl}/api/v4/projects/${encodedPath}/repository/commits?ref_name=${encodeURIComponent(
      branch
    )}&per_page=1`,
    headers
  );

  const latest = commitsResp.data[0];
  if (!latest) {
    throw new Error(`No commits found on GitLab branch "${branch}".`);
  }

  const commitSha = latest.id;
  const parentCommitSha = latest.parent_ids?.[0] || null;

  let rawDiffs: GitLabDiffRaw[] = [];
  let compareUrl = latest.web_url || `${parsed.normalizedUrl}/-/commit/${commitSha}`;

  if (parentCommitSha) {
    const compareResp = await fetchJsonWithTimeout<{
      diffs?: GitLabDiffRaw[];
      web_url?: string;
    }>(
      `${parsed.apiBaseUrl}/api/v4/projects/${encodedPath}/repository/compare?from=${parentCommitSha}&to=${commitSha}`,
      headers
    );
    rawDiffs = compareResp.data.diffs || [];
    if (compareResp.data.web_url) {
      compareUrl = compareResp.data.web_url;
    }
  } else {
    const diffResp = await fetchJsonWithTimeout<GitLabDiffRaw[]>(
      `${parsed.apiBaseUrl}/api/v4/projects/${encodedPath}/repository/commits/${commitSha}/diff`,
      headers
    );
    rawDiffs = diffResp.data || [];
  }

  const files = normalizeGitlabDiffs(rawDiffs);
  const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
  const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);

  return {
    comparisonType: 'commit',
    branch,
    commitSha,
    parentCommitSha,
    commitMessage: latest.message,
    commitAuthor: latest.author_name || 'Unknown',
    commitAuthorEmail: latest.author_email || null,
    committedAt: latest.committed_date || new Date().toISOString(),
    compareUrl,
    files,
    totalAdditions,
    totalDeletions,
  };
}

export async function fetchBranchComparison(
  repo: RepositoryRecord,
  baseBranch: string,
  targetBranch: string
): Promise<CommitComparisonData> {
  if (repo.provider === 'local') {
    return fetchLocalBranchComparison(repo, baseBranch, targetBranch);
  }
  const base = baseBranch.trim();
  const target = targetBranch.trim();
  if (!base || !target) {
    throw new Error('Both base branch and compare branch are required.');
  }
  if (base === target) {
    throw new Error('Base branch and compare branch must be different.');
  }

  const token = decryptSecret(repo.encryptedToken);
  const parsed = parseGitRepositoryUrl(repo.url, repo.provider);

  if (repo.provider === 'github') {
    const headers = buildGithubHeaders(token);
    const compareResp = await fetchJsonWithTimeout<{
      status?: 'ahead' | 'behind' | 'diverged' | 'identical';
      ahead_by?: number;
      behind_by?: number;
      total_commits?: number;
      html_url?: string;
      base_commit?: { sha: string };
      merge_base_commit?: { sha: string };
      commits?: Array<{
        sha: string;
        commit: {
          message: string;
          author: { name: string; email?: string; date: string };
        };
      }>;
      files?: GitHubFileRaw[];
    }>(
      `${parsed.apiBaseUrl}/repos/${parsed.owner}/${parsed.repoName}/compare/${encodeGitRefPath(
        base
      )}...${encodeGitRefPath(target)}`,
      headers
    );

    const rawCommits = compareResp.data.commits || [];
    const commits: BranchCommitSummary[] = rawCommits.map((c) => ({
      sha: c.sha,
      message: c.commit.message,
      author: c.commit.author?.name || 'Unknown',
      committedAt: c.commit.author?.date || new Date().toISOString(),
    }));

    const headCommit = rawCommits[rawCommits.length - 1];
    const files = normalizeGithubFiles(compareResp.data.files || []);
    const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
    const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);

    const headSha =
      headCommit?.sha ||
      compareResp.data.merge_base_commit?.sha ||
      compareResp.data.base_commit?.sha ||
      target;

    return {
      comparisonType: 'branch_diff',
      branch: `${base} → ${target}`,
      baseBranch: base,
      targetBranch: target,
      commitsCount: compareResp.data.total_commits ?? commits.length,
      commits,
      diffStatus: compareResp.data.status,
      aheadBy: compareResp.data.ahead_by,
      behindBy: compareResp.data.behind_by,
      commitSha: headSha,
      parentCommitSha:
        compareResp.data.merge_base_commit?.sha || compareResp.data.base_commit?.sha || null,
      commitMessage:
        commits.length > 0
          ? `Branch diff ${base} → ${target} (${commits.length} commit${commits.length === 1 ? '' : 's'})`
          : `Branch diff ${base} → ${target} (no new commits ahead)`,
      commitAuthor: headCommit?.commit.author?.name || 'Branch Comparison',
      commitAuthorEmail: headCommit?.commit.author?.email || null,
      committedAt: headCommit?.commit.author?.date || new Date().toISOString(),
      compareUrl:
        compareResp.data.html_url || `${parsed.normalizedUrl}/compare/${base}...${target}`,
      files,
      totalAdditions,
      totalDeletions,
    };
  }

  // GitLab branch comparison
  const encodedPath = encodeURIComponent(parsed.fullPath);
  const headers = buildGitlabHeaders(token);
  const compareResp = await fetchJsonWithTimeout<{
    commit?: {
      id: string;
      message: string;
      author_name: string;
      author_email?: string;
      committed_date: string;
    };
    commits?: Array<{
      id: string;
      message: string;
      author_name: string;
      author_email?: string;
      committed_date: string;
    }>;
    diffs?: GitLabDiffRaw[];
    compare_same_ref?: boolean;
    web_url?: string;
  }>(
    `${parsed.apiBaseUrl}/api/v4/projects/${encodedPath}/repository/compare?from=${encodeURIComponent(
      base
    )}&to=${encodeURIComponent(target)}`,
    headers
  );

  const rawCommits = compareResp.data.commits || [];
  const commits: BranchCommitSummary[] = rawCommits.map((c) => ({
    sha: c.id,
    message: c.message,
    author: c.author_name || 'Unknown',
    committedAt: c.committed_date || new Date().toISOString(),
  }));

  const files = normalizeGitlabDiffs(compareResp.data.diffs || []);
  const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
  const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);
  const headCommit = compareResp.data.commit || rawCommits[0];

  return {
    comparisonType: 'branch_diff',
    branch: `${base} → ${target}`,
    baseBranch: base,
    targetBranch: target,
    commitsCount: commits.length,
    commits,
    diffStatus: commits.length === 0 && files.length === 0 ? 'identical' : 'ahead',
    aheadBy: commits.length,
    commitSha: headCommit?.id || target,
    parentCommitSha: null,
    commitMessage:
      commits.length > 0
        ? `Branch diff ${base} → ${target} (${commits.length} commit${commits.length === 1 ? '' : 's'})`
        : `Branch diff ${base} → ${target} (no commits ahead)`,
    commitAuthor: headCommit?.author_name || 'Branch Comparison',
    commitAuthorEmail: headCommit?.author_email || null,
    committedAt: headCommit?.committed_date || new Date().toISOString(),
    compareUrl:
      compareResp.data.web_url ||
      `${parsed.normalizedUrl}/-/compare/${encodeURIComponent(base)}...${encodeURIComponent(target)}`,
    files,
    totalAdditions,
    totalDeletions,
  };
}

export function buildOAuthAuthorizeUrl(
  provider: GitProvider,
  state: string,
  gitlabCustomBaseUrl?: string,
  userId?: string | null
): string {
  const settings = getRuntimeSettings(userId);
  const redirectUri = `${envConfig.apiBaseUrl}/api/oauth/${provider}/callback`;

  if (provider === 'github') {
    if (!settings.githubClientId) {
      throw new Error('GitHub OAuth Client ID is not configured in Settings.');
    }
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', settings.githubClientId);
    url.searchParams.set('redirect_uri', redirectUri);
    // Minimum read-only OAuth scope (never request write/admin scopes)
    url.searchParams.set('scope', 'read:user');
    url.searchParams.set('state', state);
    return url.toString();
  }

  if (!settings.gitlabClientId) {
    throw new Error('GitLab OAuth Client ID is not configured in Settings.');
  }
  const baseUrl = (gitlabCustomBaseUrl || settings.gitlabBaseUrl || 'https://gitlab.com').replace(
    /\/+$/,
    ''
  );
  const url = new URL(`${baseUrl}/oauth/authorize`);
  url.searchParams.set('client_id', settings.gitlabClientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  // Minimum read-only GitLab scopes (never request write_repository or api)
  url.searchParams.set('scope', 'read_repository read_api');
  url.searchParams.set('state', state);
  return url.toString();
}

export async function exchangeOAuthCode(
  provider: GitProvider,
  code: string,
  userId?: string | null
): Promise<{
  accessToken: string;
  scopeSummary: string;
  gitUsername: string | null;
  hostUrl: string;
}> {
  const settings = getRuntimeSettings(userId);
  const redirectUri = `${envConfig.apiBaseUrl}/api/oauth/${provider}/callback`;

  if (provider === 'github') {
    const clientSecret = decryptSecret(settings.githubClientSecretEncrypted);
    if (!settings.githubClientId || !clientSecret) {
      throw new Error('GitHub OAuth credentials are missing.');
    }
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: settings.githubClientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
    });
    const data = (await res.json()) as {
      access_token?: string;
      scope?: string;
      error_description?: string;
    };
    if (!data.access_token) {
      throw new Error(data.error_description || 'GitHub OAuth token exchange failed.');
    }
    let gitUsername: string | null = null;
    try {
      const identity = await resolveAuthenticatedGitUsername({
        provider: 'github',
        apiBaseUrl: 'https://api.github.com',
        token: data.access_token,
      });
      gitUsername = identity.gitUsername;
    } catch {
      // Optional identity lookup
    }
    return {
      accessToken: data.access_token,
      scopeSummary: `OAuth Read-Only (${data.scope || 'read:user'})`,
      gitUsername,
      hostUrl: 'https://github.com',
    };
  }

  const clientSecret = decryptSecret(settings.gitlabClientSecretEncrypted);
  if (!settings.gitlabClientId || !clientSecret) {
    throw new Error('GitLab OAuth credentials are missing.');
  }
  const baseUrl = (settings.gitlabBaseUrl || 'https://gitlab.com').replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/oauth/token`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: settings.gitlabClientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
  });
  const data = (await res.json()) as {
    access_token?: string;
    scope?: string;
    error_description?: string;
  };
  if (!data.access_token) {
    throw new Error(data.error_description || 'GitLab OAuth token exchange failed.');
  }
  let gitUsername: string | null = null;
  try {
    const identity = await resolveAuthenticatedGitUsername({
      provider: 'gitlab',
      apiBaseUrl: baseUrl,
      token: data.access_token,
    });
    gitUsername = identity.gitUsername;
  } catch {
    // Optional identity lookup
  }
  return {
    accessToken: data.access_token,
    scopeSummary: `OAuth Read-Only (${data.scope || 'read_repository read_api'})`,
    gitUsername,
    hostUrl: baseUrl,
  };
}

export function verifyGithubWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected =
    'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
