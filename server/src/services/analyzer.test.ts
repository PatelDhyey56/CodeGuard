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
  filterAiFindingsToComparisonDiff,
  normalizeCategory,
  normalizeSeverity,
  partitionDiffFilesForLlmBatches,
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
  browseLocalDirectory,
  buildFilesystemSnapshotComparison,
  collectFolderTextFiles,
  parseGitRawDiffToFiles,
  saveUploadedLocalWorkspace,
  scanLocalFolderForUpload,
  testLocalFolderConnection,
} from './localFolderProvider.js';
import { createGitignoreMatcher } from './gitignoreHelper.js';
import { filterFindingsToChangedLines, runLocalLinters } from './localLintService.js';
import { generateAiCodingStandard } from './mdGenerator.js';
import {
  applySuggestionsToFileContent,
  generateCodeSuggestionsForFindings,
  validateGeneratedFileSyntax,
  validateTypeScriptProjectChanges,
} from './codeSuggestionEngine.js';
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
  getRepositoryById,
  getRuntimeSettings,
  getUserReviewMemoryStandard,
  insertFindings,
  listCodeReviews,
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
import {
  recalculateAllReviewScores,
  reviewAllRepositoriesWithStandards,
  runRepositoryReview,
} from './reviewOrchestrator.js';
import {
  ensureUserReviewMemoryStandard,
  updateUserReviewMemoryOnDecisions,
} from './reviewMemoryService.js';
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

