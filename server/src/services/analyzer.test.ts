import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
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
import express from 'express';
import {
  activateRepositorySharePermission,
  canUserAccessRepository,
  canUserAccessStandard,
  completeCodeReview,
  createCodeReview,
  createCodingStandard,
  createRepository,
  deleteCodingStandard,
  deleteRepository,
  getCodeReviewDetail,
  getDb,
  getDecryptedUserGitCredentialToken,
  getPublicSettings,
  getRuntimeSettings,
  getUserReviewMemoryStandard,
  insertFindings,
  listCodingStandards,
  listPendingPrivateRepositoryShares,
  listRepoFindingsHistory,
  listRepoIssueTopics,
  listRepositories,
  listUserGitCredentials,
  revokeRepositoryShare,
  revokeStandardShare,
  shareRepositoryByUserCode,
  shareStandardByUserCode,
  updateSettings,
  upsertAutoSavedGitCredential,
} from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import gitCredentialsRouter from '../routes/gitCredentials.js';
import repositoriesRouter from '../routes/repositories.js';
import reviewsRouter from '../routes/reviews.js';
import settingsRouter from '../routes/settings.js';
import slackRouter from '../routes/slack.js';
import standardsRouter from '../routes/standards.js';
import { recalculateAllReviewScores, runRepositoryReview } from './reviewOrchestrator.js';
import { ensureUserReviewMemoryStandard } from './reviewMemoryService.js';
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
    ownerUserId: null,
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
    visibility: 'public',
    defaultBranch: 'main',
    selectedBranch: 'main',
    authMethod: 'none',
    autoReviewEnabled: false,
    slackEnabled: false,
    ownerUserId: alice.user.id,
  });

  const privateRemoteRepo = createRepository({
    name: `private-remote-${suffix}`,
    provider: 'github',
    url: 'https://github.com/acme/private-remote',
    owner: 'acme',
    repoName: 'private-remote',
    visibility: 'private',
    defaultBranch: 'main',
    selectedBranch: 'main',
    authMethod: 'pat',
    plainToken: 'github_pat_private_owner_only',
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

    // 3. Share public remote repo strictly via 10-char userCode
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
    assert.equal(share.accessStatus, 'active');
    assert.equal(share.permissionMethod, 'public');

    const bobReposAfter = listRepositories(bob.user.id);
    const sharedDto = bobReposAfter.find((r) => r.id === remoteRepo.id);
    assert.ok(sharedDto);
    assert.equal(sharedDto.isOwner, false);
    assert.equal(sharedDto.ownerUserCode, alice.user.userCode);
    assert.equal(sharedDto.canShare, false);
    assert.equal(sharedDto.sharePermissionMethod, 'public');
    assert.equal(canUserAccessRepository(bob.user.id, remoteRepo.id), true);

    // Sender sees who has access to the repository
    const aliceRepos = listRepositories(alice.user.id);
    const aliceSharedRepo = aliceRepos.find((r) => r.id === remoteRepo.id);
    assert.ok(aliceSharedRepo?.sharedWith?.some((s) => s.sharedWithUserId === bob.user.id));

    // 4. Private repo cannot be shared openly without explicit permission/verification
    assert.throws(
      () =>
        shareRepositoryByUserCode({
          repositoryId: privateRemoteRepo.id,
          ownerUserId: alice.user.id,
          targetUserCode: bob.user.userCode,
        }),
      /Private repositories cannot be shared openly/
    );

    // 4b. Private repo shared with 'verify_recipient' stays hidden until proper access permission is verified
    const pendingShare = shareRepositoryByUserCode({
      repositoryId: privateRemoteRepo.id,
      ownerUserId: alice.user.id,
      targetUserCode: bob.user.userCode,
      privateShareMode: 'verify_recipient',
    });
    assert.equal(pendingShare.accessStatus, 'pending_verification');
    assert.equal(canUserAccessRepository(bob.user.id, privateRemoteRepo.id), false);
    assert.equal(
      listRepositories(bob.user.id).some((r) => r.id === privateRemoteRepo.id),
      false
    );
    assert.equal(listPendingPrivateRepositoryShares(bob.user.id).length, 1);

    // Once recipient verifies proper access permission, private repo becomes visible
    activateRepositorySharePermission(
      privateRemoteRepo.id,
      bob.user.id,
      'recipient_key_verified'
    );
    assert.equal(canUserAccessRepository(bob.user.id, privateRemoteRepo.id), true);
    const bobPrivateDto = listRepositories(bob.user.id).find(
      (r) => r.id === privateRemoteRepo.id
    );
    assert.ok(bobPrivateDto);
    assert.equal(bobPrivateDto.isOwner, false);
    assert.equal(bobPrivateDto.sharePermissionMethod, 'recipient_key_verified');
    assert.equal(listPendingPrivateRepositoryShares(bob.user.id).length, 0);

    // 5. Local files must NEVER be shareable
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

    // 6. Revoke remote share
    const revoked = revokeRepositoryShare({
      repositoryId: remoteRepo.id,
      ownerUserId: alice.user.id,
      targetUserId: bob.user.id,
    });
    assert.equal(revoked, true);
    assert.equal(canUserAccessRepository(bob.user.id, remoteRepo.id), false);
  } finally {
    deleteRepository(remoteRepo.id);
    deleteRepository(privateRemoteRepo.id);
    deleteRepository(localRepo.id);
    const db = getDb();
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(alice.user.id, bob.user.id);
  }
});

