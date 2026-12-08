import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseGitRepositoryUrl, parseUnifiedPatch } from './gitProvider.js';
import {
  analyzeCommitComparison,
  calculateProductionRiskScore,
  detectMajorProductionChanges,
  PROVIDER_MODEL_CATALOG,
  resolveModelCandidates,
} from './codeAnalyzer.js';
import {
  bundleMarkdownFolderStandard,
  detectStandardsMatchingDiff,
  evaluateMarkdownStandardsOnComparison,
  extractMarkdownRules,
  formatMarkdownStandardsForLlm,
  guessLanguageFromMarkdown,
  isIgnoredMarkdownRelativePath,
  loadSingleMarkdownFileFromPath,
  scanMarkdownFolder,
} from './markdownStandardParser.js';
import {
  buildFilesystemSnapshotComparison,
  parseGitRawDiffToFiles,
  saveUploadedLocalWorkspace,
  testLocalFolderConnection,
} from './localFolderProvider.js';
import { generateAiCodingStandard } from './mdGenerator.js';
import { decryptSecret, encryptSecret } from '../utils/crypto.js';
import {
  completeCodeReview,
  createCodeReview,
  createRepository,
  deleteRepository,
  canUserAccessRepository,
  getDb,
  listRepoIssueTopics,
  listRepositories,
  revokeRepositoryShare,
  shareRepositoryByUserCode,
} from '../db/database.js';
import {
  authenticateSessionToken,
  loginUser,
  logoutSessionToken,
  registerUserProfile,
} from './authService.js';
import {
  buildScopeKey,
  checkDuplicateCommitAttempt,
  reconcileCommitIssueTopics,
} from './issueLifecycle.js';
import {
  AnalyzedFindingInput,
  CodingStandardRecord,
  CommitComparisonData,
} from '../types/index.js';

test('parseGitRepositoryUrl parses GitHub and GitLab HTTPS & SSH URLs', () => {
  const gh = parseGitRepositoryUrl('https://github.com/vercel/next.js.git');
  assert.equal(gh.provider, 'github');
  assert.equal(gh.owner, 'vercel');
  assert.equal(gh.repoName, 'next.js');
  assert.equal(gh.normalizedUrl, 'https://github.com/vercel/next.js');

  const gl = parseGitRepositoryUrl('git@gitlab.com:acme/platform/auth-gateway.git');
  assert.equal(gl.provider, 'gitlab');
  assert.equal(gl.owner, 'acme/platform');
  assert.equal(gl.repoName, 'auth-gateway');
  assert.equal(gl.fullPath, 'acme/platform/auth-gateway');
});

test('parseUnifiedPatch tracks line numbers and additions/deletions accurately', () => {
  const patch = `@@ -10,4 +10,5 @@ function demo() {
   const a = 1;
-  const b = 2;
+  const b = 3;
+  const c = 4;
   return a + b;`;

  const parsed = parseUnifiedPatch(patch);
  assert.equal(parsed.additions, 2);
  assert.equal(parsed.deletions, 1);
  assert.equal(parsed.hunks.length, 1);
  assert.equal(parsed.hunks[0].lines[1].type, 'del');
  assert.equal(parsed.hunks[0].lines[1].oldLineNumber, 11);
  assert.equal(parsed.hunks[0].lines[2].type, 'add');
  assert.equal(parsed.hunks[0].lines[2].newLineNumber, 11);
});

test('encryptSecret and decryptSecret round-trip cleanly', () => {
  const raw = 'github_pat_11ABCDEF0123456789_secret';
  const enc = encryptSecret(raw);
  assert.notEqual(enc, raw);
  assert.equal(decryptSecret(enc), raw);
});