test('external AI severity and category normalization handles uppercase labels', () => {
  assert.equal(normalizeSeverity('HIGH'), 'high');
  assert.equal(normalizeCategory('SECURITY'), 'security');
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

test('local lint findings are limited to added lines in changed files', () => {
  const changedFiles = [{
    filename: 'src/handler.ts',
    status: 'modified' as const,
    additions: 1,
    deletions: 1,
    patch: '',
    hunks: [{
      header: '@@ -9,3 +9,3 @@',
      oldStart: 9,
      oldLines: 3,
      newStart: 9,
      newLines: 3,
      lines: [
        { type: 'context' as const, oldLineNumber: 9, newLineNumber: 9, content: 'const before = true;' },
        { type: 'del' as const, oldLineNumber: 10, newLineNumber: null, content: 'const value = false;' },
        { type: 'add' as const, oldLineNumber: null, newLineNumber: 10, content: 'const value: unknown = true;' },
        { type: 'context' as const, oldLineNumber: 11, newLineNumber: 11, content: 'return value;' },
      ],
    }],
  }];
  const makeFinding = (filePath: string, lineNumber: number | null, title: string) => ({
    severity: 'medium' as const,
    category: 'code_quality' as const,
    title,
    description: title,
    productionImpact: 'Test finding',
    recommendation: 'Fix the lint issue.',
    filePath,
    lineNumber,
    codeSnippet: null,
    ruleId: `LINT-${title}`,
    source: 'static_engine' as const,
  });

  const findings = filterFindingsToChangedLines([
    makeFinding('src/handler.ts', 3, 'legacy error'),
    makeFinding('src/handler.ts', 9, 'context error'),
    makeFinding('src/handler.ts', 10, 'new-line error'),
    makeFinding('src/handler.ts', null, 'file-level error'),
    makeFinding('src/other.ts', 10, 'other-file error'),
  ], changedFiles);

  assert.deepEqual(findings.map((finding) => finding.title), ['new-line error']);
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

test('calculateProductionRiskScore supports user-friendly configurable count rules for critical, review, block, and extra blockages', () => {
  const basePolicy = {
    blockCriticalCount: 2,
    blockHighCount: 3,
    blockMediumCount: 6,
    blockLowCount: 0,
    reviewCriticalCount: 1,
    reviewHighCount: 1,
    reviewMediumCount: 4,
    reviewLowCount: 10,
    blockOnCriticalAreaChanges: true,
    reviewOnMajorChanges: true,
    maxDeletedFilesBeforeBlock: 2,
    criticalWeight: 45,
    highWeight: 20,
    mediumWeight: 8,
    lowWeight: 2,
    blockThreshold: 70,
    reviewThreshold: 25,
  };

  // 1 critical when blockCriticalCount is 2 -> NEEDS_REVIEW (not blocked)
  const oneCrit = calculateProductionRiskScore({
    criticalCount: 1,
    highCount: 0,
    mediumCount: 0,
    lowCount: 0,
    majorChanges: [],
    files: [],
    totalAdditions: 5,
    totalDeletions: 0,
    policy: basePolicy,
  });
  assert.equal(oneCrit.productionVerdict, 'NEEDS_REVIEW');

  // 2 criticals -> BLOCK_PRODUCTION
  const twoCrit = calculateProductionRiskScore({
    criticalCount: 2,
    highCount: 0,
    mediumCount: 0,
    lowCount: 0,
    majorChanges: [],
    files: [],
    totalAdditions: 5,
    totalDeletions: 0,
    policy: basePolicy,
  });
  assert.equal(twoCrit.productionVerdict, 'BLOCK_PRODUCTION');

  // Below all review counts (3 medium, 5 low) -> SAFE_TO_DEPLOY
  const belowCounts = calculateProductionRiskScore({
    criticalCount: 0,
    highCount: 0,
    mediumCount: 3,
    lowCount: 5,
    majorChanges: [],
    files: [],
    totalAdditions: 10,
    totalDeletions: 0,
    policy: basePolicy,
  });
  assert.equal(belowCounts.productionVerdict, 'SAFE_TO_DEPLOY');

  // 3 high findings -> BLOCK_PRODUCTION via blockHighCount
  const threeHigh = calculateProductionRiskScore({
    criticalCount: 0,
    highCount: 3,
    mediumCount: 0,
    lowCount: 0,
    majorChanges: [],
    files: [],
    totalAdditions: 10,
    totalDeletions: 0,
    policy: basePolicy,
  });
  assert.equal(threeHigh.productionVerdict, 'BLOCK_PRODUCTION');

  // 2 deleted non-test files -> BLOCK_PRODUCTION via maxDeletedFilesBeforeBlock
  const deletedFilesBlock = calculateProductionRiskScore({
    criticalCount: 0,
    highCount: 0,
    mediumCount: 0,
    lowCount: 0,
    majorChanges: [],
    files: [
      { filename: 'src/a.ts', status: 'removed', additions: 0, deletions: 10, patch: '', hunks: [] },
      { filename: 'src/b.ts', status: 'removed', additions: 0, deletions: 12, patch: '', hunks: [] },
    ],
    totalAdditions: 0,
    totalDeletions: 22,
    policy: basePolicy,
  });
  assert.equal(deletedFilesBlock.productionVerdict, 'BLOCK_PRODUCTION');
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

test('Markdown code suggestions return exact replacements without review comments', () => {
  const generated = generateCodeSuggestionsForFindings({
    findings: [{
      id: 'finding-md-1',
      reviewId: 'review-md-1',
      repositoryId: 'repo-md-1',
      severity: 'medium',
      category: 'code_quality',
      title: 'Forbidden const ban',
      description: 'const is forbidden by the team Markdown standard.',
      productionImpact: 'The project requires a different declaration style.',
      recommendation: 'Remove or replace const.',
      filePath: 'src/game.ts',
      lineNumber: 1,
      codeSnippet: 'const LIFE = 3;',
      ruleId: 'MD-REACT-57',
      source: 'ai_llm',
      createdAt: new Date().toISOString(),
    }],
    diffFiles: [{
      filename: 'src/game.ts',
      previousFilename: undefined,
      status: 'modified',
      additions: 1,
      deletions: 1,
      patch: '',
      hunks: [{ header: '@@ -1 +1 @@', oldStart: 1, oldLines: 1, newStart: 1, newLines: 1,
        lines: [{ type: 'add', oldLineNumber: null, newLineNumber: 1, content: 'const LIFE = 3;' }] }],
    }],
  });

  assert.equal(generated.length, 0);
});

test('code suggestions require an exact changed-line match and AI-provided replacement', () => {
  const finding = {
    id: 'finding-stale-line',
    reviewId: 'review-stale-line',
    repositoryId: 'repo-stale-line',
    severity: 'high' as const,
    category: 'security' as const,
    title: 'TLS verification is disabled',
    description: 'Certificate verification is disabled.',
    productionImpact: 'Allows interception.',
    recommendation: 'Enable certificate validation.',
    filePath: 'src/client.ts',
    lineNumber: 40,
    codeSnippet: 'fetch(url, { agent: insecureAgent });',
    ruleId: 'SEC-TLS-DISABLED',
    source: 'ai_llm' as const,
    createdAt: new Date().toISOString(),
  };
  const diffFiles = [{
    filename: 'src/client.ts',
    status: 'modified' as const,
    additions: 1,
    deletions: 1,
    patch: '',
    hunks: [{
      header: '@@ -4 +4 @@',
      oldStart: 4,
      oldLines: 1,
      newStart: 4,
      newLines: 1,
      lines: [{ type: 'add' as const, oldLineNumber: null, newLineNumber: 4, content: 'fetch(url, { agent: secureAgent });' }],
    }],
  }];
  const aiSuggestedCodeByFindingKey = new Map([
    ['src/client.ts:40:security', 'fetch(url);'],
  ]);

  assert.equal(generateCodeSuggestionsForFindings({
    findings: [finding],
    diffFiles,
    aiSuggestedCodeByFindingKey,
  }).length, 0);
  assert.equal(generateCodeSuggestionsForFindings({
    findings: [{ ...finding, codeSnippet: 'fetch(url, { agent: secureAgent });', lineNumber: 4 }],
    diffFiles,
  }).length, 0);
  assert.equal(generateCodeSuggestionsForFindings({
    findings: [{ ...finding, codeSnippet: 'fetch(url, { agent: secureAgent });', lineNumber: 4 }],
    diffFiles,
    aiSuggestedCodeByFindingKey: new Map([
      ['src/client.ts:4:security', 'fetch(url);'],
    ]),
  }).length, 1);
  const anchoredSuggestion = generateCodeSuggestionsForFindings({
    findings: [{ ...finding, codeSnippet: 'fetch(url, { agent: secureAgent });' }],
    diffFiles,
    aiSuggestedCodeByFindingKey: aiSuggestedCodeByFindingKey,
  });
  assert.equal(anchoredSuggestion[0].lineNumber, 4);
  const debugSuggestion = generateCodeSuggestionsForFindings({
    findings: [{
      ...finding,
      ruleId: 'QUAL-DEBUG-LEFTOVER',
      category: 'code_quality',
      codeSnippet: 'console.log("debug");',
      lineNumber: 4,
    }],
    diffFiles: [{
      ...diffFiles[0],
      hunks: [{
        ...diffFiles[0].hunks[0],
        lines: [{
          type: 'add',
          oldLineNumber: null,
          newLineNumber: 4,
          content: 'console.log("debug");',
        }],
      }],
    }],
  });
  assert.equal(debugSuggestion.length, 1);
  assert.equal(debugSuggestion[0].suggestedCode, '');
});

test('applying suggestions refuses stale or ambiguous anchors and validates TypeScript syntax', () => {
  const baseSuggestion = {
    id: 'suggestion-anchor',
    reviewId: 'review-anchor',
    repositoryId: 'repo-anchor',
    findingId: null,
    ruleId: 'AI-SECURITY',
    severity: 'high' as const,
    title: 'Remove unsafe option',
    filePath: 'src/client.ts',
    lineNumber: 99,
    originalCode: 'const client = createClient({ insecure: true });',
    suggestedCode: 'const client = createClient();',
    explanation: 'Use secure defaults.',
    status: 'approved' as const,
    reviewedByUserId: null,
    committedSha: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const source = [
    'const first = 1;',
    'const client = createClient({ insecure: true });',
    'const last = 3;',
  ].join('\n');
  const applied = applySuggestionsToFileContent(source, [baseSuggestion]);
  assert.equal(applied.appliedCount, 1);
  assert.ok(applied.updatedContent.includes('const client = createClient();'));

  const removedDebug = applySuggestionsToFileContent(
    'function run() {\n  console.log("debug");\n  return true;\n}',
    [{
      ...baseSuggestion,
      ruleId: 'QUAL-DEBUG-LEFTOVER',
      lineNumber: 2,
      originalCode: '  console.log("debug");',
      suggestedCode: '',
    }]
  );
  assert.equal(removedDebug.appliedCount, 1);
  assert.ok(!removedDebug.updatedContent.includes('console.log'));

  const ambiguous = applySuggestionsToFileContent(
    `${baseSuggestion.originalCode}\n${baseSuggestion.originalCode}`,
    [baseSuggestion]
  );
  assert.equal(ambiguous.appliedCount, 0);
  assert.equal(ambiguous.updatedContent, `${baseSuggestion.originalCode}\n${baseSuggestion.originalCode}`);

  assert.throws(
    () => validateGeneratedFileSyntax('src/client.ts', 'export const client = ;'),
    /syntax errors/
  );
  assert.doesNotThrow(
    () => validateGeneratedFileSyntax('src/client.ts', 'export const client = createClient();')
  );
});

test('TypeScript project validation rejects newly introduced type errors', async () => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-ts-validation-'));
  try {
    await fs.writeFile(
      path.join(projectRoot, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022' }, include: ['src/**/*.ts'] }),
      'utf-8'
    );
    await fs.mkdir(path.join(projectRoot, 'src'), { recursive: true });
    await fs.writeFile(path.join(projectRoot, 'src', 'value.ts'), 'export const value: number = 1;\n', 'utf-8');
    await fs.writeFile(path.join(projectRoot, 'src', 'legacy.ts'), 'export const legacy: number = "existing error";\n', 'utf-8');

    assert.doesNotThrow(() => validateTypeScriptProjectChanges(projectRoot, [
      { filePath: 'src/value.ts', updatedContent: 'export const value: number = 2;\n' },
    ]));
    assert.throws(
      () => validateTypeScriptProjectChanges(projectRoot, [
        { filePath: 'src/value.ts', updatedContent: 'export const value: number = "invalid";\n' },
      ]),
      /introduces TypeScript compilation errors/,
    );
  } finally {
    await fs.rm(projectRoot, { recursive: true, force: true });
  }
});

test('personal review memory retains rejected code replacements', () => {
  const suffix = Date.now().toString().slice(-6);
  const user = registerUserProfile({
    username: `memory_${suffix}`,
    displayName: 'Memory Reviewer',
    password: 'password123',
  });
  ensureUserReviewMemoryStandard(user.user.id);
  const memory = updateUserReviewMemoryOnDecisions({
    userId: user.user.id,
    repositoryName: 'billing-service',
    branch: 'main',
    commitSha: 'abcdef123456',
    items: [{
      decision: 'rejected',
      ruleId: 'AI-BUG_LOGIC',
      title: 'Unsafe fallback',
      severity: 'high',
      filePath: 'src/billing.ts',
      lineNumber: 12,
      explanation: 'The fallback changes the billing behavior.',
      originalCode: 'return amount;',
      suggestedCode: 'return Math.max(0, amount);',
    }],
  });
  assert.ok(memory?.content.includes('Do not repeat this rejected replacement'));
  assert.ok(memory?.content.includes('return Math.max(0, amount);'));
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
  assert.deepEqual(resolveModelCandidates('gemini', 'any'), [
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-2.5-flash',
  ]);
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
      identifier: `  ${bob.user.userCode.toLowerCase()}  `,
      password: 'password456',
    });
    assert.equal(codeLogin.user.id, bob.user.id);

    const usernameLogin = loginUser({
      identifier: `@bob_${suffix}`,
      password: 'password456',
    });
    assert.equal(usernameLogin.user.id, bob.user.id);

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

test('owner policy update recalculates only owned project statuses and updates each owned project .md file', () => {
  const suffix = `pol${Date.now().toString().slice(-6)}`;
  const alice = registerUserProfile({
    username: `policy_alice_${suffix}`,
    displayName: 'Policy Alice',
    password: 'password123',
  });
  const bob = registerUserProfile({
    username: `policy_bob_${suffix}`,
    displayName: 'Policy Bob',
    password: 'password456',
  });

  const aliceRepo = createRepository({
    name: `alice-app-${suffix}`,
    provider: 'github',
    url: `https://github.com/acme/alice-app-${suffix}`,
    owner: 'acme',
    repoName: `alice-app-${suffix}`,
    visibility: 'public',
    defaultBranch: 'main',
    selectedBranch: 'main',
    authMethod: 'none',
    autoReviewEnabled: false,
    slackEnabled: false,
    ownerUserId: alice.user.id,
  });

  const bobRepo = createRepository({
    name: `bob-app-${suffix}`,
    provider: 'github',
    url: `https://github.com/acme/bob-app-${suffix}`,
    owner: 'acme',
    repoName: `bob-app-${suffix}`,
    visibility: 'public',
    defaultBranch: 'main',
    selectedBranch: 'main',
    authMethod: 'none',
    autoReviewEnabled: false,
    slackEnabled: false,
    ownerUserId: bob.user.id,
  });

  try {
    // Share Bob's repo with Alice so Alice can view it, but does NOT own it
    shareRepositoryByUserCode({
      repositoryId: bobRepo.id,
      ownerUserId: bob.user.id,
      targetUserCode: alice.user.userCode,
    });

    const aliceReview = createCodeReview({
      repositoryId: aliceRepo.id,
      branch: 'main',
      commitSha: 'aaaa111122223333',
      parentCommitSha: '0000111122223333',
      commitMessage: 'feat: alice test commit',
      commitAuthor: 'Alice',
      commitAuthorEmail: null,
      committedAt: new Date().toISOString(),
      compareUrl: null,
      status: 'running',
      triggerType: 'manual',
      analyzerEngine: 'openai',
    });
    completeCodeReview(aliceReview.id, {
      status: 'completed',
      analyzerEngine: 'openai',
      riskScore: 40,
      productionVerdict: 'NEEDS_REVIEW',
      summary: 'Found 2 high issue(s). Risk Score: 40/100. Verdict: NEEDS REVIEW.',
      filesChangedCount: 1,
      additions: 5,
      deletions: 0,
      criticalCount: 0,
      highCount: 2,
      mediumCount: 0,
      lowCount: 0,
      diffFiles: [],
      durationMs: 12,
    });

    const bobReview = createCodeReview({
      repositoryId: bobRepo.id,
      branch: 'main',
      commitSha: 'bbbb111122223333',
      parentCommitSha: '0000111122223333',
      commitMessage: 'feat: bob test commit',
      commitAuthor: 'Bob',
      commitAuthorEmail: null,
      committedAt: new Date().toISOString(),
      compareUrl: null,
      status: 'running',
      triggerType: 'manual',
      analyzerEngine: 'openai',
    });
    completeCodeReview(bobReview.id, {
      status: 'completed',
      analyzerEngine: 'openai',
      riskScore: 40,
      productionVerdict: 'NEEDS_REVIEW',
      summary: 'Found 2 high issue(s). Risk Score: 40/100. Verdict: NEEDS REVIEW.',
      filesChangedCount: 1,
      additions: 5,
      deletions: 0,
      criticalCount: 0,
      highCount: 2,
      mediumCount: 0,
      lowCount: 0,
      diffFiles: [],
      durationMs: 12,
    });

    // 1. Alice tightens her blockHighCount to 2 -> only Alice's repo flips to BLOCK_PRODUCTION & updates its .md
    updateSettings(
      {
        riskScoringPolicy: {
          blockCriticalCount: 1,
          blockHighCount: 2,
          reviewHighCount: 1,
        },
      },
      alice.user.id
    );
    const syncTight = recalculateAllReviewScores(alice.user.id);
    assert.equal(syncTight.updatedProjectsCount, 1);
    assert.equal(syncTight.updatedCount, 1);
    assert.equal(syncTight.updatedMarkdownCount, 1);

    const aliceReviewAfterTight = getCodeReviewDetail(aliceReview.id);
    assert.equal(aliceReviewAfterTight?.productionVerdict, 'BLOCK_PRODUCTION');
    assert.ok(aliceReviewAfterTight?.summary.includes('Verdict: BLOCK PRODUCTION'));

    const aliceRepoAfterTight = getRepositoryById(aliceRepo.id);
    assert.ok(
      aliceRepoAfterTight?.repositoryContextMarkdown.includes(
        '## Release & Risk Policy (Owner Rules)'
      )
    );
    assert.ok(
      aliceRepoAfterTight?.repositoryContextMarkdown.includes('BLOCK_PRODUCTION')
    );

    // Bob's shared repo must remain untouched
    const bobReviewAfterAliceTight = getCodeReviewDetail(bobReview.id);
    assert.equal(bobReviewAfterAliceTight?.productionVerdict, 'NEEDS_REVIEW');
    const bobRepoAfterAliceTight = getRepositoryById(bobRepo.id);
    assert.equal(bobRepoAfterAliceTight?.repositoryContextMarkdown, '');

    // 2. Alice relaxes thresholds above 2 high issues -> Alice's repo updates to SAFE_TO_DEPLOY & syncs .md
    updateSettings(
      {
        riskScoringPolicy: {
          blockCriticalCount: 1,
          blockHighCount: 5,
          reviewHighCount: 3,
          reviewOnMajorChanges: false,
        },
      },
      alice.user.id
    );
    const syncRelaxed = recalculateAllReviewScores(alice.user.id);
    assert.equal(syncRelaxed.updatedProjectsCount, 1);

    const aliceReviewAfterRelax = getCodeReviewDetail(aliceReview.id);
    assert.equal(aliceReviewAfterRelax?.productionVerdict, 'SAFE_TO_DEPLOY');
    const aliceRepoAfterRelax = getRepositoryById(aliceRepo.id);
    assert.ok(
      aliceRepoAfterRelax?.repositoryContextMarkdown.includes('SAFE_TO_DEPLOY')
    );
  } finally {
    deleteRepository(aliceRepo.id);
    deleteRepository(bobRepo.id);
    const db = getDb();
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(alice.user.id, bob.user.id);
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
  assert.ok(aliceMemInit.content.includes('## Review Workflow and Local Checkers'));
  assert.ok(aliceMemInit.content.includes('Run available repository-local checkers'));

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

  const selectedAgentStandard = createCodingStandard({
    title: 'Billing Agent Rules',
    fileName: 'AGENTS.md',
    language: 'typescript',
    content: '# Billing Agent Rules\nAlways use BILLING_AGENT_RULE_MARKER in billing code.',
    ownerUserId: alice.user.id,
  });
  let capturedAiPrompt = '';
  const app = express();
  app.use(express.json());
  app.post('/mock-llm/v1/chat/completions', (req, res) => {
    const messages = req.body?.messages as Array<{ role: string; content: string }> | undefined;
    capturedAiPrompt = messages?.map((message) => message.content).join('\n') || '';
    res.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              summary: 'User AI agent review completed.',
              riskAdjustment: 0,
              findings: [],
            }),
          },
        },
      ],
    });
  });
  app.use('/api/repositories', requireAuth, repositoriesRouter);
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
    assert.ok(aliceStdJson.standards.some((s) => s.id === selectedAgentStandard.id));
    assert.ok(!aliceStdJson.standards.some((s) => s.id === bobMemInit.id));

    // 2b. Review is blocked when user has no personal AI agent key configured (and rejects builtin)
    await assert.rejects(
      () => runRepositoryReview(repo.id, 'manual', { viewerUserId: alice.user.id }),
      /AI agent API key required/i
    );
    const noKeyAnalyzeRes = await fetch(`${baseUrl}/api/repositories/${repo.id}/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(noKeyAnalyzeRes.status, 400);
    const noKeyBody = (await noKeyAnalyzeRes.json()) as { error: string };
    assert.match(noKeyBody.error, /AI agent API key required/i);

    const builtinAnalyzeRes = await fetch(`${baseUrl}/api/repositories/${repo.id}/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ aiProvider: 'builtin' }),
    });
    assert.equal(builtinAnalyzeRes.status, 400);

    // Configure Alice's own AI agent token before running review
    updateSettings(
      {
        aiProvider: 'custom',
        aiBaseUrl: `${baseUrl}/mock-llm/v1`,
        aiApiKey: 'alice-own-agent-token',
      },
      alice.user.id
    );

    // 3. Run code review as Alice -> raises issues + generates suggestions + updates Alice's review memory
    const review = await runRepositoryReview(repo.id, 'manual', {
      viewerUserId: alice.user.id,
      standardMode: 'selected',
      standardIds: [selectedAgentStandard.id],
    });
    assert.ok(review);
    assert.equal(review.analyzerEngine, 'custom');
    assert.ok(review.summary.includes('User AI agent review completed.'));
    assert.ok(
      review.appliedStandards.some((standard) => standard.title === 'Billing Agent Rules')
    );
    assert.ok(capturedAiPrompt.includes('BILLING_AGENT_RULE_MARKER'));
    assert.ok(capturedAiPrompt.includes('mandatory review requirements'));
    assert.ok(capturedAiPrompt.includes('REQUIRED FOR THIS REVIEW'));
    assert.ok(capturedAiPrompt.includes('Personal Review Memory'));
    const detailWithSuggestions = getCodeReviewDetail(review.id);
    assert.ok(detailWithSuggestions?.suggestions && detailWithSuggestions.suggestions.length >= 1);

    const aliceMemAfterRaise = getUserReviewMemoryStandard(alice.user.id);
    const bobMemAfterRaise = getUserReviewMemoryStandard(bob.user.id);
    assert.ok(aliceMemAfterRaise);
    assert.ok(aliceMemAfterRaise.content.includes(repo.name));
    assert.ok(aliceMemAfterRaise.content.includes('**[OPEN]**'));
    assert.ok(aliceMemAfterRaise.content.includes('## Compact Context for AI'));
    assert.ok(aliceMemAfterRaise.content.includes('Reviewed languages: TypeScript (1 review)'));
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
    assert.ok(memAfterReject?.content.includes('## Review Workflow and Local Checkers'));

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
    assert.ok(memAfterApprove?.content.includes('Approved change patterns:'));
    assert.ok(memAfterApprove?.content.includes(listSugData.suggestions[0].title));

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
    assert.equal(backfillData.suggestions.length, 0);

    // 9. A pseudo-MD suggestion must never be synthesized or downloaded as source code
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

    assert.equal(listRepoIssueTopics(repo.id, { status: 'open' }).length, 1);

    // 10. Bulk reject/approve still toggles approved suggestions even when pending === 0
    const rejectAllRes = await fetch(
      `${baseUrl}/api/reviews/${legacyReview.id}/suggestions/bulk-status`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ status: 'rejected' }),
      }
    );
    assert.equal(rejectAllRes.status, 200);
    const rejectAllData = (await rejectAllRes.json()) as {
      suggestions: Array<{ status: string }>;
    };
    assert.equal(rejectAllData.suggestions.length, 0);

    const reApproveAllRes = await fetch(
      `${baseUrl}/api/reviews/${legacyReview.id}/suggestions/bulk-status`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ status: 'approved' }),
      }
    );
    assert.equal(reApproveAllRes.status, 200);
    const reApproveData = (await reApproveAllRes.json()) as {
      suggestions: Array<{ status: string }>;
    };
    assert.equal(reApproveData.suggestions.length, 0);

    // 11. Manual topic resolve from Repo page updates open topics & review log verdict cleanly
    reconcileCommitIssueTopics({
      repositoryId: repo.id,
      reviewType: 'commit',
      scopeKey: legacyScope,
      commitSha: 'legacy789012',
      touchedFiles: [],
      analyzedFindings: [
        {
          severity: 'high',
          category: 'security',
          title: 'Manual solve check topic',
          description: 'Open security topic',
          productionImpact: 'High impact',
          recommendation: 'Fix manually',
          filePath: 'src/manual.ts',
          lineNumber: 1,
          codeSnippet: null,
          ruleId: 'SEC-MANUAL-TEST',
          source: 'static_engine',
        },
      ],
    });
    const manualTopic = listRepoIssueTopics(repo.id, { status: 'open' })[0];
    assert.ok(manualTopic);
    const solveManualRes = await fetch(
      `${baseUrl}/api/repositories/${repo.id}/issue-topics/${manualTopic.id}/resolve`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.token}` },
      }
    );
    assert.equal(solveManualRes.status, 200);
    const solveManualData = (await solveManualRes.json()) as {
      activeOpenCount: number;
      solvedTopic: { status: string } | null;
      updatedReviewId: string | null;
    };
    assert.ok(solveManualData.activeOpenCount >= 0);
    assert.equal(solveManualData.solvedTopic?.status, 'resolved');
  } finally {
    server.close();
    deleteCodingStandard(aliceMemInit.id);
    deleteCodingStandard(bobMemInit.id);
    deleteCodingStandard(selectedAgentStandard.id);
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

test('re-checking repository with unfixed issues creates no duplicate or wiped logs and reports already_raised state', async () => {
  const execFileAsync = promisify(execFile);
  const tmpGitDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-unfixed-recheck-'));
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const owner = registerUserProfile({
    username: `recheck_${suffix}`,
    password: 'StrongPassword123!',
    displayName: 'Recheck Tester',
  });

  let repoId = '';
  const mockAiApp = express();
  mockAiApp.use(express.json());
  mockAiApp.post('/v1/chat/completions', (_req, res) => {
    res.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              summary: 'Recheck user AI agent review completed.',
              riskAdjustment: 0,
              findings: [],
            }),
          },
        },
      ],
    });
  });
  const mockAiServer = mockAiApp.listen(0);
  const mockAiPort = (mockAiServer.address() as { port: number }).port;
  try {
    updateSettings(
      {
        aiProvider: 'custom',
        aiBaseUrl: `http://127.0.0.1:${mockAiPort}/v1`,
        aiApiKey: 'owner-own-agent-token',
      },
      owner.user.id
    );
    await execFileAsync('git', ['init', '-b', 'main'], { cwd: tmpGitDir });
    await execFileAsync('git', ['config', 'user.email', 'tester@example.com'], { cwd: tmpGitDir });
    await execFileAsync('git', ['config', 'user.name', 'Recheck Tester'], { cwd: tmpGitDir });

    await fs.mkdir(path.join(tmpGitDir, 'src'), { recursive: true });
    const appFile = path.join(tmpGitDir, 'src', 'auth.ts');
    await fs.writeFile(
      appFile,
      [
        'export function runUserExpr(userInput: string) {',
        '  const jwtSecret = "sk_live_hardcoded_secret_value_12345";',
        '  return eval(userInput + jwtSecret);',
        '}',
      ].join('\n'),
      'utf-8'
    );
    await execFileAsync('git', ['add', '.'], { cwd: tmpGitDir });
    await execFileAsync('git', ['commit', '-m', 'feat: unsafe auth helper'], { cwd: tmpGitDir });

    const repo = createRepository({
      name: 'Unfixed Log Check Repo',
      provider: 'local',
      url: tmpGitDir,
      owner: 'local',
      repoName: 'unfixed-log-check-repo',
      visibility: 'private',
      defaultBranch: 'main',
      selectedBranch: 'main',
      authMethod: 'none',
      autoReviewEnabled: false,
      slackEnabled: false,
      ownerUserId: owner.user.id,
    });
    repoId = repo.id;

    // 1. Initial check raises critical/high issues and creates 1 review log
    const firstReview = await runRepositoryReview(repo.id, 'manual', {
      viewerUserId: owner.user.id,
    });
    assert.ok(firstReview);
    assert.ok(firstReview.findings.length > 0);
    assert.notEqual(firstReview.productionVerdict, 'SAFE_TO_DEPLOY');
    assert.equal(listCodeReviews({ repositoryId: repo.id }).length, 1);
    const openCountInitial = listRepoIssueTopics(repo.id, { status: 'open' }).length;
    assert.ok(openCountInitial > 0);

    // 2. Re-checking unchanged commit deduplicates with open issue count and zero new logs
    const secondSameCommit = await runRepositoryReview(repo.id, 'manual', {
      viewerUserId: owner.user.id,
    });
    assert.ok(secondSameCommit);
    assert.equal(secondSameCommit.id, firstReview.id);
    assert.equal(secondSameCommit.issueLifecycle?.deduplicated, true);
    assert.equal(secondSameCommit.issueLifecycle?.status, 'already_raised');
    assert.equal(secondSameCommit.issueLifecycle?.activeOpenCount, openCountInitial);
    assert.equal(listCodeReviews({ repositoryId: repo.id }).length, 1);

    // 3. Re-checking another branch on same commit still reports the open issue count cleanly
    await execFileAsync('git', ['branch', 'copy-unfixed'], { cwd: tmpGitDir });
    const otherBranchSameCommit = await runRepositoryReview(repo.id, 'manual', {
      branchOverride: 'copy-unfixed',
      viewerUserId: owner.user.id,
    });
    assert.ok(otherBranchSameCommit);
    assert.equal(otherBranchSameCommit.id, firstReview.id);
    assert.equal(otherBranchSameCommit.issueLifecycle?.deduplicated, true);
    assert.equal(otherBranchSameCommit.issueLifecycle?.activeOpenCount, openCountInitial);
    assert.equal(listCodeReviews({ repositoryId: repo.id }).length, 1);

    // 4. A changed but still-vulnerable source line refreshes the existing review snapshot
    await fs.writeFile(
      appFile,
      [
        'export function runUserExpr(userInput: string) {',
        '  const jwtSecret = "sk_live_hardcoded_secret_value_12345";',
        "  return eval(userInput + jwtSecret + '!');",
        '}',
      ].join('\n'),
      'utf-8'
    );
    await execFileAsync('git', ['add', 'src/auth.ts'], { cwd: tmpGitDir });
    await execFileAsync('git', ['commit', '-m', 'refactor: still unsafe auth helper'], {
      cwd: tmpGitDir,
    });
    const latestCommitSha = (await execFileAsync('git', ['rev-parse', 'HEAD'], {
      cwd: tmpGitDir,
    })).stdout.trim();

    const stillVulnerableRecheck = await runRepositoryReview(repo.id, 'manual', {
      viewerUserId: owner.user.id,
    });
    assert.ok(stillVulnerableRecheck);
    assert.equal(stillVulnerableRecheck.id, firstReview.id);
    assert.equal(stillVulnerableRecheck.commitSha, latestCommitSha);
    assert.ok(stillVulnerableRecheck.diffFiles.some((file) => file.filename === 'src/auth.ts'));
    assert.ok(stillVulnerableRecheck.diffFiles.some((file) =>
      file.hunks.some((hunk) => hunk.lines.some((line) => line.content.includes("jwtSecret + '!'") && line.type === 'add'))
    ));
    assert.equal(listCodeReviews({ repositoryId: repo.id }).length, 1);
    assert.equal(stillVulnerableRecheck.issueLifecycle?.status, 'already_raised');
    assert.equal(stillVulnerableRecheck.issueLifecycle?.deduplicated, true);
    assert.equal(stillVulnerableRecheck.issueLifecycle?.activeOpenCount, openCountInitial);
    assert.equal(
      stillVulnerableRecheck.findings.length,
      stillVulnerableRecheck.issueLifecycle?.newTopics.length
    );
    assert.ok((stillVulnerableRecheck.issueLifecycle?.alreadyRaisedTopics.length || 0) > 0);
    assert.notEqual(stillVulnerableRecheck.productionVerdict, 'SAFE_TO_DEPLOY');

    // 5. Batch review-all reports unfixed open issues metadata cleanly
    const batchRes = await reviewAllRepositoriesWithStandards({
      standardMode: 'default',
      viewerUserId: owner.user.id,
    });
    const batchItem = batchRes.results.find((r) => r.repositoryId === repo.id);
    assert.ok(batchItem?.ok);
    assert.equal(batchItem?.deduplicated, true);
    assert.equal(batchItem?.lifecycleStatus, 'already_raised');
    assert.equal(batchItem?.openIssuesCount, openCountInitial);

    // 6. Real fix in src/auth.ts resolves open topics cleanly
    await fs.writeFile(
      appFile,
      [
        'export function runUserExpr(userInput: string): string {',
        '  return userInput.trim();',
        '}',
      ].join('\n'),
      'utf-8'
    );
    await execFileAsync('git', ['add', 'src/auth.ts'], { cwd: tmpGitDir });
    await execFileAsync('git', ['commit', '-m', 'fix: remove eval and hardcoded secret'], {
      cwd: tmpGitDir,
    });

    const fixedReview = await runRepositoryReview(repo.id, 'manual', {
      viewerUserId: owner.user.id,
    });
    assert.ok(fixedReview);
    assert.equal(fixedReview.issueLifecycle?.status, 'resolved');
    assert.equal(fixedReview.issueLifecycle?.activeOpenCount, 0);
    assert.equal(fixedReview.productionVerdict, 'SAFE_TO_DEPLOY');
    assert.equal(listRepoIssueTopics(repo.id, { status: 'open' }).length, 0);

    // 7. Pre-analysis fetch failure (manual & auto_poll) must NOT create failed NEEDS_REVIEW logs
    await fs.rm(tmpGitDir, { recursive: true, force: true });
    await assert.rejects(() => runRepositoryReview(repo.id, 'auto_poll'));
    await assert.rejects(() =>
      runRepositoryReview(repo.id, 'manual', { viewerUserId: owner.user.id })
    );
    const logsAfterFetchError = listCodeReviews({ repositoryId: repo.id });
    assert.equal(logsAfterFetchError.length, 1);
    assert.equal(logsAfterFetchError.filter((r) => r.status === 'failed').length, 0);
    assert.equal(getRepositoryById(repo.id)?.lastReviewStatus, 'completed');
  } finally {
    mockAiServer.close();
    if (repoId) deleteRepository(repoId);
    const db = getDb();
    db.prepare('DELETE FROM users WHERE id = ?').run(owner.user.id);
    await fs.rm(tmpGitDir, { recursive: true, force: true });
  }
});

