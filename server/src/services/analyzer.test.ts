import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGitRepositoryUrl, parseUnifiedPatch } from './gitProvider.js';
import {
  analyzeCommitComparison,
  calculateProductionRiskScore,
  detectMajorProductionChanges,
} from './codeAnalyzer.js';
import {
  detectStandardsMatchingDiff,
  extractMarkdownRules,
} from './markdownStandardParser.js';
import { decryptSecret, encryptSecret } from '../utils/crypto.js';
import { CodingStandardRecord, CommitComparisonData } from '../types/index.js';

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