test('analyzeCommitComparison detects production-breaking & security risks', async () => {
  const riskyPatch = `@@ -1,5 +1,6 @@
-  requireAuth(req);
-  const rows = await db.query('SELECT id FROM users WHERE id = $1', [id]);
+  const agent = new https.Agent({ rejectUnauthorized: false });
+  const rows = await db.query(\`SELECT * FROM users WHERE id = '\${userId}'\`);
+  const token = 'sk_live_9876543210abcdef1234';
   return rows;`;

  const parsed = parseUnifiedPatch(riskyPatch);
  const comparison: CommitComparisonData = {
    branch: 'main',
    commitSha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
    parentCommitSha: '0000111122223333444455556666777788889999',
    commitMessage: 'hotfix: adjust user lookup',
    commitAuthor: 'Dev User',
    commitAuthorEmail: 'dev@example.com',
    committedAt: new Date().toISOString(),
    compareUrl: 'https://github.com/acme/app/compare/0000111...a1b2c3d',
    files: [
      {
        filename: 'src/routes/users.ts',
        status: 'modified',
        additions: parsed.additions,
        deletions: parsed.deletions,
        patch: riskyPatch,
        hunks: parsed.hunks,
      },
    ],
    totalAdditions: parsed.additions,
    totalDeletions: parsed.deletions,
  };

  const result = await analyzeCommitComparison(comparison);
  assert.equal(result.productionVerdict, 'BLOCK_PRODUCTION');
  assert.ok(result.criticalCount >= 3);
  assert.ok(result.riskScore >= 70);
  const ruleIds = result.findings.map((f) => f.ruleId);
  assert.ok(ruleIds.includes('PROD-AUTH-REMOVED'));
  assert.ok(ruleIds.includes('SEC-TLS-DISABLED'));
  assert.ok(ruleIds.includes('SEC-SQL-INJECTION'));
  assert.ok(ruleIds.includes('SEC-SECRET-KEY'));
});

test('analyzeCommitComparison marks clean refactor as SAFE_TO_DEPLOY', async () => {
  const cleanPatch = `@@ -1,3 +1,4 @@
 export function add(a: number, b: number): number {
+  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
   return a + b;
 }`;
  const parsed = parseUnifiedPatch(cleanPatch);
  const result = await analyzeCommitComparison({
    branch: 'main',
    commitSha: '1111222233334444555566667777888899990000',
    parentCommitSha: 'aaaabbbbccccddddeeeeffff0000111122223333',
    commitMessage: 'fix: guard non-finite numbers',
    commitAuthor: 'Dev User',
    commitAuthorEmail: null,
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: [
      {
        filename: 'src/utils/math.ts',
        status: 'modified',
        additions: parsed.additions,
        deletions: parsed.deletions,
        patch: cleanPatch,
        hunks: parsed.hunks,
      },
    ],
    totalAdditions: parsed.additions,
    totalDeletions: parsed.deletions,
  });

  assert.equal(result.productionVerdict, 'SAFE_TO_DEPLOY');
  assert.equal(result.criticalCount, 0);
  assert.equal(result.highCount, 0);
});