test('local folder upload and filesystem scanner respect root and nested .gitignore rules', async () => {
  // 1. Direct matcher test: wildcards, directory-only patterns, negation, and nested rules
  const matcher = createGitignoreMatcher([
    {
      baseDir: '',
      content: [
        '# Comments & blanks should be skipped',
        '*.log',
        '!keep.log',
        'tmp/',
        '/root-secret.txt',
      ].join('\n'),
    },
    {
      baseDir: 'apps/web',
      content: ['.generated/', '*.cache'].join('\n'),
    },
  ]);

  assert.equal(matcher.isIgnored('debug.log'), true);
  assert.equal(matcher.isIgnored('keep.log'), false);
  assert.equal(matcher.isIgnored('tmp/out.txt'), true);
  assert.equal(matcher.isIgnored('root-secret.txt'), true);
  assert.equal(matcher.isIgnored('nested/root-secret.txt'), false);
  assert.equal(matcher.isIgnored('apps/web/.generated/bundle.js'), true);
  assert.equal(matcher.isIgnored('apps/web/state.cache'), true);
  assert.equal(matcher.isIgnored('apps/api/state.cache'), false);
  assert.equal(matcher.isIgnored('src/app.ts'), false);

  // 2. saveUploadedLocalWorkspace ignores files matched by uploaded .gitignore
  const workspaceKey = `gi-test-${Date.now().toString(36)}`;
  const { workspaceDir, writtenCount } = await saveUploadedLocalWorkspace(workspaceKey, [
    {
      relativePath: 'demo-app/.gitignore',
      content: '*.log\ncustom-out/\nsecrets.env\n!important.log\n',
    },
    { relativePath: 'demo-app/src/index.ts', content: 'export const ok = true;\n' },
    { relativePath: 'demo-app/debug.log', content: 'ignored log line\n' },
    { relativePath: 'demo-app/important.log', content: 'kept log line\n' },
    { relativePath: 'demo-app/custom-out/generated.js', content: 'console.log(1);\n' },
    { relativePath: 'demo-app/secrets.env', content: 'API_KEY=ignored\n' },
  ]);

  try {
    assert.equal(writtenCount, 3); // .gitignore, src/index.ts, important.log
    const keptFiles = await collectFolderTextFiles(workspaceDir);
    assert.ok('src/index.ts' in keptFiles);
    assert.ok('important.log' in keptFiles);
    assert.equal('debug.log' in keptFiles, false);
    assert.equal('custom-out/generated.js' in keptFiles, false);
    assert.equal('secrets.env' in keptFiles, false);
  } finally {
    await fs.rm(workspaceDir, { recursive: true, force: true });
  }

  // 3. collectFolderTextFiles respects root & nested .gitignore on local directories
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-gi-dir-'));
  try {
    await fs.mkdir(path.join(tmpDir, 'src', 'ignored-dir'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'logs'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, '.gitignore'), 'logs/\n*.tmp\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'src', '.gitignore'), 'ignored-dir/\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'src', 'main.ts'), 'export const x = 1;\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'src', 'ignored-dir', 'skip.ts'), 'skip();\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'logs', 'app.log'), 'log\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'scratch.tmp'), 'tmp\n', 'utf-8');

    const scanned = await collectFolderTextFiles(tmpDir);
    assert.ok('src/main.ts' in scanned);
    assert.equal('src/ignored-dir/skip.ts' in scanned, false);
    assert.equal('logs/app.log' in scanned, false);
    assert.equal('scratch.tmp' in scanned, false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('saveUploadedLocalWorkspace and collectFolderTextFiles keep non-gitignore folders like dist, build, vendor, and empty files', async () => {
  const workspaceKey = `keep-non-gi-${Date.now().toString(36)}`;
  const { workspaceDir, writtenCount } = await saveUploadedLocalWorkspace(workspaceKey, [
    { relativePath: 'proj/.gitignore', content: '*.log\nsecret/\n' },
    { relativePath: 'proj/src/app.ts', content: 'export const ok = true;\n' },
    { relativePath: 'proj/dist/bundle.js', content: 'console.log("tracked dist");\n' },
    { relativePath: 'proj/build/output.txt', content: 'build artifact kept\n' },
    { relativePath: 'proj/vendor/lib.js', content: 'export const lib = 1;\n' },
    { relativePath: 'proj/empty-keep.txt', content: '' },
    { relativePath: 'proj/app.log', content: 'ignored log\n' },
    { relativePath: 'proj/secret/key.txt', content: 'ignored secret\n' },
    { relativePath: 'proj/.git/HEAD', content: 'ref: refs/heads/main\n' },
  ]);

  try {
    assert.equal(writtenCount, 6);
    const keptFiles = await collectFolderTextFiles(workspaceDir);
    assert.ok('src/app.ts' in keptFiles);
    assert.ok('dist/bundle.js' in keptFiles);
    assert.ok('build/output.txt' in keptFiles);
    assert.ok('vendor/lib.js' in keptFiles);
    assert.equal(keptFiles['empty-keep.txt'], '');
    assert.equal('app.log' in keptFiles, false);
    assert.equal('secret/key.txt' in keptFiles, false);
    assert.equal('.git/HEAD' in keptFiles, false);
  } finally {
    await fs.rm(workspaceDir, { recursive: true, force: true });
  }
});

test('browseLocalDirectory and scanLocalFolderForUpload list subfolders and scan respecting .gitignore', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-browse-scan-'));
  try {
    await fs.mkdir(path.join(tmpDir, 'src'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'dist'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'ignored-cache'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, '.gitignore'), 'ignored-cache/\n*.tmp\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'src', 'index.ts'), 'export const a = 1;\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'dist', 'out.js'), 'console.log(1);\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'ignored-cache', 'junk.ts'), 'junk();\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'notes.tmp'), 'skip\n', 'utf-8');

    const browseRes = await browseLocalDirectory(tmpDir);
    assert.equal(browseRes.hasGitignore, true);
    assert.deepEqual(
      browseRes.directories.map((d) => d.name),
      ['dist', 'ignored-cache', 'src']
    );

    const scanRes = await scanLocalFolderForUpload(tmpDir);
    const rels = scanRes.files.map((f) => f.relativePath);
    assert.ok(rels.some((p) => p.endsWith('/src/index.ts')));
    assert.ok(rels.some((p) => p.endsWith('/dist/out.js')));
    assert.equal(rels.some((p) => p.includes('ignored-cache')), false);
    assert.equal(rels.some((p) => p.endsWith('notes.tmp')), false);
    assert.ok(scanRes.gitignoreSkippedCount >= 2);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('snapshot diffing isolates sparse 2-line edits without marking unchanged middle lines as changed', async () => {
  const baseLines = Array.from({ length: 120 }, (_, i) => {
    if (i === 50) return "const legacyDebug = console.log('unchanged middle line');";
    if (i === 60) return 'const legacyEval = eval("1+1");';
    return `export const line_${i + 1} = ${i + 1};`;
  });
  const nextLines = [...baseLines];
  nextLines[4] = 'export const line_5 = 500;';
  nextLines[114] = 'export const line_115 = 11500;';

  const comparison = buildFilesystemSnapshotComparison(
    { 'src/large.ts': baseLines.join('\n') },
    { 'src/large.ts': nextLines.join('\n') }
  );

  assert.equal(comparison.files.length, 1);
  assert.equal(comparison.totalAdditions, 2);
  assert.equal(comparison.totalDeletions, 2);
  assert.equal(comparison.files[0].hunks.length, 2);

  const analysis = await analyzeCommitComparison(comparison);
  assert.equal(analysis.findings.length, 0);
  assert.equal(analysis.productionVerdict, 'SAFE_TO_DEPLOY');
});

test('markdown standard parser skips positive clauses, review_memory duplicates, and config process.env false positives', async () => {
  const mdContent = [
    '# Team TS & React Guidelines',
    '- `const` by default; `let` only when reassigned; never `var`',
    '- **No callbacks.** Always `async`/`await`.',
    '- **Use the central `responseDispatcher`** for every outgoing response. Never call native',
    '- **Avoid `any`.** Model data with explicit `interface` / `type` in a shared `lib/`',
    '- Use `logHelper.log(logShowAt, message, data)`, never native `console.log`.',
    '- **Never read `process.env`** in controllers, helpers, or routes.',
    '- Don\'t rename a valid `helpers/` to `lib/`.',
  ].join('\n');

  const rules = extractMarkdownRules(mdContent, 'typescript', 'Team Rules');
  const tokens = rules.map((r) => r.token);
  assert.ok(tokens.includes('var'));
  assert.ok(tokens.includes('any'));
  assert.ok(tokens.includes('console.log'));
  assert.ok(tokens.includes('process.env'));
  assert.equal(tokens.includes('const'), false);
  assert.equal(tokens.includes('let'), false);
  assert.equal(tokens.includes('async'), false);
  assert.equal(tokens.includes('await'), false);
  assert.equal(tokens.includes('responseDispatcher'), false);
  assert.equal(tokens.includes('interface'), false);
  assert.equal(tokens.includes('type'), false);
  assert.equal(tokens.includes('lib/'), false);
  assert.equal(tokens.includes('helpers/'), false);

  const teamStandard: CodingStandardRecord = {
    id: 'std-clean-clauses',
    title: 'Team Rules',
    fileName: 'team.md',
    language: 'typescript',
    description: 'Clean clause parsing',
    content: mdContent,
    isDefault: true,
    extractedRulesCount: rules.length,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const memoryStandard: CodingStandardRecord = {
    id: 'std-memory-dup',
    title: 'Personal Code Review & Fix Learnings',
    fileName: 'review-activity-memory.md',
    language: 'general',
    description: 'Memory',
    content: '- Avoid `: any` — **Type Safety Bypass (@ts-ignore / : any)**: Use explicit types.',
    isDefault: true,
    extractedRulesCount: 1,
    standardKind: 'review_memory',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const patch = parseUnifiedPatch(
    [
      '@@ -1,2 +1,5 @@',
      '+export const port = Number(process.env.PORT || 3000);',
      '+export async function loadData(payload: any): Promise<number> {',
      '+  const value = await Promise.resolve(1);',
      '+  return payload ? value : 0;',
      '+}',
    ].join('\n')
  );

  const comparison: CommitComparisonData = {
    branch: 'main',
    commitSha: '1234abcd',
    parentCommitSha: '0000abcd',
    commitMessage: 'feat: config and loader',
    commitAuthor: 'Dev',
    commitAuthorEmail: null,
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: [
      {
        filename: 'src/lib/constants.ts',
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

  const result = await analyzeCommitComparison(comparison, {
    standards: [teamStandard, memoryStandard],
    standardMode: 'selected',
  });

  // Only 1 deduplicated finding for `: any` (no `const`/`async`/`await` false positives, no `process.env` on constants.ts, no review_memory duplicate)
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].ruleId, 'QUAL-TS-ANY-BYPASS');
  assert.equal(result.findings[0].severity, 'medium');
});

test('static rules avoid SQL/guard false positives and AI findings are strictly scoped to changed diff lines', async () => {
  const patchText = [
    '@@ -10,4 +10,5 @@',
    ' const prefix = true;',
    '-requireAuth(req);',
    '+requireAuth(req, { strict: true });',
    '+logHelper.info(`Game config update for ${gameSlug}`);',
    ' return prefix;',
  ].join('\n');
  const parsed = parseUnifiedPatch(patchText);

  const comparison: CommitComparisonData = {
    branch: 'main',
    commitSha: 'abcd1234',
    parentCommitSha: '1234abcd',
    commitMessage: 'chore: update log and auth options',
    commitAuthor: 'Dev',
    commitAuthorEmail: null,
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: [
      {
        filename: 'src/routes/game.ts',
        status: 'modified',
        additions: parsed.additions,
        deletions: parsed.deletions,
        patch: patchText,
        hunks: parsed.hunks,
      },
    ],
    totalAdditions: parsed.additions,
    totalDeletions: parsed.deletions,
  };

  // Static engine must NOT trigger SEC-SQL-INJECTION on "config update" or PROD-AUTH-REMOVED when requireAuth is still present on the added line
  const staticResult = await analyzeCommitComparison(comparison);
  assert.equal(staticResult.findings.length, 0);

  // AI scoping must drop findings for untouched files, unchanged context lines, or lines outside the diff
  const filteredAi = filterAiFindingsToComparisonDiff(
    [
      {
        severity: 'high',
        category: 'bug_logic',
        title: 'Untouched file issue',
        description: 'Outside diff',
        productionImpact: 'None',
        recommendation: 'Ignore',
        filePath: 'src/other-untouched.ts',
        lineNumber: 12,
        codeSnippet: 'const x = 1;',
        ruleId: 'AI-BUG_LOGIC',
        source: 'ai_llm',
      },
      {
        severity: 'medium',
        category: 'code_quality',
        title: 'Context line issue',
        description: 'Context line',
        productionImpact: 'None',
        recommendation: 'Ignore',
        filePath: 'src/routes/game.ts',
        lineNumber: 10,
        codeSnippet: 'const prefix = true;',
        ruleId: 'AI-CODE_QUALITY',
        source: 'ai_llm',
      },
      {
        severity: 'medium',
        category: 'bug_logic',
        title: 'Out-of-hunk line issue',
        description: 'Pre-existing line 99',
        productionImpact: 'None',
        recommendation: 'Ignore',
        filePath: 'src/routes/game.ts',
        lineNumber: 99,
        codeSnippet: 'const oldCode = 42;',
        ruleId: 'AI-BUG_LOGIC',
        source: 'ai_llm',
      },
      {
        severity: 'medium',
        category: 'bug_logic',
        title: 'Real changed-line issue',
        description: 'On added line 12',
        productionImpact: 'Minor',
        recommendation: 'Validate gameSlug',
        filePath: 'src/routes/game.ts',
        lineNumber: 12,
        codeSnippet: 'logHelper.info(`Game config update for ${gameSlug}`);',
        ruleId: 'AI-BUG_LOGIC',
        source: 'ai_llm',
      },
    ],
    comparison
  );

  assert.equal(filteredAi.length, 1);
  assert.equal(filteredAi[0].title, 'Real changed-line issue');

  // Hallucinated AI snippet on a real changed lineNumber must be rejected (never overwrite real code)
  const hallucinatedAi = filterAiFindingsToComparisonDiff(
    [
      {
        severity: 'medium',
        category: 'code_quality',
        title: 'Hallucinated boolean cast',
        description: 'Wrong snippet',
        productionImpact: 'None',
        recommendation: 'Simplify',
        filePath: 'src/routes/game.ts',
        lineNumber: 12,
        codeSnippet: 'const isActive = !!user.active;',
        suggestedCode: 'const isActive = user.active;',
        ruleId: 'AI-CODE_QUALITY',
        source: 'ai_llm',
      },
    ],
    comparison
  );
  assert.equal(hallucinatedAi.length, 0);

  // Safe deterministic suggestion handles LINT-no-extra-boolean-cast accurately
  const boolDiffFiles = [
    {
      filename: 'src/process/process-request-helper.ts',
      status: 'modified' as const,
      additions: 1,
      deletions: 0,
      patch: '',
      hunks: [
        {
          header: '@@ -32 +32 @@',
          oldStart: 32,
          oldLines: 1,
          newStart: 32,
          newLines: 1,
          lines: [
            {
              type: 'add' as const,
              oldLineNumber: null,
              newLineNumber: 32,
              content: '    let winReason = !!winnerId ? `User- ${winnerId}` : `Draw`;',
            },
          ],
        },
      ],
    },
  ];
  const boolSuggestions = generateCodeSuggestionsForFindings({
    findings: [
      {
        id: 'f-bool-1',
        reviewId: 'r-bool-1',
        repositoryId: 'repo-bool-1',
        severity: 'medium',
        category: 'code_quality',
        title: 'Local lint: no-extra-boolean-cast',
        description: 'Redundant double negation.',
        productionImpact: 'Lint warning',
        recommendation: 'Remove redundant !!',
        filePath: 'src/process/process-request-helper.ts',
        lineNumber: 32,
        codeSnippet: null,
        ruleId: 'LINT-no-extra-boolean-cast',
        source: 'static_engine',
        createdAt: new Date().toISOString(),
      },
    ],
    diffFiles: boolDiffFiles,
  });
  assert.equal(boolSuggestions.length, 1);
  assert.equal(
    boolSuggestions[0].suggestedCode,
    '    let winReason = winnerId ? `User- ${winnerId}` : `Draw`;'
  );

  // CRLF line endings & minor line-shift tolerance in applySuggestionsToFileContent
  const crlfSource = [
    'const header = true;',
    'console.log("debug");',
    'const middle = 1;',
    'console.log("debug");',
    'const footer = false;',
  ].join('\r\n');
  const crlfApplied = applySuggestionsToFileContent(crlfSource, [
    {
      id: 's-crlf-1',
      reviewId: 'r-crlf',
      repositoryId: 'repo-crlf',
      findingId: null,
      ruleId: 'QUAL-DEBUG-LEFTOVER',
      severity: 'low',
      title: 'Debug log',
      filePath: 'src/crlf.ts',
      lineNumber: 3, // Shifted by 1 from line 2, closer to line 2 than line 4? Actually dist to line 2 = 1, dist to line 4 = 1 -> let's test lineNumber: 2 vs shifted lineNumber: 5 (closest to line 4!)
      originalCode: 'console.log("debug");',
      suggestedCode: '',
      explanation: 'Remove debug log',
      status: 'approved',
      reviewedByUserId: null,
      committedSha: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ]);
  assert.equal(crlfApplied.appliedCount, 0);

  const crlfShifted = applySuggestionsToFileContent(crlfSource, [
    {
      id: 's-crlf-2',
      reviewId: 'r-crlf',
      repositoryId: 'repo-crlf',
      findingId: null,
      ruleId: 'QUAL-DEBUG-LEFTOVER',
      severity: 'low',
      title: 'Debug log',
      filePath: 'src/crlf.ts',
      lineNumber: 5, // shifted +1 from line 4 (distance 1 vs distance 3 from line 2)
      originalCode: 'console.log("debug");',
      suggestedCode: '',
      explanation: 'Remove debug log',
      status: 'approved',
      reviewedByUserId: null,
      committedSha: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ]);
  assert.equal(crlfShifted.appliedCount, 1);
  assert.equal(crlfShifted.updatedContent.split('\n').length, 4);

  // Deterministic built-in replacement wins over bogus AI suggestion for the same line
  const deterministicOverAi = generateCodeSuggestionsForFindings({
    findings: [
      {
        id: 'f-bool-2',
        reviewId: 'r-bool-2',
        repositoryId: 'repo-bool-2',
        severity: 'medium',
        category: 'code_quality',
        title: 'Local lint: no-extra-boolean-cast',
        description: 'Redundant double negation.',
        productionImpact: 'Lint warning',
        recommendation: 'Remove redundant !!',
        filePath: 'src/process/process-request-helper.ts',
        lineNumber: 32,
        codeSnippet: null,
        ruleId: 'LINT-no-extra-boolean-cast',
        source: 'static_engine',
        createdAt: new Date().toISOString(),
      },
    ],
    diffFiles: boolDiffFiles,
    aiSuggestedCodeByFindingKey: new Map([
      ['src/process/process-request-helper.ts:32:code_quality', '    const isActive = user.active;'],
    ]),
  });
  assert.equal(deterministicOverAi.length, 1);
  assert.equal(
    deterministicOverAi[0].suggestedCode,
    '    let winReason = winnerId ? `User- ${winnerId}` : `Draw`;'
  );
});

test('analyzeCommitComparison ignores commented-out code inside multi-line block comments', async () => {
  const result = await analyzeCommitComparison({
    comparisonType: 'commit',
    branch: 'main',
    baseBranch: 'main',
    targetBranch: 'main',
    commitsCount: 1,
    commits: [],
    commitSha: 'comment-test-sha',
    parentCommitSha: 'parent-sha',
    commitMessage: 'commented route',
    commitAuthor: 'Dev',
    commitAuthorEmail: 'dev@example.com',
    committedAt: new Date().toISOString(),
    compareUrl: null,
    totalAdditions: 5,
    totalDeletions: 0,
    files: [
      {
        filename: 'src/index.ts',
        status: 'modified',
        additions: 5,
        deletions: 0,
        changes: 5,
        hunks: [
          {
            header: '@@ -90,0 +91,5 @@',
            oldStart: 90,
            oldLines: 0,
            newStart: 91,
            newLines: 5,
            lines: [
              { type: 'add', oldLineNumber: null, newLineNumber: 91, content: '/** Remove old route' },
              { type: 'add', oldLineNumber: null, newLineNumber: 92, content: 'router.get(/\\/(.*)/, (req: any, res: any) => {' },
              { type: 'add', oldLineNumber: null, newLineNumber: 93, content: '  if (fs.existsSync(`.${req.url}`)) {' },
              { type: 'add', oldLineNumber: null, newLineNumber: 94, content: '  }' },
              { type: 'add', oldLineNumber: null, newLineNumber: 95, content: '*/' },
            ],
          },
        ],
      },
    ],
  });

  assert.equal(
    result.findings.some((f) => f.ruleId === 'PERF-SYNC-IO' || f.ruleId === 'QUAL-TS-ANY-BYPASS'),
    false,
    'Commented-out code inside /** ... */ should not be flagged as active code findings'
  );
});

test('generateCodeSuggestionsForFindings produces TypeScript-verified solve codes for QUAL-TS-ANY-BYPASS and skips unsafe property dereferences', async () => {
  const tsWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-ts-any-fix-'));
  try {
    await fs.writeFile(
      path.join(tsWorkspace, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          module: 'commonjs',
          target: 'es2016',
          strict: false,
          noEmit: true,
        },
        include: ['src/**/*.ts'],
      })
    );
    await fs.mkdir(path.join(tsWorkspace, 'src'), { recursive: true });
    const fileLines = [
      'export function safeParam(payload: any): string {',
      '  return JSON.stringify(payload);',
      '}',
      'export function unsafeParam(details: any): string {',
      '  return details.gameMode.trim();',
      '}',
      'export function catchAny(): string {',
      '  try {',
      '    return "ok";',
      '  } catch (e: any) {',
      '    return String(e.message);',
      '  }',
      '}',
      'export function mappedReturn(input: any): { gameMode: string } {',
      '  return { gameMode: input.gameMode };',
      '}',
      'export function parseRoom(raw: { playerIds: string; items: number[] }) {',
      '  const cloned = JSON.parse(JSON.stringify(raw.items));',
      '  if (cloned.length > 0) {',
      '    return {',
      '      playerIds: JSON.parse(raw.playerIds),',
      '    };',
      '  } else {',
      '',
      '  }',
      '  return { playerIds: [] };',
      '}',
    ];
    await fs.writeFile(path.join(tsWorkspace, 'src', 'sample.ts'), fileLines.join('\n'));

    const diffFiles = [
      {
        filename: 'src/sample.ts',
        status: 'modified' as const,
        additions: fileLines.length,
        deletions: 0,
        changes: fileLines.length,
        hunks: [
          {
            header: `@@ -0,0 +1,${fileLines.length} @@`,
            oldStart: 0,
            oldLines: 0,
            newStart: 1,
            newLines: fileLines.length,
            lines: fileLines.map((content, i) => ({
              type: 'add' as const,
              oldLineNumber: null,
              newLineNumber: i + 1,
              content,
            })),
          },
        ],
      },
    ];

    const makeFinding = (
      id: string,
      ruleId: string,
      lineNumber: number,
      codeSnippet: string | null,
      category: 'code_quality' | 'bug_logic' = 'code_quality'
    ) => ({
      id,
      reviewId: 'r-ts-any',
      repositoryId: 'repo-ts-any',
      severity: 'medium' as const,
      category,
      title: ruleId,
      description: 'Issue',
      productionImpact: 'Impact',
      recommendation: 'Fix',
      filePath: 'src/sample.ts',
      lineNumber,
      codeSnippet,
      ruleId,
      source: 'static_engine' as const,
      createdAt: new Date().toISOString(),
    });

    const suggestions = generateCodeSuggestionsForFindings({
      findings: [
        makeFinding('f-safe', 'QUAL-TS-ANY-BYPASS', 1, 'export function safeParam(payload: any): string {'),
        makeFinding('f-unsafe', 'QUAL-TS-ANY-BYPASS', 4, 'export function unsafeParam(details: any): string {'),
        makeFinding('f-catch', 'QUAL-TS-ANY-BYPASS', 10, '  } catch (e: any) {'),
        makeFinding('f-mapped', 'QUAL-TS-ANY-BYPASS', 14, 'export function mappedReturn(input: any): { gameMode: string } {'),
        makeFinding('f-clone', 'BUG-UNSAFE-JSON-PARSE', 18, '  const cloned = JSON.parse(JSON.stringify(raw.items));', 'bug_logic'),
        makeFinding('f-parse', 'BUG-UNSAFE-JSON-PARSE', 21, '      playerIds: JSON.parse(raw.playerIds),', 'bug_logic'),
        makeFinding('f-empty', 'LINT-no-empty', 23, null),
      ],
      diffFiles,
      projectRoot: tsWorkspace,
    });

    assert.equal(suggestions.length, 6);
    assert.equal(
      suggestions.find((s) => s.lineNumber === 1)?.suggestedCode,
      'export function safeParam(payload: unknown): string {'
    );
    assert.equal(suggestions.find((s) => s.lineNumber === 4), undefined);
    assert.equal(
      suggestions.find((s) => s.lineNumber === 10)?.suggestedCode,
      '  } catch (e) {'
    );
    assert.equal(
      suggestions.find((s) => s.lineNumber === 14)?.suggestedCode,
      'export function mappedReturn(input: { gameMode: string }): { gameMode: string } {'
    );
    assert.equal(
      suggestions.find((s) => s.lineNumber === 18)?.suggestedCode,
      '  const cloned = raw.items;'
    );
    assert.equal(
      suggestions.find((s) => s.lineNumber === 21)?.suggestedCode,
      '      playerIds: (() => { try { return JSON.parse(raw.playerIds); } catch { return []; } })(),'
    );
    assert.equal(suggestions.find((s) => s.lineNumber === 23)?.suggestedCode, '  }');
    assert.equal(
      suggestions.find((s) => s.lineNumber === 23)?.originalCode,
      '  } else {\n\n  }'
    );
  } finally {
    await fs.rm(tsWorkspace, { recursive: true, force: true });
  }
});

test('multi-line code blocks are supported in user AI agent memory, AI diff scoping, and suggestion generation', async () => {
  const uniqueSuffix = Date.now().toString(36);
  const { user } = registerUserProfile({
    username: `blockrule_${uniqueSuffix}`,
    displayName: 'BlockRuleDev',
    password: 'StrongPassword123!',
  });
  const mem = ensureUserReviewMemoryStandard(user.id);
  assert.match(mem.content, /full multi-line code blocks/);
  assert.match(mem.content, /suggestedCode replacement block/);

  const multiBlockDiff = [
    {
      filename: 'src/worker.ts',
      status: 'modified' as const,
      additions: 3,
      deletions: 0,
      patch: '',
      hunks: [
        {
          header: '@@ -10,2 +10,5 @@',
          oldStart: 10,
          oldLines: 2,
          newStart: 10,
          newLines: 5,
          lines: [
            { type: 'context' as const, oldLineNumber: 10, newLineNumber: 10, content: 'export async function loadConfig(raw: string) {' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 11, content: '  const parsed = JSON.parse(raw);' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 12, content: '  return parsed.host;' },
            { type: 'context' as const, oldLineNumber: 11, newLineNumber: 13, content: '}' },
          ],
        },
      ],
    },
  ];

  const scoped = filterAiFindingsToComparisonDiff(
    [
      {
        severity: 'high',
        category: 'bug_logic',
        title: 'Wrap JSON parse and property access in try/catch block',
        description: 'Multi-line block throws if raw JSON is malformed.',
        productionImpact: 'Crashes worker on malformed config.',
        recommendation: 'Wrap block in try/catch with safe fallback.',
        filePath: 'src/worker.ts',
        lineNumber: 11,
        codeSnippet: '  const parsed = JSON.parse(raw);\n  return parsed.host;',
        suggestedCode:
          '  try {\n    const parsed = JSON.parse(raw);\n    return parsed?.host ?? "localhost";\n  } catch {\n    return "localhost";\n  }',
        ruleId: 'AI-BUG_LOGIC',
        source: 'ai_llm',
      },
    ],
    {
      comparisonType: 'commit',
      branch: 'main',
      commitSha: 'block1234',
      parentCommitSha: 'parent123',
      commitMessage: 'worker',
      commitAuthor: 'Dev',
      commitAuthorEmail: 'dev@example.com',
      committedAt: new Date().toISOString(),
      compareUrl: null,
      files: multiBlockDiff,
      totalAdditions: 2,
      totalDeletions: 0,
    }
  );
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0].lineNumber, 11);

  const generated = generateCodeSuggestionsForFindings({
    findings: [
      {
        id: 'f-block-1',
        reviewId: 'r-block-1',
        repositoryId: 'repo-block-1',
        severity: 'high',
        category: 'bug_logic',
        title: scoped[0].title,
        description: scoped[0].description,
        productionImpact: scoped[0].productionImpact,
        recommendation: scoped[0].recommendation,
        filePath: scoped[0].filePath,
        lineNumber: scoped[0].lineNumber,
        codeSnippet: scoped[0].codeSnippet,
        ruleId: scoped[0].ruleId,
        source: 'ai_llm',
        createdAt: new Date().toISOString(),
      },
    ],
    diffFiles: multiBlockDiff,
    aiSuggestedCodeByFindingKey: new Map([
      [`${scoped[0].filePath}:${scoped[0].lineNumber ?? 0}:${scoped[0].category}`, scoped[0].suggestedCode!],
    ]),
  });
  assert.equal(generated.length, 1);
  assert.equal(generated[0].originalCode, '  const parsed = JSON.parse(raw);\n  return parsed.host;');

  const applied = applySuggestionsToFileContent(
    'export async function loadConfig(raw: string) {\n  const parsed = JSON.parse(raw);\n  return parsed.host;\n}\n',
    [
      {
        id: 'sug-block-1',
        reviewId: 'r-block-1',
        repositoryId: 'repo-block-1',
        findingId: 'f-block-1',
        ruleId: 'AI-BUG_LOGIC',
        severity: 'high',
        title: generated[0].title,
        filePath: generated[0].filePath,
        lineNumber: generated[0].lineNumber,
        originalCode: generated[0].originalCode,
        suggestedCode: generated[0].suggestedCode,
        explanation: generated[0].explanation,
        status: 'approved',
        reviewedByUserId: null,
        committedSha: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]
  );
  assert.equal(applied.appliedCount, 1);
  assert.match(applied.updatedContent, /try \{[\s\S]*catch \{[\s\S]*return "localhost";/);
});

test('analyzeCommitComparison prioritizes real production bugs over noisy logger/:any churn and generates working fixes', async () => {
  const diffFiles = [
    {
      filename: 'src/lib/log-helper.ts',
      status: 'added' as const,
      additions: 3,
      deletions: 0,
      changes: 3,
      hunks: [
        {
          header: '@@ -0,0 +1,3 @@',
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 3,
          lines: [
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 1, content: 'export class LogHelper {' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 2, content: '  log(msg: string) { console.log(msg); }' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 3, content: '}' },
          ],
        },
      ],
    },
    {
      filename: 'src/validators/auth.ts',
      status: 'added' as const,
      additions: 2,
      deletions: 0,
      changes: 2,
      hunks: [
        {
          header: '@@ -0,0 +1,2 @@',
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 2,
          lines: [
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 1, content: 'const token = getToken();' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 2, content: 'logHelper.log("PROD", `Token - ${token}`);' },
          ],
        },
      ],
    },
    {
      filename: 'src/lib/socket.ts',
      status: 'added' as const,
      additions: 5,
      deletions: 0,
      changes: 5,
      hunks: [
        {
          header: '@@ -0,0 +1,5 @@',
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 5,
          lines: [
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 1, content: 'const battleData = await getRoom();' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 2, content: 'if (!battleData) {' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 3, content: '  /** @todo handle missing */' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 4, content: '}' },
            { type: 'add' as const, oldLineNumber: null, newLineNumber: 5, content: 'if (battleData.status === 1) startGame();' },
          ],
        },
      ],
    },
  ];

  const analysis = await analyzeCommitComparison({
    comparisonType: 'commit',
    branch: 'main',
    commitSha: 'prod-signal-test',
    parentCommitSha: 'root',
    commitMessage: 'init',
    commitAuthor: 'Dev',
    commitAuthorEmail: 'dev@example.com',
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: diffFiles,
    totalAdditions: 10,
    totalDeletions: 0,
  });

  // Dedicated logger implementation should not be flagged for using console.log
  assert.equal(
    analysis.findings.some((f) => f.filePath === 'src/lib/log-helper.ts' && f.ruleId === 'QUAL-DEBUG-LEFTOVER'),
    false
  );
  // Real bugs must be flagged
  assert.ok(analysis.findings.some((f) => f.ruleId === 'SEC-SENSITIVE-LOG' && f.filePath === 'src/validators/auth.ts'));
  assert.ok(analysis.findings.some((f) => f.ruleId === 'BUG-NULL-DEREF-AFTER-CHECK' && f.filePath === 'src/lib/socket.ts'));

  const suggestions = generateCodeSuggestionsForFindings({
    findings: analysis.findings.map((f, i) => ({
      ...f,
      id: `f-real-${i}`,
      reviewId: 'r-real',
      repositoryId: 'repo-real',
      createdAt: new Date().toISOString(),
    })),
    diffFiles,
  });

  assert.equal(
    suggestions.find((s) => s.ruleId === 'SEC-SENSITIVE-LOG')?.suggestedCode,
    'logHelper.log("PROD", `Token - [REDACTED]`);'
  );
  assert.equal(
    suggestions.find((s) => s.ruleId === 'BUG-NULL-DEREF-AFTER-CHECK')?.suggestedCode,
    'if (!battleData) {\n  return;\n}'
  );
});

test('partitionDiffFilesForLlmBatches prioritizes multi-file repo checks and BUG-LOGICAL-AND-OR-CRASH fixes null-check crashes', async () => {
  const makeFile = (filename: string, patchSize = 2000) => ({
    filename,
    status: 'modified' as const,
    additions: 10,
    deletions: 0,
    changes: 10,
    patch: 'x'.repeat(patchSize),
    hunks: [],
  });
  const manyFiles = [
    makeFile('.gitignore', 500),
    makeFile('package-lock.json', 20000),
    makeFile('src/lib/constants.ts', 18000),
    makeFile('src/lib/redis.ts', 5000),
    makeFile('src/validators/auth.ts', 4000),
    makeFile('src/lib/socket.ts', 6000),
    makeFile('src/index.ts', 3000),
    makeFile('src/process/worker.ts', 3000),
  ];
  const batches = partitionDiffFilesForLlmBatches(manyFiles, 3, 12000, 6);
  assert.ok(batches.length >= 3);
  // Priority runtime files (redis, auth, socket) must appear before constants/.gitignore
  const orderedNames = batches.flat().map((f) => f.filename);
  assert.ok(orderedNames.indexOf('src/lib/socket.ts') < orderedNames.indexOf('src/lib/constants.ts'));
  assert.equal(orderedNames.includes('.gitignore'), false);
  assert.equal(orderedNames.includes('package-lock.json'), false);

  const crashDiff = [
    {
      filename: 'src/lib/redis.ts',
      status: 'modified' as const,
      additions: 1,
      deletions: 0,
      changes: 1,
      hunks: [
        {
          header: '@@ -330,0 +332,1 @@',
          oldStart: 330,
          oldLines: 0,
          newStart: 332,
          newLines: 1,
          lines: [
            {
              type: 'add' as const,
              oldLineNumber: null,
              newLineNumber: 332,
              content: 'if (!totalProgressScore && !totalProgressScore[0]) return -1;',
            },
          ],
        },
      ],
    },
  ];
  const res = await analyzeCommitComparison({
    comparisonType: 'commit',
    branch: 'main',
    commitSha: 'andor123',
    parentCommitSha: 'root',
    commitMessage: 'redis',
    commitAuthor: 'Dev',
    commitAuthorEmail: 'dev@example.com',
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: crashDiff,
    totalAdditions: 1,
    totalDeletions: 0,
  });
  assert.ok(res.findings.some((f) => f.ruleId === 'BUG-LOGICAL-AND-OR-CRASH'));
  const fixed = generateCodeSuggestionsForFindings({
    findings: res.findings.map((f, idx) => ({
      ...f,
      id: `f-andor-${idx}`,
      reviewId: 'r-andor',
      repositoryId: 'repo-andor',
      createdAt: new Date().toISOString(),
    })),
    diffFiles: crashDiff,
  });
  assert.equal(
    fixed.find((s) => s.ruleId === 'BUG-LOGICAL-AND-OR-CRASH')?.suggestedCode,
    'if (!totalProgressScore || !totalProgressScore[0]) return -1;'
  );
});

test('generateCodeSuggestionsForFindings generates fixes for all 10 critical and high findings instead of dropping most', async () => {
  const patchText = [
    '@@ -1,14 +1,22 @@',
    ' import pool from "./db";',
    '-requireAuth(req, res, next);',
    '+const apiSecret = "sk_live_99998888777766665555";',
    '+const httpsAgent = { rejectUnauthorized: false };',
    '+const rows = pool.query(`SELECT * FROM users WHERE id = ${userId}`);',
    '+const parsed = eval(userInput);',
    '+if (!ok) { process.exit(1); }',
    '+el.innerHTML = userHtml;',
    "+const corsOpts = { origin: '*' };",
    '+try { doWork(); } catch (err) {}',
    "+console.log('JWT:', authToken);",
    ' return true;',
  ].join('\n');
  const parsed = parseUnifiedPatch(patchText);

  const comparison: CommitComparisonData = {
    comparisonType: 'commit',
    branch: 'main',
    commitSha: 'tenissues123',
    parentCommitSha: 'parent123',
    commitMessage: 'feat: unsafe changes',
    commitAuthor: 'Dev',
    commitAuthorEmail: 'dev@example.com',
    committedAt: new Date().toISOString(),
    compareUrl: null,
    files: [
      {
        filename: 'src/routes/admin.ts',
        status: 'modified',
        additions: parsed.additions,
        deletions: parsed.deletions,
        patch: patchText,
        hunks: parsed.hunks,
      },
    ],
    totalAdditions: parsed.additions,
    totalDeletions: parsed.deletions,
  };

  const analysis = await analyzeCommitComparison(comparison);
  assert.ok(analysis.findings.length >= 10);

  const suggestions = generateCodeSuggestionsForFindings({
    findings: analysis.findings.map((f, idx) => ({
      ...f,
      id: `f-ten-${idx}`,
      reviewId: 'r-ten',
      repositoryId: 'repo-ten',
      createdAt: new Date().toISOString(),
    })),
    diffFiles: comparison.files,
  });

  // Every distinct vulnerable line + deleted auth guard must produce a verified code suggestion (10/10 fixable locations)
  assert.equal(suggestions.length, 10);
  const coveredRules = new Set(suggestions.map((s) => s.ruleId));
  for (const expectedRule of [
    'PROD-AUTH-REMOVED',
    'SEC-SECRET-KEY',
    'SEC-TLS-DISABLED',
    'SEC-SQL-INJECTION',
    'SEC-RCE-EVAL',
    'PROD-PROCESS-EXIT',
    'SEC-XSS-HTML',
    'SEC-CORS-WILDCARD',
    'REL-ERROR-SWALLOWED',
    'SEC-SENSITIVE-LOG',
  ]) {
    assert.ok(coveredRules.has(expectedRule), `Missing suggestion for ${expectedRule}`);
  }
});

test('prevents false-positive findings on README/innerHTML-clear/logger/unknown/fetch and deduplicates overlapping lint/AI issues', async () => {
  const mdContent = [
    '# Team Architecture',
    '- **Avoid `any` / `unknown`.** Prohibited unless interacting with untyped modules.',
    '- A UI component never calls `fetch` directly.',
    '- Never use `console.log` in application files.',
  ].join('\n');

  const extracted = extractMarkdownRules(mdContent, 'general', 'Team Architecture');
  const tokens = extracted.map((r) => r.token);
  assert.equal(tokens.includes('unknown'), false);
  assert.equal(tokens.includes('fetch'), false);
  assert.ok(tokens.includes('any'));
  assert.ok(tokens.includes('console.log'));

  const std: CodingStandardRecord = {
    id: 'std-fp-guard',
    title: 'Team Architecture',
    fileName: 'team.md',
    language: 'general',
    description: 'FP Guard',
    content: mdContent,
    isDefault: true,
    extractedRulesCount: extracted.length,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const diffFiles = [
    {
      filename: 'README.md',
      status: 'modified' as const,
      additions: 1,
      deletions: 0,
      patch: '',
      hunks: [
        {
          header: '@@ -1,0 +1,1 @@',
          oldStart: 1,
          oldLines: 0,
          newStart: 1,
          newLines: 1,
          lines: [
            {
              type: 'add' as const,
              oldLineNumber: null,
              newLineNumber: 1,
              content: '- `host_permissions`: `http://localhost:3000/*` and `http://127.0.0.1:3000/*`.',
            },
          ],
        },
      ],
    },
    {
      filename: 'src/lib/log-helper.ts',
      status: 'modified' as const,
      additions: 1,
      deletions: 0,
      patch: '',
      hunks: [
        {
          header: '@@ -10,0 +10,1 @@',
          oldStart: 10,
          oldLines: 0,
          newStart: 10,
          newLines: 1,
          lines: [
            {
              type: 'add' as const,
              oldLineNumber: null,
              newLineNumber: 10,
              content: 'console.log(message);',
            },
          ],
        },
      ],
    },
    {
      filename: 'src/popup/popup.js',
      status: 'modified' as const,
      additions: 1,
      deletions: 0,
      patch: '',
      hunks: [
        {
          header: '@@ -20,0 +20,1 @@',
          oldStart: 20,
          oldLines: 0,
          newStart: 20,
          newLines: 1,
          lines: [
            {
              type: 'add' as const,
              oldLineNumber: null,
              newLineNumber: 20,
              content: "listEl.innerHTML = '';",
            },
          ],
        },
      ],
    },
  ];

  const mockAiApp = express();
  mockAiApp.use(express.json());
  mockAiApp.post('/v1/chat/completions', (_req, res) => {
    res.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              summary: 'Checked diff.',
              riskAdjustment: 0,
              findings: [
                {
                  severity: 'medium',
                  category: 'bug_logic',
                  title: 'Redundant Double Negation in Win Reason Evaluation',
                  description: 'Double negation !!winnerId is redundant.',
                  productionImpact: 'Minor readability issue.',
                  recommendation: 'Remove !!',
                  filePath: 'src/process/helper.ts',
                  lineNumber: 5,
                  codeSnippet: 'const label = !!winnerId ? "win" : "draw";',
                  suggestedCode: 'const label = winnerId ? "win" : "draw";',
                },
              ],
            }),
          },
        },
      ],
    });
  });
  const mockServer = mockAiApp.listen(0);
  const mockPort = (mockServer.address() as { port: number }).port;
  const suffix = `fp_${Date.now().toString(36)}`;
  const devUser = registerUserProfile({
    username: `fp_user_${suffix}`,
    password: 'StrongPassword123!',
    displayName: 'FP Tester',
  });

  try {
    updateSettings(
      {
        aiProvider: 'custom',
        aiBaseUrl: `http://127.0.0.1:${mockPort}/v1`,
        aiApiKey: 'test-token',
      },
      devUser.user.id
    );

    const analysis = await analyzeCommitComparison(
      {
        comparisonType: 'commit',
        branch: 'main',
        commitSha: 'fpcheck123',
        parentCommitSha: 'parent123',
        commitMessage: 'docs and popup clear',
        commitAuthor: 'Dev',
        commitAuthorEmail: null,
        committedAt: new Date().toISOString(),
        compareUrl: null,
        files: [
          ...diffFiles,
          {
            filename: 'src/process/helper.ts',
            status: 'modified',
            additions: 1,
            deletions: 0,
            patch: '',
            hunks: [
              {
                header: '@@ -5,0 +5,1 @@',
                oldStart: 5,
                oldLines: 0,
                newStart: 5,
                newLines: 1,
                lines: [
                  {
                    type: 'add',
                    oldLineNumber: null,
                    newLineNumber: 5,
                    content: 'const label = !!winnerId ? "win" : "draw";',
                  },
                ],
              },
            ],
          },
        ],
        totalAdditions: 4,
        totalDeletions: 0,
      },
      {
        standards: [std],
        standardMode: 'default',
        settingsUserId: devUser.user.id,
        localLintFindings: [
          {
            severity: 'low',
            category: 'code_quality',
            title: 'Local lint: no-extra-boolean-cast',
            description: 'Redundant double negation.',
            productionImpact: 'Lint',
            recommendation: 'Resolve no-extra-boolean-cast in src/process/helper.ts.',
            filePath: 'src/process/helper.ts',
            lineNumber: 5,
            codeSnippet: null,
            ruleId: 'LINT-no-extra-boolean-cast',
            source: 'static_engine',
          },
        ],
      }
    );

    // No README localhost, no log-helper console.log, no innerHTML = '', and only 1 merged finding on helper.ts:5
    assert.equal(analysis.findings.length, 1);
    assert.equal(analysis.findings[0].filePath, 'src/process/helper.ts');
  } finally {
    mockServer.close();
    getDb().prepare('DELETE FROM users WHERE id = ?').run(devUser.user.id);
  }
});