test('md files and folders share via 10-char user ID with creator-only edits, isolated configs, and repo issues overview API', async () => {
  const suffix = `m${Date.now().toString().slice(-6)}`;
  const alice = registerUserProfile({
    username: `alice_${suffix}`,
    displayName: 'Alice Owner',
    password: 'password123',
  });
  const bob = registerUserProfile({
    username: `bob_${suffix}`,
    displayName: 'Bob Shared',
    password: 'password456',
  });
  const charlie = registerUserProfile({
    username: `charlie_${suffix}`,
    displayName: 'Charlie Outside',
    password: 'password789',
  });

  const mdFile = createCodingStandard({
    title: 'Alice TS Rules',
    fileName: `alice-ts-${suffix}.md`,
    language: 'typescript',
    description: 'TS standards',
    content: '# Alice TS Rules\n- Never use `eval()` in production.\n',
    isDefault: true,
    extractedRulesCount: 1,
    ownerUserId: alice.user.id,
  });

  const mdFolder = createCodingStandard({
    title: `team-folder-${suffix} (.md Folder • 2 files)`,
    fileName: `team-folder-${suffix}/`,
    language: 'general',
    description: 'Folder standards',
    content: '# Folder\n- Avoid `console.log()` in production.\n',
    isDefault: false,
    extractedRulesCount: 1,
    ownerUserId: alice.user.id,
  });

  const repo = createRepository({
    name: `creator-repo-${suffix}`,
    provider: 'github',
    url: 'https://github.com/acme/creator-repo',
    owner: 'acme',
    repoName: 'creator-repo',
    visibility: 'public',
    defaultBranch: 'main',
    selectedBranch: 'main',
    authMethod: 'none',
    autoReviewEnabled: false,
    slackEnabled: true,
    ownerUserId: alice.user.id,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/repositories', requireAuth, repositoriesRouter);
  app.use('/api/standards', requireAuth, standardsRouter);
  app.use('/api/reviews', requireAuth, reviewsRouter);
  app.use('/api/settings', requireAuth, settingsRouter);
  app.use('/api/slack', requireAuth, slackRouter);

  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Before sharing, Bob cannot see Alice's .md file or .md folder
    assert.equal(canUserAccessStandard(bob.user.id, mdFile.id), false);
    assert.equal(canUserAccessStandard(bob.user.id, mdFolder.id), false);
    assert.equal(
      listCodingStandards(undefined, bob.user.id).some((s) => s.id === mdFile.id),
      false
    );

    // 2. Share both .md file and .md folder via Bob's 10-char User ID over HTTP API
    const shareFileRes = await fetch(`${baseUrl}/api/standards/${mdFile.id}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ targetUserCode: bob.user.userCode }),
    });
    assert.equal(shareFileRes.status, 201);

    const shareFolderRes = await fetch(`${baseUrl}/api/standards/${mdFolder.id}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ targetUserCode: bob.user.userCode }),
    });
    assert.equal(shareFolderRes.status, 201);

    // Bob now sees both with isOwner: false
    const bobListRes = await fetch(`${baseUrl}/api/standards`, {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    assert.equal(bobListRes.status, 200);
    const bobListBody = (await bobListRes.json()) as {
      standards: CodingStandardRecord[];
    };
    const bobSharedFile = bobListBody.standards.find((s) => s.id === mdFile.id);
    const bobSharedFolder = bobListBody.standards.find((s) => s.id === mdFolder.id);
    assert.ok(bobSharedFile);
    assert.ok(bobSharedFolder);
    assert.equal(bobSharedFile.isOwner, false);
    assert.equal(bobSharedFile.ownerUserCode, alice.user.userCode);
    assert.equal(bobSharedFile.canShare, false);

    // 3. Creator-only updates on .md files/folders: Bob cannot PATCH, DELETE, or AI-recreate Alice's .md
    const bobPatchStd = await fetch(`${baseUrl}/api/standards/${mdFile.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({ title: 'Hacked Title', isDefault: false }),
    });
    assert.equal(bobPatchStd.status, 403);

    const bobDeleteStd = await fetch(`${baseUrl}/api/standards/${mdFolder.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    assert.equal(bobDeleteStd.status, 403);

    const bobAiOverwrite = await fetch(`${baseUrl}/api/standards/generate-ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({
        language: 'typescript',
        targetStandardId: mdFile.id,
        saveImmediately: true,
      }),
    });
    assert.equal(bobAiOverwrite.status, 403);

    // 4. Share repo with Bob -> Bob can read issues-overview, NOT edit repo or notify configs
    shareRepositoryByUserCode({
      repositoryId: repo.id,
      ownerUserId: alice.user.id,
      targetUserCode: bob.user.userCode,
    });

    const bobPatchRepo = await fetch(`${baseUrl}/api/repositories/${repo.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({ slackEnabled: false, autoReviewEnabled: true }),
    });
    assert.equal(bobPatchRepo.status, 403);

    // 5. Create a review + finding + topic on Alice's repo & verify per-user settings isolation
    updateSettings(
      {
        slackChannelName: '#alice-only-alerts',
        riskScoringPolicy: { criticalWeight: 55, reviewThreshold: 20, blockThreshold: 60 },
      },
      alice.user.id
    );
    updateSettings(
      {
        slackChannelName: '#bob-only-alerts',
        riskScoringPolicy: { criticalWeight: 30, reviewThreshold: 30, blockThreshold: 80 },
      },
      bob.user.id
    );
    const aliceOpenAiKey = 'sk-alice-provider-key-123456';
    const aliceGeminiKey = 'AIza-alice-gemini-key-654321';
    const bobOpenAiKey = 'sk-bob-provider-key-abcdef';
    updateSettings(
      { aiProvider: 'openai', aiApiKey: aliceOpenAiKey },
      alice.user.id
    );
    updateSettings(
      { aiProvider: 'gemini', aiApiKey: aliceGeminiKey },
      alice.user.id
    );
    updateSettings(
      { aiProvider: 'openai', aiApiKey: bobOpenAiKey },
      bob.user.id
    );
    const aliceSettings = getPublicSettings(alice.user.id);
    const bobSettings = getPublicSettings(bob.user.id);
    assert.deepEqual(
      aliceSettings.aiCredentials.map((credential) => credential.provider).sort(),
      ['gemini', 'openai']
    );
    assert.deepEqual(
      bobSettings.aiCredentials.map((credential) => credential.provider),
      ['openai']
    );
    assert.ok(aliceSettings.aiCredentials.every((credential) => credential.maskedKey));
    assert.equal(JSON.stringify(aliceSettings).includes(aliceOpenAiKey), false);
    assert.equal(JSON.stringify(aliceSettings).includes(aliceGeminiKey), false);
    assert.equal(decryptSecret(getRuntimeSettings(alice.user.id).aiApiKeyEncrypted), aliceGeminiKey);
    updateSettings({ aiProvider: 'builtin' }, alice.user.id);
    updateSettings({ aiProvider: 'builtin' }, bob.user.id);
    assert.equal(getPublicSettings(alice.user.id).slackChannelName, '#alice-only-alerts');
    assert.equal(getPublicSettings(bob.user.id).slackChannelName, '#bob-only-alerts');

    const review = createCodeReview({
      repositoryId: repo.id,
      branch: 'main',
      commitSha: 'deadbeef1234',
      parentCommitSha: '000000000000',
      commitMessage: 'test finding lifecycle',
      commitAuthor: 'Alice',
      commitAuthorEmail: null,
      committedAt: new Date().toISOString(),
      compareUrl: null,
      status: 'running',
      triggerType: 'manual',
      analyzerEngine: 'builtin',
    });

    const findingInput: AnalyzedFindingInput = {
      severity: 'critical',
      category: 'security',
      title: 'Unsafe eval()',
      description: 'eval used on input',
      productionImpact: 'RCE',
      recommendation: 'Remove eval()',
      filePath: 'src/index.ts',
      lineNumber: 5,
      codeSnippet: 'eval(x)',
      ruleId: 'SEC-EVAL',
      source: 'static_engine',
    };
    insertFindings(review.id, repo.id, [findingInput]);
    const rec = reconcileCommitIssueTopics({
      repositoryId: repo.id,
      reviewType: 'commit',
      scopeKey: 'commit:main',
      commitSha: 'deadbeef1234',
      touchedFiles: [],
      analyzedFindings: [findingInput],
    });
    completeCodeReview(review.id, {
      status: 'completed',
      analyzerEngine: 'builtin',
      riskScore: 55,
      productionVerdict: 'NEEDS_REVIEW',
      summary: 'Critical issue found',
      filesChangedCount: 1,
      additions: 2,
      deletions: 0,
      criticalCount: 1,
      highCount: 0,
      mediumCount: 0,
      lowCount: 0,
      diffFiles: [],
      issueLifecycle: rec.lifecycle,
      durationMs: 15,
    });

    // Bob cannot recalculate Alice's repo scores or send Slack notifications for Alice's repo
    const recalcBob = recalculateAllReviewScores(bob.user.id);
    assert.equal(recalcBob.updatedCount, 0);

    const bobSendSlack = await fetch(`${baseUrl}/api/reviews/${review.id}/send-slack`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    assert.equal(bobSendSlack.status, 403);

    const bobCompareSlack = await fetch(
      `${baseUrl}/api/repositories/${repo.id}/compare-branches`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bob.token}`,
        },
        body: JSON.stringify({
          baseBranch: 'main',
          targetBranch: 'dev',
          sendSlack: true,
        }),
      }
    );
    assert.equal(bobCompareSlack.status, 403);

    // 6. Repo issues overview API returns all topics, findings, reviews & summary for owner & shared user, 403 for Charlie
    const bobOverviewRes = await fetch(
      `${baseUrl}/api/repositories/${repo.id}/issues-overview`,
      { headers: { Authorization: `Bearer ${bob.token}` } }
    );
    assert.equal(bobOverviewRes.status, 200);
    const overviewData = (await bobOverviewRes.json()) as {
      topics: Array<{ id: string }>;
      findings: Array<{ id: string }>;
      reviews: Array<{ id: string }>;
      summary: { openTopics: number; totalFindings: number; totalReviews: number };
    };
    assert.equal(overviewData.summary.openTopics, 1);
    assert.equal(overviewData.summary.totalFindings, 1);
    assert.equal(overviewData.summary.totalReviews, 1);
    assert.equal(listRepoFindingsHistory(repo.id).length, 1);

    const charlieOverviewRes = await fetch(
      `${baseUrl}/api/repositories/${repo.id}/issues-overview`,
      { headers: { Authorization: `Bearer ${charlie.token}` } }
    );
    assert.equal(charlieOverviewRes.status, 403);

    // 7. Revoke .md share removes Bob's access
    const revoked = revokeStandardShare({
      standardId: mdFile.id,
      ownerUserId: alice.user.id,
      targetUserId: bob.user.id,
    });
    assert.equal(revoked, true);
    assert.equal(canUserAccessStandard(bob.user.id, mdFile.id), false);
  } finally {
    server.close();
    deleteCodingStandard(mdFile.id);
    deleteCodingStandard(mdFolder.id);
    deleteRepository(repo.id);
    const db = getDb();
    db.prepare('DELETE FROM users WHERE id IN (?, ?, ?)').run(
      alice.user.id,
      bob.user.id,
      charlie.user.id
    );
  }
});

test('personal review-activity-memory.md auto-updates on review & fix and Web VS Code suggestions support edit/approve/download/1-commit', async () => {
  const execFileAsync = promisify(execFile);
  const suffix = `v${Date.now().toString().slice(-6)}`;
  const tmpGitDir = await fs.mkdtemp(path.join(os.tmpdir(), `cg-vscode-${suffix}-`));

  const alice = registerUserProfile({
    username: `alice_v_${suffix}`,
    displayName: 'Alice Fixer',
    password: 'password123',
  });
  const bob = registerUserProfile({
    username: `bob_v_${suffix}`,
    displayName: 'Bob Other',
    password: 'password456',
  });

  // 1. Ensure each user gets their own personal review-activity-memory.md
  const aliceMemInit = ensureUserReviewMemoryStandard(alice.user.id);
  const bobMemInit = ensureUserReviewMemoryStandard(bob.user.id);
  assert.equal(aliceMemInit.standardKind, 'review_memory');
  assert.equal(bobMemInit.standardKind, 'review_memory');
  assert.notEqual(aliceMemInit.id, bobMemInit.id);

  // Initialize temp git repo with 2 commits
  await execFileAsync('git', ['init', '-b', 'main'], { cwd: tmpGitDir });
  await execFileAsync('git', ['config', 'user.email', 'alice@example.com'], { cwd: tmpGitDir });
  await execFileAsync('git', ['config', 'user.name', 'Alice Fixer'], { cwd: tmpGitDir });

  const targetFile = path.join(tmpGitDir, 'src', 'billing.ts');
  await fs.mkdir(path.dirname(targetFile), { recursive: true });
  await fs.writeFile(
    targetFile,
    'export function chargeInvoice(amount: number): number {\n  return amount;\n}\n',
    'utf-8'
  );
  await execFileAsync('git', ['add', '.'], { cwd: tmpGitDir });
  await execFileAsync('git', ['commit', '-m', 'init billing'], { cwd: tmpGitDir });

  await fs.writeFile(
    targetFile,
    [
      'export function chargeInvoice(amount: number): number {',
      "  const endpoint = 'http://payments.internal/charge';",
      "  console.log('charging', endpoint, amount);",
      '  return amount;',
      '}',
      '',
    ].join('\n'),
    'utf-8'
  );
  await execFileAsync('git', ['add', '.'], { cwd: tmpGitDir });
  await execFileAsync('git', ['commit', '-m', 'add logging and endpoint'], { cwd: tmpGitDir });

  const repo = createRepository({
    name: `local-vscode-${suffix}`,
    provider: 'local',
    url: tmpGitDir,
    owner: 'local',
    repoName: `local-vscode-${suffix}`,
    visibility: 'private',
    defaultBranch: 'main',
    selectedBranch: 'main',
    authMethod: 'none',
    autoReviewEnabled: false,
    slackEnabled: false,
    localHasGit: true,
    ownerUserId: alice.user.id,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/standards', requireAuth, standardsRouter);
  app.use('/api/reviews', requireAuth, reviewsRouter);
  const server = app.listen(0);
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 2. Standards API exposes only the logged-in user's own review memory .md file
    const aliceStdRes = await fetch(`${baseUrl}/api/standards`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    assert.equal(aliceStdRes.status, 200);
    const aliceStdJson = (await aliceStdRes.json()) as {
      standards: Array<{ id: string; standardKind?: string }>;
    };
    assert.ok(aliceStdJson.standards.some((s) => s.id === aliceMemInit.id));
    assert.ok(!aliceStdJson.standards.some((s) => s.id === bobMemInit.id));

    // 3. Run code review as Alice -> raises issues + generates suggestions + updates Alice's review memory
    const review = await runRepositoryReview(repo.id, 'manual', {
      viewerUserId: alice.user.id,
    });
    assert.ok(review);
    assert.ok(review.findings.length >= 1);
    const detailWithSuggestions = getCodeReviewDetail(review.id);
    assert.ok(detailWithSuggestions?.suggestions && detailWithSuggestions.suggestions.length >= 1);

    const aliceMemAfterRaise = getUserReviewMemoryStandard(alice.user.id);
    const bobMemAfterRaise = getUserReviewMemoryStandard(bob.user.id);
    assert.ok(aliceMemAfterRaise);
    assert.ok(aliceMemAfterRaise.content.includes(repo.name));
    assert.ok(aliceMemAfterRaise.content.includes('**[OPEN]**'));
    assert.ok(!bobMemAfterRaise?.content.includes(repo.name));

    // 4. Fetch & approve/reject suggestions via HTTP API
    const listSugRes = await fetch(`${baseUrl}/api/reviews/${review.id}/suggestions`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    assert.equal(listSugRes.status, 200);
    const listSugData = (await listSugRes.json()) as {
      suggestions: Array<{ id: string; status: string; ruleId: string; suggestedCode: string }>;
      isOwner: boolean;
    };
    assert.equal(listSugData.isOwner, true);
    assert.ok(listSugData.suggestions.length >= 1);

    // Rejecting a suggestion immediately records rejection preference in user's personal review-activity-memory.md
    const rejectRes = await fetch(
      `${baseUrl}/api/reviews/${review.id}/suggestions/${listSugData.suggestions[0].id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ status: 'rejected' }),
      }
    );
    assert.equal(rejectRes.status, 200);
    const rejectData = (await rejectRes.json()) as { memoryUpdated?: boolean };
    assert.equal(rejectData.memoryUpdated, true);
    const memAfterReject = getUserReviewMemoryStandard(alice.user.id);
    assert.ok(memAfterReject?.content.includes('## User Approval & Rejection Decisions'));
    assert.ok(memAfterReject?.content.includes('**[REJECTED]**'));
    assert.ok(memAfterReject?.content.includes('Rejected: **1**'));

    // Approve ALL suggestions (switches personal review-activity-memory.md decision to APPROVED)
    const bulkApproveRes = await fetch(
      `${baseUrl}/api/reviews/${review.id}/suggestions/bulk-status`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ status: 'approved' }),
      }
    );
    assert.equal(bulkApproveRes.status, 200);
    const bulkApproveData = (await bulkApproveRes.json()) as { memoryUpdated?: boolean };
    assert.equal(bulkApproveData.memoryUpdated, true);
    const memAfterApprove = getUserReviewMemoryStandard(alice.user.id);
    assert.ok(memAfterApprove?.content.includes('**[APPROVED]**'));
    assert.ok(memAfterApprove?.content.includes('Approved Fixes: **1**'));
    assert.ok(memAfterApprove?.content.includes('Rejected: **0**'));

    // Fetch full file content (upper & lower context lines + updated preview) for Web VS Code
    const filePreviewRes = await fetch(
      `${baseUrl}/api/reviews/${review.id}/suggestions/file-content?filePath=${encodeURIComponent('src/billing.ts')}&branch=main`,
      { headers: { Authorization: `Bearer ${alice.token}` } }
    );
    assert.equal(filePreviewRes.status, 200);
    const filePreviewData = (await filePreviewRes.json()) as {
      filePath: string;
      originalContent: string;
      updatedContent: string;
      appliedCount: number;
      suggestionLineMap: Record<string, number>;
    };
    assert.equal(filePreviewData.filePath, 'src/billing.ts');
    assert.ok(filePreviewData.originalContent.includes('export function chargeInvoice'));
    assert.ok(filePreviewData.originalContent.includes('return amount;'));
    assert.ok(filePreviewData.updatedContent.includes('export function chargeInvoice'));
    assert.ok(filePreviewData.appliedCount >= 1);
    assert.ok(Object.keys(filePreviewData.suggestionLineMap).length >= 1);

    // Download updated code bundle (.zip + .patch)
    const dlRes = await fetch(`${baseUrl}/api/reviews/${review.id}/suggestions/download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ branch: 'main' }),
    });
    assert.equal(dlRes.status, 200);
    const dlData = (await dlRes.json()) as {
      files: Array<{ filePath: string; updatedContent: string }>;
      combinedPatch: string;
      zipBase64: string;
      zipFileName: string;
    };
    assert.ok(dlData.files.some((f) => f.filePath === 'src/billing.ts'));
    assert.ok(dlData.combinedPatch.includes('src/billing.ts'));
    assert.equal(Buffer.from(dlData.zipBase64, 'base64').subarray(0, 2).toString('utf-8'), 'PK');

    // Direct user edit via customFileContents (vscode.dev full-file editor) overrides download output
    const customEditedCode = [
      'export function chargeInvoice(amount: number): number {',
      '  const safeAmount = Math.max(0, amount);',
      '  return safeAmount;',
      '}',
      '',
    ].join('\n');
    const customDlRes = await fetch(`${baseUrl}/api/reviews/${review.id}/suggestions/download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        branch: 'main',
        customFileContents: { 'src/billing.ts': customEditedCode },
      }),
    });
    assert.equal(customDlRes.status, 200);
    const customDlData = (await customDlRes.json()) as {
      files: Array<{ filePath: string; updatedContent: string }>;
      combinedPatch: string;
    };
    assert.equal(customDlData.files[0].updatedContent, customEditedCode);
    assert.ok(customDlData.combinedPatch.includes('+  const safeAmount = Math.max(0, amount);'));

    // Bob cannot commit into Alice's repo (403)
    const bobCommitRes = await fetch(`${baseUrl}/api/reviews/${review.id}/suggestions/commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({ branch: 'main' }),
    });
    assert.equal(bobCommitRes.status, 403);

    // 5. Alice creates 1 commit containing all approved fixes
    const commitRes = await fetch(`${baseUrl}/api/reviews/${review.id}/suggestions/commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        branch: 'main',
        customFileContents: { 'src/billing.ts': customEditedCode },
        commitMessage: 'fix: apply approved CodeGuard suggestions + vscode.dev edit',
      }),
    });
    assert.equal(commitRes.status, 200);
    const commitData = (await commitRes.json()) as {
      commitSha: string;
      branch: string;
      filesUpdated: string[];
      suggestions: Array<{ status: string; committedSha: string | null }>;
    };
    assert.ok(commitData.commitSha.length >= 7);
    assert.ok(commitData.filesUpdated.includes('src/billing.ts'));
    assert.ok(commitData.suggestions.every((s) => s.status === 'committed'));

    const diskUpdated = await fs.readFile(targetFile, 'utf-8');
    assert.equal(diskUpdated, customEditedCode);

    const aliceMemAfterCommit = getUserReviewMemoryStandard(alice.user.id);
    assert.ok(aliceMemAfterCommit?.content.includes('approved fix applied'));
    assert.ok(aliceMemAfterCommit?.content.includes('**[FIXED]**'));

    // 6. Re-reviewing after commit detects resolved topics and keeps review memory clean
    const followUpReview = await runRepositoryReview(repo.id, 'manual', {
      viewerUserId: alice.user.id,
    });
    assert.ok(followUpReview);
    const aliceMemAfterFollowUp = getUserReviewMemoryStandard(alice.user.id);
    assert.ok(aliceMemAfterFollowUp?.content.includes('**[FIXED]**'));
    assert.ok(aliceMemAfterFollowUp?.content.includes('Verified Fixed: **1**'));

    // 7. Already-reviewed clean branch or unchanged code commit is NEVER reviewed a second time on the same repo
    const repeatCleanReview = await runRepositoryReview(repo.id, 'manual', {
      viewerUserId: alice.user.id,
    });
    assert.equal(repeatCleanReview?.id, followUpReview.id);
    assert.equal(repeatCleanReview?.issueLifecycle?.deduplicated, true);

    await execFileAsync('git', ['branch', 'copy-branch'], { cwd: tmpGitDir });
    const sameCodeBranchReview = await runRepositoryReview(repo.id, 'manual', {
      branchOverride: 'copy-branch',
      viewerUserId: alice.user.id,
    });
    assert.equal(sameCodeBranchReview?.id, followUpReview.id);
    assert.equal(sameCodeBranchReview?.issueLifecycle?.deduplicated, true);

    // 8. Recommended findings without codeSnippet still backfill & open in Web VS Code
    const legacyReview = createCodeReview({
      repositoryId: repo.id,
      branch: 'legacy-fix',
      commitSha: 'legacy123456',
      parentCommitSha: null,
      commitMessage: 'Legacy review without inline snippets',
      commitAuthor: 'Alice',
      commitAuthorEmail: null,
      committedAt: new Date().toISOString(),
      compareUrl: null,
      status: 'running',
      triggerType: 'manual',
      analyzerEngine: 'builtin',
    });
    insertFindings(legacyReview.id, repo.id, [
      {
        severity: 'medium',
        category: 'code_quality',
        title: 'Add timeout guard',
        description: 'External request lacks timeout',
        productionImpact: 'Hung worker threads',
        recommendation: 'Wrap fetch with AbortSignal.timeout(5000)',
        filePath: 'src/billing.ts',
        lineNumber: 3,
        codeSnippet: null,
        ruleId: 'MD-TIMEOUT-GUARD',
        source: 'static_engine',
      },
    ]);
    completeCodeReview(legacyReview.id, {
      status: 'completed',
      analyzerEngine: 'builtin',
      riskScore: 30,
      productionVerdict: 'NEEDS_REVIEW',
      summary: 'Legacy review',
      filesChangedCount: 1,
      additions: 1,
      deletions: 0,
      criticalCount: 0,
      highCount: 0,
      mediumCount: 1,
      lowCount: 0,
      diffFiles: [],
      durationMs: 5,
    });

    const backfillRes = await fetch(`${baseUrl}/api/reviews/${legacyReview.id}/suggestions`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    assert.equal(backfillRes.status, 200);
    const backfillData = (await backfillRes.json()) as {
      suggestions: Array<{ id: string; filePath: string; suggestedCode: string; status: string }>;
    };
    assert.equal(backfillData.suggestions.length, 1);
    assert.equal(backfillData.suggestions[0].filePath, 'src/billing.ts');
    assert.ok(backfillData.suggestions[0].suggestedCode.includes('AbortSignal.timeout'));

    // 9. Downloading .zip with Final Approval (finalApproval: true) solves open code issues & promotes pending suggestion
    const legacyScope = buildScopeKey('commit', 'legacy-fix');
    reconcileCommitIssueTopics({
      repositoryId: repo.id,
      reviewType: 'commit',
      scopeKey: legacyScope,
      commitSha: 'legacy123456',
      touchedFiles: [],
      analyzedFindings: [
        {
          severity: 'medium',
          category: 'code_quality',
          title: 'Add timeout guard',
          description: 'External request lacks timeout',
          productionImpact: 'Hung worker threads',
          recommendation: 'Wrap fetch with AbortSignal.timeout(5000)',
          filePath: 'src/billing.ts',
          lineNumber: 3,
          codeSnippet: null,
          ruleId: 'MD-TIMEOUT-GUARD',
          source: 'static_engine',
        },
      ],
    });
    assert.equal(listRepoIssueTopics(repo.id, { status: 'open' }).length, 1);

    const zipFinalRes = await fetch(
      `${baseUrl}/api/reviews/${legacyReview.id}/suggestions/download`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({
          branch: 'main',
          suggestionIds: [backfillData.suggestions[0].id],
          finalApproval: true,
          recordFixActivity: true,
        }),
      }
    );
    assert.equal(zipFinalRes.status, 200);
    const zipFinalData = (await zipFinalRes.json()) as {
      solvedTopicsCount: number;
      suggestions: Array<{ status: string }>;
      zipBase64: string;
    };
    assert.equal(zipFinalData.solvedTopicsCount, 1);
    assert.equal(zipFinalData.suggestions[0].status, 'approved');
    assert.equal(Buffer.from(zipFinalData.zipBase64, 'base64').subarray(0, 2).toString('utf-8'), 'PK');
    assert.equal(listRepoIssueTopics(repo.id, { status: 'open' }).length, 0);
    assert.equal(getCodeReviewDetail(legacyReview.id)?.issueLifecycle?.status, 'resolved');
  } finally {
    server.close();
    deleteCodingStandard(aliceMemInit.id);
    deleteCodingStandard(bobMemInit.id);
    deleteRepository(repo.id);
    const db = getDb();
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(alice.user.id, bob.user.id);
    await fs.rm(tmpGitDir, { recursive: true, force: true });
  }
});