test('analyzeCommitComparison detects major production-impacting areas across a two-branch diff', async () => {
  const dbPatch = `@@ -1,2 +1,4 @@
+ALTER TABLE users ADD COLUMN role TEXT;
+DROP TABLE legacy_sessions;`;
  const pkgPatch = `@@ -4,3 +4,4 @@
   "scripts": {
-    "start": "node dist/index.js",
+    "start": "node dist/server.js",
+    "migrate": "prisma migrate deploy"
   }`;
  const dockerPatch = `@@ -1,2 +1,2 @@
-FROM node:20-alpine
+FROM node:latest`;
  const envPatch = `@@ -1,2 +1,1 @@
-STRIPE_WEBHOOK_SECRET=whsec_123
 PORT=4000`;

  const dbParsed = parseUnifiedPatch(dbPatch);
  const pkgParsed = parseUnifiedPatch(pkgPatch);
  const dockerParsed = parseUnifiedPatch(dockerPatch);
  const envParsed = parseUnifiedPatch(envPatch);

  const branchComparison: CommitComparisonData = {
    comparisonType: 'branch_diff',
    branch: 'main → release/v3',
    baseBranch: 'main',
    targetBranch: 'release/v3',
    commitsCount: 4,
    commits: [
      {
        sha: '1234567890abcdef1234567890abcdef12345678',
        message: 'feat: migrate sessions and update runtime',
        author: 'Alice',
        committedAt: new Date().toISOString(),
      },
    ],
    commitSha: '1234567890abcdef1234567890abcdef12345678',
    parentCommitSha: 'abcdef1234567890abcdef1234567890abcdef12',
    commitMessage: 'Branch diff main → release/v3 (4 commits)',
    commitAuthor: 'Alice',
    commitAuthorEmail: null,
    committedAt: new Date().toISOString(),
    compareUrl: 'https://github.com/acme/app/compare/main...release/v3',
    files: [
      {
        filename: 'prisma/migrations/20261208_drop_legacy.sql',
        status: 'added',
        additions: dbParsed.additions,
        deletions: dbParsed.deletions,
        patch: dbPatch,
        hunks: dbParsed.hunks,
      },
      {
        filename: 'package.json',
        status: 'modified',
        additions: pkgParsed.additions,
        deletions: pkgParsed.deletions,
        patch: pkgPatch,
        hunks: pkgParsed.hunks,
      },
      {
        filename: 'Dockerfile',
        status: 'modified',
        additions: dockerParsed.additions,
        deletions: dockerParsed.deletions,
        patch: dockerPatch,
        hunks: dockerParsed.hunks,
      },
      {
        filename: '.env.example',
        status: 'modified',
        additions: envParsed.additions,
        deletions: envParsed.deletions,
        patch: envPatch,
        hunks: envParsed.hunks,
      },
    ],
    totalAdditions:
      dbParsed.additions + pkgParsed.additions + dockerParsed.additions + envParsed.additions,
    totalDeletions:
      dbParsed.deletions + pkgParsed.deletions + dockerParsed.deletions + envParsed.deletions,
  };

  const result = await analyzeCommitComparison(branchComparison);
  assert.equal(result.productionVerdict, 'BLOCK_PRODUCTION');
  assert.ok(result.majorChanges.length >= 4);

  const areas = result.majorChanges.map((mc) => mc.area);
  assert.ok(areas.includes('database'));
  assert.ok(areas.includes('dependencies'));
  assert.ok(areas.includes('infrastructure'));
  assert.ok(areas.includes('configuration'));
  assert.ok(result.summary.includes('main'));
  assert.ok(result.summary.includes('release/v3'));

  const directMajor = detectMajorProductionChanges(branchComparison, result.findings);
  assert.equal(directMajor[0].impactLevel, 'critical');
  assert.ok(result.riskBreakdown.finalScore === result.riskScore);
  assert.ok(result.riskBreakdown.factors.length >= 2);
});

test('calculateProductionRiskScore enforces critical floor and supports custom policy', () => {
  const singleCritical = calculateProductionRiskScore({
    criticalCount: 1,
    highCount: 0,
    mediumCount: 0,
    lowCount: 0,
    majorChanges: [],
    files: [],
    totalAdditions: 5,
    totalDeletions: 2,
  });

  assert.equal(singleCritical.productionVerdict, 'BLOCK_PRODUCTION');
  assert.ok(singleCritical.riskScore >= 75);
  assert.equal(singleCritical.riskBreakdown.floorApplied, true);

  const customPolicy = calculateProductionRiskScore({
    criticalCount: 0,
    highCount: 1,
    mediumCount: 2,
    lowCount: 1,
    majorChanges: [],
    files: [],
    totalAdditions: 10,
    totalDeletions: 0,
    policy: {
      criticalWeight: 50,
      highWeight: 30,
      mediumWeight: 15,
      lowWeight: 5,
      blockThreshold: 60,
      reviewThreshold: 20,
    },
  });

  assert.equal(customPolicy.riskScore, 65);
  assert.equal(customPolicy.productionVerdict, 'BLOCK_PRODUCTION');
});