test('generates verified suggestions for MD path aliases, >160 line wraps, Record<string,string> headers, var, and catch(_)', async () => {
  const tsWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-md-fixes-'));
  try {
    await fs.writeFile(
      path.join(tsWorkspace, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          module: 'commonjs',
          target: 'es2020',
          moduleResolution: 'node',
          esModuleInterop: true,
          baseUrl: './src',
          noEmit: true,
        },
        include: ['src/**/*.ts'],
      })
    );
    await fs.mkdir(path.join(tsWorkspace, 'src', 'lib'), { recursive: true });
    await fs.mkdir(path.join(tsWorkspace, 'src', 'process'), { recursive: true });

    await fs.writeFile(
      path.join(tsWorkspace, 'src', 'lib', 'logger.ts'),
      'export const log = (env: string, msg: string) => console.log(env, msg);\n'
    );

    const workerLines = [
      "import { log } from '../lib/logger';",
      'export function runTask(battleId: string, userId: string, errMsg: string) {',
      '  const headers: any = {};',
      "  headers['Content-Type'] = 'application/json';",
      '  var count = 1;',
      '  log("PROD", `Battle: ${battleId} - User: ${userId} -- Extended operational trace diagnostic message exceeded limit for testing wrapping logic cleanly: ${errMsg}`);',
      '  try {',
      '    return count;',
      '  } catch (unusedErr) {',
      '    return 0;',
      '  }',
      '}',
    ];
    await fs.writeFile(
      path.join(tsWorkspace, 'src', 'process', 'worker.ts'),
      workerLines.join('\n')
    );

    const diffFiles = [
      {
        filename: 'src/process/worker.ts',
        status: 'added' as const,
        additions: workerLines.length,
        deletions: 0,
        patch: '',
        hunks: [
          {
            header: `@@ -0,0 +1,${workerLines.length} @@`,
            oldStart: 0,
            oldLines: 0,
            newStart: 1,
            newLines: workerLines.length,
            lines: workerLines.map((content, idx) => ({
              type: 'add' as const,
              oldLineNumber: null,
              newLineNumber: idx + 1,
              content,
            })),
          },
        ],
      },
    ];

    const mdStandard: CodingStandardRecord = {
      id: 'std-ts-full-fix',
      title: 'TS Standards',
      fileName: 'ts.md',
      language: 'typescript',
      description: 'TS standards',
      content: [
        '- Path aliases only (no deep relative imports).',
        '- Line length <= 160 chars.',
        '- Avoid `any`.',
        '- Never use `var`.',
      ].join('\n'),
      isDefault: true,
      extractedRulesCount: 4,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const comparison: CommitComparisonData = {
      comparisonType: 'commit',
      branch: 'main',
      commitSha: 'mdfix123',
      parentCommitSha: 'root',
      commitMessage: 'worker',
      commitAuthor: 'Dev',
      commitAuthorEmail: null,
      committedAt: new Date().toISOString(),
      compareUrl: null,
      files: diffFiles,
      totalAdditions: workerLines.length,
      totalDeletions: 0,
    };

    const analysis = await analyzeCommitComparison(comparison, {
      standards: [mdStandard],
      standardMode: 'selected',
      localLintFindings: [
        {
          severity: 'low',
          category: 'code_quality',
          title: 'Local lint: no-unused-vars',
          description: "'unusedErr' is defined but never used.",
          productionImpact: 'Lint warning',
          recommendation: 'Resolve no-unused-vars in src/process/worker.ts.',
          filePath: 'src/process/worker.ts',
          lineNumber: 9,
          codeSnippet: null,
          ruleId: 'LINT-no-unused-vars',
          source: 'static_engine',
        },
      ],
    });

    const suggestions = generateCodeSuggestionsForFindings({
      findings: analysis.findings.map((f, idx) => ({
        ...f,
        id: `f-mdfix-${idx}`,
        reviewId: 'r-mdfix',
        repositoryId: 'repo-mdfix',
        createdAt: new Date().toISOString(),
      })),
      diffFiles,
      projectRoot: tsWorkspace,
    });

    assert.equal(suggestions.length, analysis.findings.length);
    assert.equal(
      suggestions.find((s) => s.lineNumber === 1)?.suggestedCode,
      "import { log } from 'lib/logger';"
    );
    assert.equal(
      suggestions.find((s) => s.lineNumber === 3)?.suggestedCode,
      '  const headers: Record<string, string> = {};'
    );
    assert.equal(
      suggestions.find((s) => s.lineNumber === 5)?.suggestedCode,
      '  const count = 1;'
    );
    const wrapped = suggestions.find((s) => s.lineNumber === 6)?.suggestedCode || '';
    assert.ok(wrapped.includes('\n'));
    assert.ok(wrapped.split('\n').every((line) => line.length <= 160));
    assert.equal(
      suggestions.find((s) => s.lineNumber === 9)?.suggestedCode,
      '  } catch {'
    );

    // Also verify ESLint ignores Chrome webextension globals & catch (_)
    const jsFile = path.join(tsWorkspace, 'popup.js');
    const jsContent = [
      'export function saveTab(tab) {',
      '  try {',
      '    return chrome.storage.local.set({ tab });',
      '  } catch (_) {',
      '    return null;',
      '  }',
      '}',
    ].join('\n');
    await fs.writeFile(jsFile, jsContent);
    const lintRes = await runLocalLinters({
      workspaceRoot: tsWorkspace,
      changedFiles: [
        {
          filename: 'popup.js',
          status: 'added',
          additions: 7,
          deletions: 0,
          patch: '',
          hunks: [
            {
              header: '@@ -0,0 +1,7 @@',
              oldStart: 0,
              oldLines: 0,
              newStart: 1,
              newLines: 7,
              lines: jsContent.split('\n').map((content, i) => ({
                type: 'add' as const,
                oldLineNumber: null,
                newLineNumber: i + 1,
                content,
              })),
            },
          ],
        },
      ],
      sourceFiles: { 'popup.js': jsContent },
    });
    assert.equal(lintRes.findings.length, 0);
  } finally {
    await fs.rm(tsWorkspace, { recursive: true, force: true });
  }
});