test('user GitHub & GitLab accounts/keys save encrypted, deduplicate, isolate per user, and track linked repos', async () => {
  const stamp = Date.now().toString(36);
  const alice = registerUserProfile({
    username: `git_alice_${stamp}`,
    displayName: 'Git Alice',
    password: 'password123',
  });
  const bob = registerUserProfile({
    username: `git_bob_${stamp}`,
    displayName: 'Git Bob',
    password: 'password123',
  });

  const app = express();
  app.use(express.json());
  app.use('/api/git-credentials', requireAuth, gitCredentialsRouter);
  app.use('/api/repositories', requireAuth, repositoriesRouter);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  let createdRepoId = '';

  try {
    // 1. Alice saves a GitHub username + PAT (verify: false for offline test)
    const createGhRes = await fetch(`${baseUrl}/api/git-credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        provider: 'github',
        label: 'Work GitHub',
        gitUsername: '@alice-gh',
        token: 'github_pat_11AABBCCDDEEFF00112233',
        verify: false,
      }),
    });
    assert.equal(createGhRes.status, 201);
    const ghData = (await createGhRes.json()) as {
      credential: {
        id: string;
        gitUsername: string;
        maskedToken: string;
        hasToken: boolean;
        isDefault: boolean;
      };
    };
    assert.equal(ghData.credential.gitUsername, 'alice-gh');
    assert.equal(ghData.credential.hasToken, true);
    assert.ok(!ghData.credential.maskedToken.includes('11AABBCCDDEEFF'));
    assert.ok(ghData.credential.maskedToken.includes('••••'));
    assert.equal(ghData.credential.isDefault, true);

    // 2. Alice saves a second GitLab account (username + PAT)
    const createGlRes = await fetch(`${baseUrl}/api/git-credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        provider: 'gitlab',
        label: 'Company GitLab',
        gitUsername: 'alice.gl',
        hostUrl: 'https://gitlab.company.internal',
        token: 'glpat-secret-token-99887766',
        verify: false,
      }),
    });
    assert.equal(createGlRes.status, 201);

    // 3. Auto-save deduplicates identical token and updates label/scope cleanly
    const dedup = upsertAutoSavedGitCredential({
      userId: alice.user.id,
      provider: 'github',
      gitUsername: 'alice-gh',
      plainToken: 'github_pat_11AABBCCDDEEFF00112233',
      scopeSummary: 'Read-Only Verified',
    });
    assert.equal(dedup?.id, ghData.credential.id);
    assert.equal(listUserGitCredentials(alice.user.id).length, 2);

    // 4. Linked repository appears under the matching saved credential
    const linkedRepo = createRepository({
      name: 'alice-api',
      provider: 'github',
      url: 'https://github.com/alice-gh/alice-api',
      owner: 'alice-gh',
      repoName: 'alice-api',
      visibility: 'private',
      defaultBranch: 'main',
      selectedBranch: null,
      authMethod: 'pat',
      plainToken: 'github_pat_11AABBCCDDEEFF00112233',
      autoReviewEnabled: false,
      slackEnabled: false,
      ownerUserId: alice.user.id,
      gitCredentialId: ghData.credential.id,
      gitUsername: 'alice-gh',
    });
    createdRepoId = linkedRepo.id;

    const aliceListRes = await fetch(`${baseUrl}/api/git-credentials`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    assert.equal(aliceListRes.status, 200);
    const aliceListData = (await aliceListRes.json()) as {
      credentials: Array<{
        id: string;
        linkedRepositories: Array<{ id: string; name: string }>;
      }>;
    };
    const ghListed = aliceListData.credentials.find((c) => c.id === ghData.credential.id);
    assert.ok(ghListed?.linkedRepositories.some((r) => r.id === linkedRepo.id));

    // 5. Decrypted token resolution works for Alice and blocks Bob
    const resolvedAlice = getDecryptedUserGitCredentialToken(ghData.credential.id, alice.user.id);
    assert.equal(resolvedAlice?.token, 'github_pat_11AABBCCDDEEFF00112233');
    assert.equal(getDecryptedUserGitCredentialToken(ghData.credential.id, bob.user.id), null);

    // 6. Bob sees zero credentials and cannot patch/delete Alice's credentials
    const bobListRes = await fetch(`${baseUrl}/api/git-credentials`, {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    assert.equal(bobListRes.status, 200);
    const bobListData = (await bobListRes.json()) as { credentials: unknown[] };
    assert.equal(bobListData.credentials.length, 0);

    const bobDeleteRes = await fetch(`${baseUrl}/api/git-credentials/${ghData.credential.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    assert.equal(bobDeleteRes.status, 404);

    // 7. Editing linked repo with updated gitUsername & credentialLabel syncs back to Access Tokens section
    const repoPatchRes = await fetch(`${baseUrl}/api/repositories/${linkedRepo.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        credentialId: ghData.credential.id,
        gitUsername: '@alice-from-popup',
        credentialLabel: 'Synced From Repo Popup',
        saveCredential: true,
      }),
    });
    assert.equal(repoPatchRes.status, 200);
    const syncedGhCred = listUserGitCredentials(alice.user.id, 'github').find(
      (c) => c.id === ghData.credential.id
    );
    assert.equal(syncedGhCred?.gitUsername, 'alice-from-popup');
    assert.equal(syncedGhCred?.label, 'Synced From Repo Popup');

    // 8. Alice updates label & username directly, then deletes the GitHub credential cleanly
    const patchRes = await fetch(`${baseUrl}/api/git-credentials/${ghData.credential.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ label: 'Personal GitHub Updated', gitUsername: 'alice-updated' }),
    });
    assert.equal(patchRes.status, 200);
    const patchData = (await patchRes.json()) as {
      credential: { label: string; gitUsername: string };
    };
    assert.equal(patchData.credential.label, 'Personal GitHub Updated');
    assert.equal(patchData.credential.gitUsername, 'alice-updated');

    const delRes = await fetch(`${baseUrl}/api/git-credentials/${ghData.credential.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    assert.equal(delRes.status, 200);
    assert.equal(listUserGitCredentials(alice.user.id, 'github').length, 0);
  } finally {
    server.close();
    if (createdRepoId) deleteRepository(createdRepoId);
    const db = getDb();
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(alice.user.id, bob.user.id);
  }
});