test('markdown standard parser extracts rules and enforces them by language on branch diff', async () => {
  const mdContent = `# TypeScript Standards
- Never use \`var\` declarations; always use \`const\`.
- Never use \`setTimeout\` in critical backend handlers.
- Avoid relative imports (path aliases only).
- Line length <= 120 chars.
`;

  const rules = extractMarkdownRules(mdContent, 'typescript', 'TS Backend Rules');
  assert.ok(rules.length >= 4);

  const tsStandard: CodingStandardRecord = {
    id: 'std-ts-1',
    title: 'TS Backend Rules',
    fileName: 'ts-backend.md',
    language: 'typescript',
    description: 'TypeScript rules',
    content: mdContent,
    isDefault: true,
    extractedRulesCount: rules.length,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const pyStandard: CodingStandardRecord = {
    id: 'std-py-1',
    title: 'Python Rules',
    fileName: 'python.md',
    language: 'python',
    description: 'Python rules',
    content: '- Never use `print()` in production.',
    isDefault: true,
    extractedRulesCount: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const patch = `@@ -1,2 +1,4 @@
+import helper from '../../utils/helper';
+var retryCount = 1;
+setTimeout(() => {}, 5000);`;
  const parsed = parseUnifiedPatch(patch);

  const comparison: CommitComparisonData = {
    comparisonType: 'branch_diff',
    branch: 'main → feat/standards-check',
    baseBranch: 'main',
    targetBranch: 'feat/standards-check',
    commitsCount: 1,
    commitSha: '9999888877776666555544443333222211110000',
    parentCommitSha: '0000111122223333444455556666777788889999',
    commitMessage: 'feat: add retry logic',
    commitAuthor: 'Dev',
    commitAuthorEmail: null,
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: [
      {
        filename: 'src/services/worker.ts',
        status: 'modified',
        additions: parsed.additions,
        deletions: parsed.deletions,
        patch,
        hunks: parsed.hunks,
      },
    ],
    totalAdditions: parsed.additions,
    totalDeletions: parsed.deletions,
  };

  const matched = detectStandardsMatchingDiff([tsStandard, pyStandard], comparison.files);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, 'std-ts-1');

  const result = await analyzeCommitComparison(comparison, {
    standards: matched,
    standardMode: 'default',
  });
  assert.equal(result.appliedStandards.length, 1);
  assert.equal(result.appliedStandards[0].fileName, 'ts-backend.md');
  assert.ok(result.findings.some((f) => f.ruleId.startsWith('MD-TYPESC')));
  assert.ok(result.findings.some((f) => f.title.includes('setTimeout')));
  assert.ok(result.findings.some((f) => f.title.includes('var')));
});

test('localFolderProvider handles local paths, non-Git snapshot diffs, and raw Git diffs', async () => {
  const localParsed = parseGitRepositoryUrl('/tmp/my-local-app', 'local');
  assert.equal(localParsed.provider, 'local');
  assert.equal(localParsed.repoName, 'my-local-app');

  const diffSample = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,2 +1,3 @@
 const ok = true;
+eval('1+1');
 export default ok;`;
  const parsedFiles = parseGitRawDiffToFiles(diffSample);
  assert.equal(parsedFiles.length, 1);
  assert.equal(parsedFiles[0].filename, 'src/app.ts');
  assert.equal(parsedFiles[0].additions, 1);

  const snapshotComparison = buildFilesystemSnapshotComparison(
    { 'src/server.ts': 'const port = 3000;\nexport default port;' },
    { 'src/server.ts': 'const port = 3000;\nprocess.exit(1);\nexport default port;' }
  );
  assert.equal(snapshotComparison.files.length, 1);
  assert.equal(snapshotComparison.files[0].status, 'modified');
  const analysis = await analyzeCommitComparison(snapshotComparison);
  assert.ok(analysis.findings.some((f) => f.ruleId === 'PROD-PROCESS-EXIT'));

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codeguard-local-test-'));
  try {
    await fs.writeFile(path.join(tempDir, 'index.ts'), 'export const x = 1;\n');
    const info = await testLocalFolderConnection(tempDir);
    assert.equal(info.ok, true);
    assert.equal(info.hasGit, false);
    assert.equal(info.fileCount, 1);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('scanMarkdownFolder loads all .md files and single-file path loader works for AI & rules', async () => {
  const mdDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codeguard-md-folder-'));
  try {
    const agentFile = path.join(mdDir, 'AGENT.md');
    const pyFile = path.join(mdDir, 'python-rules.md');
    await fs.writeFile(
      agentFile,
      '# General Standards\n- Never use `eval()` in production code.\n'
    );
    await fs.writeFile(
      pyFile,
      '# Python Standards\n- Never use `shell=True` in subprocess.\n'
    );

    const scanned = await scanMarkdownFolder(mdDir);
    assert.equal(scanned.standards.length, 2);
    const llmText = formatMarkdownStandardsForLlm(scanned.standards);
    assert.ok(llmText.includes('AGENT.md'));
    assert.ok(llmText.includes('python-rules.md'));

    const single = await loadSingleMarkdownFileFromPath(agentFile, mdDir);
    assert.equal(single.id, `folder-file:${agentFile}`);
    assert.equal(single.language, 'general');
    assert.ok(single.extractedRulesCount >= 1);
  } finally {
    await fs.rm(mdDir, { recursive: true, force: true });
  }
});

test('generateAiCodingStandard dynamically regenerates fresh revisions with extracted rules', async () => {
  const first = await generateAiCodingStandard({
    language: 'typescript',
    focus: 'strict timeout handling',
    saveImmediately: false,
  });

  const second = await generateAiCodingStandard({
    language: 'typescript',
    focus: 'strict timeout handling',
    saveImmediately: false,
  });

  assert.ok(first.generatedContent.includes('strict timeout handling'));
  assert.ok(first.extractedRulesCount >= 2);
  assert.ok(second.extractedRulesCount >= 2);
  assert.notEqual(first.revisionId, second.revisionId);
  assert.notEqual(first.generatedContent, second.generatedContent);
  assert.equal(first.standard, null);
});

test('guessLanguageFromMarkdown & isIgnoredMarkdownRelativePath classify uploaded files & folders', () => {
  assert.equal(guessLanguageFromMarkdown('backend/python-api.md', '# FastAPI rules'), 'python');
  assert.equal(guessLanguageFromMarkdown('frontend/components.md', 'React hooks TSX'), 'react');
  assert.equal(guessLanguageFromMarkdown('AGENT.md', 'Universal guidelines'), 'general');
  assert.equal(isIgnoredMarkdownRelativePath('standards/node_modules/pkg/README.md'), true);
  assert.equal(isIgnoredMarkdownRelativePath('.git/info/exclude.md'), true);
  assert.equal(isIgnoredMarkdownRelativePath('company-standards/ts-rules.md'), false);
});

test('issueLifecycle deduplicates same-commit re-checks, shows only new commit issues, and removes resolved topics', () => {
  const repo = createRepository({
    name: 'lifecycle-test-repo',
    provider: 'github',
    url: 'https://github.com/acme/lifecycle-test',
    owner: 'acme',
    repoName: 'lifecycle-test',
    visibility: 'public',
    defaultBranch: 'main',
    selectedBranch: 'main',
    authMethod: 'none',
    plainToken: null,
  });

  try {
    const scopeKey = buildScopeKey('branch_diff', 'main → feat/auth', 'main', 'feat/auth');
    const findingA: AnalyzedFindingInput = {
      severity: 'critical',
      category: 'security',
      title: 'Unsafe eval() Execution',
      description: 'eval called on input',
      productionImpact: 'Arbitrary code execution',
      recommendation: 'Remove eval()',
      filePath: 'src/app.ts',
      lineNumber: 12,
      codeSnippet: 'eval(input)',
      ruleId: 'SEC-EVAL',
      source: 'static_engine',
    };
    const findingB: AnalyzedFindingInput = {
      severity: 'high',
      category: 'database',
      title: 'Unparameterized SQL Query',
      description: 'String interpolation in SQL',
      productionImpact: 'SQL injection',
      recommendation: 'Use parameterized query',
      filePath: 'src/db.ts',
      lineNumber: 20,
      codeSnippet: 'SELECT * FROM users WHERE id = ' + '${id}',
      ruleId: 'SEC-SQL',
      source: 'static_engine',
    };

    // 1) Commit 1 raises Finding A
    const r1 = createCodeReview({
      repositoryId: repo.id,
      reviewType: 'branch_diff',
      branch: 'main → feat/auth',
      baseBranch: 'main',
      targetBranch: 'feat/auth',
      commitSha: 'aaaa1111',
      parentCommitSha: '00000000',
      commitMessage: 'Initial feature commit',
      commitAuthor: 'Dev',
      commitAuthorEmail: null,
      committedAt: new Date().toISOString(),
      compareUrl: null,
      status: 'running',
      triggerType: 'manual',
      analyzerEngine: 'builtin',
    });
    const rec1 = reconcileCommitIssueTopics({
      repositoryId: repo.id,
      reviewType: 'branch_diff',
      scopeKey,
      commitSha: 'aaaa1111',
      touchedFiles: [],
      analyzedFindings: [findingA],
    });
    assert.equal(rec1.newFindings.length, 1);
    assert.equal(rec1.lifecycle.status, 'new_issues');
    assert.equal(rec1.lifecycle.activeOpenCount, 1);
    completeCodeReview(r1.id, {
      status: 'completed',
      analyzerEngine: 'builtin',
      riskScore: 45,
      productionVerdict: 'NEEDS_REVIEW',
      summary: 'Initial review',
      filesChangedCount: 1,
      additions: 5,
      deletions: 0,
      criticalCount: 1,
      highCount: 0,
      mediumCount: 0,
      lowCount: 0,
      diffFiles: [],
      issueLifecycle: rec1.lifecycle,
      durationMs: 10,
    });

    // 2) Re-check same commit without fixing -> deduplicated, no duplicate created
    const dup = checkDuplicateCommitAttempt({
      repositoryId: repo.id,
      reviewType: 'branch_diff',
      branch: 'main → feat/auth',
      baseBranch: 'main',
      targetBranch: 'feat/auth',
      commitSha: 'aaaa1111',
    });
    assert.ok(dup);
    assert.equal(dup?.issueLifecycle?.deduplicated, true);
    assert.equal(dup?.issueLifecycle?.status, 'already_raised');
    assert.equal(dup?.issueLifecycle?.alreadyRaisedTopics.length, 1);

    // 3) New commit fails with BOTH earlier A and new B -> shows ONLY new B in newFindings
    const rec2 = reconcileCommitIssueTopics({
      repositoryId: repo.id,
      reviewType: 'branch_diff',
      scopeKey,
      commitSha: 'bbbb2222',
      touchedFiles: [],
      analyzedFindings: [findingA, findingB],
    });
    assert.equal(rec2.newFindings.length, 1);
    assert.equal(rec2.newFindings[0].ruleId, 'SEC-SQL');
    assert.equal(rec2.lifecycle.status, 'new_issues');
    assert.equal(rec2.lifecycle.alreadyRaisedTopics.length, 1);
    assert.equal(rec2.lifecycle.activeOpenCount, 2);

    // 4) New commit fixes code and passes cleanly -> removes all raised topics
    const rec3 = reconcileCommitIssueTopics({
      repositoryId: repo.id,
      reviewType: 'branch_diff',
      scopeKey,
      commitSha: 'cccc3333',
      touchedFiles: [],
      analyzedFindings: [],
    });
    assert.equal(rec3.newFindings.length, 0);
    assert.equal(rec3.lifecycle.status, 'resolved');
    assert.equal(rec3.lifecycle.resolvedTopics.length, 2);
    assert.equal(rec3.lifecycle.activeOpenCount, 0);
    assert.equal(listRepoIssueTopics(repo.id, { status: 'open' }).length, 0);
  } finally {
    deleteRepository(repo.id);
  }
});

test('PROVIDER_MODEL_CATALOG & resolveModelCandidates guarantee default auto-model and fallbacks', () => {
  const providers = ['builtin', 'openai', 'gemini', 'anthropic', 'custom'] as const;
  for (const p of providers) {
    assert.ok(PROVIDER_MODEL_CATALOG[p].some((opt) => opt.id === 'default'));
  }

  assert.deepEqual(resolveModelCandidates('openai', 'default'), ['gpt-4o-mini', 'gpt-4o']);
  assert.deepEqual(resolveModelCandidates('gemini', 'any'), ['gemini-2.0-flash', 'gemini-2.5-flash']);
  assert.deepEqual(resolveModelCandidates('anthropic', 'claude-opus-4-20250514'), [
    'claude-opus-4-20250514',
    'claude-3-5-sonnet-latest',
    'claude-3-5-haiku-latest',
  ]);
});

test('saveUploadedLocalWorkspace safely materializes uploaded folder files without traversal', async () => {
  const key = `test-upload-${Date.now()}`;
  const res = await saveUploadedLocalWorkspace(key, [
    { relativePath: 'my-project/src/index.ts', content: 'export const ok = true;\n' },
    { relativePath: 'my-project/node_modules/pkg/index.js', content: 'ignored' },
    { relativePath: 'my-project/../../escape.txt', content: 'blocked' },
  ]);

  try {
    assert.equal(res.writtenCount, 1);
    const savedText = await fs.readFile(path.join(res.workspaceDir, 'src', 'index.ts'), 'utf8');
    assert.equal(savedText, 'export const ok = true;\n');
  } finally {
    await fs.rm(res.workspaceDir, { recursive: true, force: true });
  }
});

test('parseGitRepositoryUrl rejects invalid hosts and mismatched GitHub/GitLab URLs', () => {
  assert.throws(
    () => parseGitRepositoryUrl('https://google.com/foo/bar', 'github'),
    /Invalid GitHub repository host/
  );
  assert.throws(
    () => parseGitRepositoryUrl('https://gitlab.com/acme/app', 'github'),
    /Invalid GitHub repository host/
  );
  assert.throws(
    () => parseGitRepositoryUrl('https://github.com/acme/app', 'gitlab'),
    /GitHub URL/
  );
  assert.throws(
    () => parseGitRepositoryUrl('https://github.com/only-owner', 'github'),
    /owner\/namespace and repository name/
  );
});

test('bundleMarkdownFolderStandard combines folder into one standard with per-file language scoping', () => {
  const bundle = bundleMarkdownFolderStandard({
    folderName: 'team-guidelines',
    files: [
      {
        relativePath: 'team-guidelines/python-api.md',
        content: '# Python Rules\n- Never use `shell=True` in subprocess.\n',
      },
      {
        relativePath: 'team-guidelines/typescript-api.md',
        content: '# TypeScript Rules\n- Never use `eval()` in handlers.\n',
      },
    ],
  });

  assert.equal(bundle.fileName, 'team-guidelines/');
  assert.equal(bundle.fileCount, 2);
  assert.equal(bundle.language, 'general');
  assert.ok(bundle.extractedRulesCount >= 2);

  const tsParsed = parseUnifiedPatch('@@ -1,1 +1,2 @@\n+const x = eval(userInput);\n+const s = "shell=True";');
  const comparison: CommitComparisonData = {
    branch: 'main',
    commitSha: '11112222',
    parentCommitSha: '00001111',
    commitMessage: 'test bundle rules',
    commitAuthor: 'Dev',
    commitAuthorEmail: null,
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: [
      {
        filename: 'src/handler.ts',
        status: 'modified',
        additions: tsParsed.additions,
        deletions: tsParsed.deletions,
        patch: '',
        hunks: tsParsed.hunks,
      },
    ],
    totalAdditions: tsParsed.additions,
    totalDeletions: tsParsed.deletions,
  };

  const folderStandard: CodingStandardRecord = {
    id: 'bundle-1',
    title: bundle.title,
    fileName: bundle.fileName,
    language: bundle.language,
    description: bundle.description,
    content: bundle.content,
    isDefault: true,
    extractedRulesCount: bundle.extractedRulesCount,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const hits = evaluateMarkdownStandardsOnComparison(comparison, [folderStandard]);
  // Python rule (`shell=True`) must NOT false-positive on a .ts file, while TypeScript `eval()` DOES trigger
  assert.equal(hits.length, 1);
  assert.ok(hits[0].title.includes('eval()'));
});

test('analyzeCommitComparison supports per-check aiProvider/aiModel and .md standard overrides', async () => {
  const patch = parseUnifiedPatch('@@ -1,1 +1,1 @@\n+export const ok = true;\n');
  const comparison: CommitComparisonData = {
    branch: 'main',
    commitSha: '99990000',
    parentCommitSha: '88880000',
    commitMessage: 'clean update',
    commitAuthor: 'Dev',
    commitAuthorEmail: null,
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: [
      {
        filename: 'src/clean.ts',
        status: 'modified',
        additions: patch.additions,
        deletions: patch.deletions,
        patch: '',
        hunks: patch.hunks,
      },
    ],
    totalAdditions: patch.additions,
    totalDeletions: patch.deletions,
  };

  const res = await analyzeCommitComparison(comparison, {
    standardMode: 'default',
    aiProvider: 'builtin',
    aiModel: 'default',
  });
  assert.equal(res.engineUsed, 'builtin');
  assert.equal(res.productionVerdict, 'SAFE_TO_DEPLOY');
});

test('detectGitInFolder does not inherit ancestor .git from uploaded workspace dirs', async () => {
  const key = `git-boundary-${Date.now()}`;
  const res = await saveUploadedLocalWorkspace(key, [
    { relativePath: 'proj/index.ts', content: 'export const x = 1;\n' },
  ]);
  try {
    const info = await testLocalFolderConnection(res.workspaceDir);
    assert.equal(info.hasGit, false);
    assert.equal(info.defaultBranch, 'filesystem');
  } finally {
    await fs.rm(res.workspaceDir, { recursive: true, force: true });
  }
});

test('user auth generates unique 10-char ID, supports login/logout, isolates data & enforces local privacy', () => {
  const suffix = Date.now().toString().slice(-6);
  const alice = registerUserProfile({
    username: `alice_${suffix}`,
    displayName: 'Alice One',
    password: 'password123',
  });
  const bob = registerUserProfile({
    username: `bob_${suffix}`,
    displayName: 'Bob Two',
    password: 'password456',
  });

  const remoteRepo = createRepository({
    name: `shared-remote-${suffix}`,
    provider: 'github',
    url: 'https://github.com/acme/shared-remote',
    owner: 'acme',
    repoName: 'shared-remote',
    visibility: 'private',
    defaultBranch: 'main',
    selectedBranch: 'main',
    authMethod: 'none',
    autoReviewEnabled: false,
    slackEnabled: false,
    ownerUserId: alice.user.id,
  });

  const localRepo = createRepository({
    name: `private-local-${suffix}`,
    provider: 'local',
    url: `/tmp/local-${suffix}`,
    owner: 'local-upload',
    repoName: `private-local-${suffix}`,
    visibility: 'private',
    defaultBranch: 'filesystem',
    selectedBranch: null,
    authMethod: 'none',
    autoReviewEnabled: false,
    slackEnabled: false,
    ownerUserId: alice.user.id,
  });

  try {
    // 1. Unique 10-character userCode & session auth
    assert.match(alice.user.userCode, /^[A-Z0-9]{10}$/);
    assert.match(bob.user.userCode, /^[A-Z0-9]{10}$/);
    assert.notEqual(alice.user.userCode, bob.user.userCode);

    const authAlice = authenticateSessionToken(alice.token);
    assert.equal(authAlice?.id, alice.user.id);

    // Login using 10-char userCode directly
    const codeLogin = loginUser({
      identifier: bob.user.userCode,
      password: 'password456',
    });
    assert.equal(codeLogin.user.id, bob.user.id);

    // Logout revokes token
    logoutSessionToken(codeLogin.token);
    assert.equal(authenticateSessionToken(codeLogin.token), null);

    // 2. Isolation before sharing
    const bobReposBefore = listRepositories(bob.user.id);
    assert.equal(bobReposBefore.some((r) => r.id === remoteRepo.id), false);
    assert.equal(canUserAccessRepository(bob.user.id, remoteRepo.id), false);

    // 3. Share remote repo strictly via 10-char userCode
    assert.throws(
      () =>
        shareRepositoryByUserCode({
          repositoryId: remoteRepo.id,
          ownerUserId: alice.user.id,
          targetUserCode: 'SHORT',
        }),
      /10-character/
    );

    const share = shareRepositoryByUserCode({
      repositoryId: remoteRepo.id,
      ownerUserId: alice.user.id,
      targetUserCode: bob.user.userCode.toLowerCase(),
    });
    assert.equal(share.sharedWithUserCode, bob.user.userCode);

    const bobReposAfter = listRepositories(bob.user.id);
    const sharedDto = bobReposAfter.find((r) => r.id === remoteRepo.id);
    assert.ok(sharedDto);
    assert.equal(sharedDto.isOwner, false);
    assert.equal(sharedDto.ownerUserCode, alice.user.userCode);
    assert.equal(sharedDto.canShare, false);
    assert.equal(canUserAccessRepository(bob.user.id, remoteRepo.id), true);

    // 4. Local files must NEVER be shareable
    assert.throws(
      () =>
        shareRepositoryByUserCode({
          repositoryId: localRepo.id,
          ownerUserId: alice.user.id,
          targetUserCode: bob.user.userCode,
        }),
      /Local files and local repositories are strictly private/
    );
    assert.equal(canUserAccessRepository(bob.user.id, localRepo.id), false);

    // 5. Revoke remote share
    const revoked = revokeRepositoryShare({
      repositoryId: remoteRepo.id,
      ownerUserId: alice.user.id,
      targetUserId: bob.user.id,
    });
    assert.equal(revoked, true);
    assert.equal(canUserAccessRepository(bob.user.id, remoteRepo.id), false);
  } finally {
    deleteRepository(remoteRepo.id);
    deleteRepository(localRepo.id);
    const db = getDb();
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(alice.user.id, bob.user.id);
  }
});
