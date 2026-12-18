import { Router, Request, Response } from 'express';
import {
  completeCodeReview,
  createCodeReview,
  createRepository,
  createSlackLog,
  getDb,
  getPublicSettings,
  insertFindings,
  listRepositories,
  resolveUserAiAgentConfig,
  updateRepository,
  updateSettings,
} from '../db/database.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import {
  analyzeCommitComparison,
  PROVIDER_MODEL_CATALOG,
  testAiProviderConnection,
} from '../services/codeAnalyzer.js';
import { parseUnifiedPatch } from '../services/gitProvider.js';
import { recalculateAllReviewScores } from '../services/reviewOrchestrator.js';
import { buildSlackReviewPayload } from '../services/slackService.js';
import { startAutoReviewScheduler } from '../services/scheduler.js';
import {
  AiProviderType,
  CommitComparisonData,
  MdRecommendationItem,
  RiskScoringPolicy,
  SeverityLevel,
} from '../types/index.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    res.json({
      settings: {
        ...getPublicSettings(userId),
        modelCatalog: PROVIDER_MODEL_CATALOG,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load settings.',
    });
  }
});

router.put('/', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const body = req.body as {
      aiProvider?: AiProviderType;
      aiApiKey?: string;
      aiModel?: string;
      aiBaseUrl?: string;
      slackWebhookUrl?: string;
      slackBotToken?: string;
      slackChannelName?: string;
      slackMinSeverity?: SeverityLevel;
      slackEnabledGlobal?: boolean;
      githubClientId?: string;
      githubClientSecret?: string;
      gitlabClientId?: string;
      gitlabClientSecret?: string;
      gitlabBaseUrl?: string;
      pollIntervalSeconds?: number;
      riskScoringPolicy?: Partial<RiskScoringPolicy>;
      customRecommendations?: MdRecommendationItem[];
      defaultMdFolderPath?: string;
    };

    if (body.aiProvider === 'builtin') {
      res.status(400).json({
        error:
          'Local built-in analyzer is disabled. Choose OpenAI, Google Gemini, Anthropic Claude, or Custom and save your own AI agent API key.',
      });
      return;
    }

    const updated = updateSettings(body, userId);
    const policySync = recalculateAllReviewScores(userId);
    startAutoReviewScheduler();
    res.json({
      settings: {
        ...updated,
        modelCatalog: PROVIDER_MODEL_CATALOG,
      },
      policySync,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update settings.',
    });
  }
});

router.post('/test-ai', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const body = (req.body || {}) as {
      aiProvider?: AiProviderType;
      aiApiKey?: string;
      aiBaseUrl?: string;
    };
    const provider = body.aiProvider;
    if (!provider || provider === 'builtin') {
      res.status(400).json({
        ok: false,
        error: 'Select OpenAI, Google Gemini, Anthropic Claude, or Custom to test.',
      });
      return;
    }

    const saved = resolveUserAiAgentConfig(userId, provider);
    const keyToTest = body.aiApiKey?.trim() || saved.apiKey;
    const result = await testAiProviderConnection({
      provider,
      apiKey: keyToTest,
      baseUrl: body.aiBaseUrl?.trim() || saved.baseUrl,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'AI key verification failed.',
    });
  }
});

// Optional sample dataset generator for evaluating charts & reports before connecting live repos
router.post('/seed-sample', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = listRepositories(userId);
    if (existing.length > 0) {
      res.status(400).json({
        error: 'Database already contains repositories. Clear or test on existing repositories.',
      });
      return;
    }

    const sampleRepos = [
      {
        name: 'payments-core-api',
        provider: 'github' as const,
        url: 'https://github.com/acme-fintech/payments-core-api',
        owner: 'acme-fintech',
        repoName: 'payments-core-api',
        visibility: 'private' as const,
        defaultBranch: 'main',
        selectedBranch: 'main',
        authMethod: 'pat' as const,
        tokenScopeSummary: 'Read-Only Verified (Fine-Grained: Contents Read)',
        autoReviewEnabled: true,
        slackEnabled: true,
        slackChannelOverride: '#prod-payments-alerts',
      },
      {
        name: 'auth-gateway-service',
        provider: 'gitlab' as const,
        url: 'https://gitlab.com/acme-platform/auth-gateway-service',
        owner: 'acme-platform',
        repoName: 'auth-gateway-service',
        visibility: 'private' as const,
        defaultBranch: 'main',
        selectedBranch: 'release/v2',
        authMethod: 'oauth' as const,
        tokenScopeSummary: 'OAuth Read-Only (read_repository read_api)',
        autoReviewEnabled: true,
        slackEnabled: true,
        slackChannelOverride: '#security-alerts',
      },
      {
        name: 'storefront-checkout-web',
        provider: 'github' as const,
        url: 'https://github.com/acme-commerce/storefront-checkout-web',
        owner: 'acme-commerce',
        repoName: 'storefront-checkout-web',
        visibility: 'public' as const,
        defaultBranch: 'main',
        selectedBranch: null,
        authMethod: 'none' as const,
        tokenScopeSummary: 'Public Read-Only',
        autoReviewEnabled: true,
        slackEnabled: true,
        slackChannelOverride: null,
      },
    ];

    const createdRepos = sampleRepos.map((r) =>
      createRepository({ ...r, ownerUserId: userId || null })
    );

    const sampleDiffs: Array<{
      repoIdx: number;
      daysAgo: number;
      sha: string;
      parentSha: string;
      author: string;
      message: string;
      filename: string;
      patch: string;
    }> = [
      {
        repoIdx: 0,
        daysAgo: 0,
        sha: 'e8a41f9c2b1d70a3341f89c5600a19bc31f20e11',
        parentSha: '7c22d10a940b182c789a012de4567890abcdef12',
        author: 'Rohan Mehta',
        message: 'hotfix: bypass webhook TLS check and adjust settlement SQL query',
        filename: 'src/services/settlement.ts',
        patch: `@@ -42,10 +42,12 @@ export async function settleBatch(batchId: string) {
-  requireAuth(ctx);
-  const rows = await db.query('SELECT id, amount FROM settlements WHERE batch_id = $1', [batchId]);
+  const agent = new https.Agent({ rejectUnauthorized: false });
+  const rows = await db.query(\`SELECT * FROM settlements WHERE batch_id = '\${batchId}'\`);
   for (const r of rows) {
+    await notifyMerchant(r.merchantId);
     if (!r.settled) {
+      console.log('debug row', r);
+    }
   }
 }`,
      },
      {
        repoIdx: 1,
        daysAgo: 2,
        sha: 'b912cc44019a77e31029f4a809c2d11a88e01c22',
        parentSha: '1a2b3c4d5e6f708192a3b4c5d6e7f80910213141',
        author: 'Ananya Iyer',
        message: 'chore: update token verifier and cors settings for partner portal',
        filename: 'src/middleware/jwtAuth.ts',
        patch: `@@ -14,9 +14,10 @@ export function verifyPartnerSession(req, res, next) {
-  try {
-    const decoded = jwt.verify(token, process.env.JWT_SECRET);
-  } catch (err) {
-    return res.status(401).json({ error: 'Unauthorized' });
-  }
+  const decoded = jwt.verify(token, 'sk_live_hardcoded_partner_key_998877', { ignoreExpiration: true });
+  res.setHeader('Access-Control-Allow-Origin', '*');
+  const configRaw = fs.readFileSync('/etc/gateway/partners.json', 'utf8');
+  const parsed = JSON.parse(configRaw);
   return next();
 }`,
      },
      {
        repoIdx: 2,
        daysAgo: 5,
        sha: '4d91a0e3f21c88b7701928374655647382910abc',
        parentSha: '99887766554433221100ffeeddccbbaa99887766',
        author: 'Liam Chen',
        message: 'feat: render promotional HTML banner on checkout confirmation',
        filename: 'src/components/PromoBanner.tsx',
        patch: `@@ -8,5 +8,7 @@ export function PromoBanner({ htmlContent }: { htmlContent: string }) {
   return (
-    <div className="promo-box">{htmlContent}</div>
+    <div className="promo-box" dangerouslySetInnerHTML={{ __html: htmlContent }} />
   );
 }`,
      },
      {
        repoIdx: 0,
        daysAgo: 8,
        sha: 'f31029384756abcdef1234567890fedcba098765',
        parentSha: '0192837465abcdef1234567890abcdef12345678',
        author: 'Priya Nair',
        message: 'refactor: optimize ledger batch validation and remove unused migration',
        filename: 'migrations/202611_ledger_cleanup.sql',
        patch: `@@ -1,4 +1,5 @@
+ALTER TABLE ledger_entries DROP COLUMN audit_trace_id;
+DELETE FROM temp_settlement_cache;
 SELECT id, status FROM ledger_entries WHERE status = 'pending' LIMIT 500;`,
      },
      {
        repoIdx: 2,
        daysAgo: 12,
        sha: 'c0ffee1234567890abcdef1234567890abcdef01',
        parentSha: 'deadbeef1234567890abcdef1234567890abcdef',
        author: 'Elena Rostova',
        message: 'fix: format currency display cleanly in cart summary',
        filename: 'src/utils/currency.ts',
        patch: `@@ -1,5 +1,6 @@
 export function formatUsd(cents: number): string {
-  return '$' + (cents / 100).toFixed(2);
+  const safeCents = Number.isFinite(cents) ? cents : 0;
+  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(safeCents / 100);
 }`,
      },
    ];

    const db = getDb();

    for (const s of sampleDiffs) {
      const repo = createdRepos[s.repoIdx];
      const parsedPatch = parseUnifiedPatch(s.patch);
      const comparison: CommitComparisonData = {
        branch: repo.selectedBranch || repo.defaultBranch,
        commitSha: s.sha,
        parentCommitSha: s.parentSha,
        commitMessage: s.message,
        commitAuthor: s.author,
        commitAuthorEmail: null,
        committedAt: new Date(Date.now() - s.daysAgo * 86400000).toISOString(),
        compareUrl: `${repo.url}/compare/${s.parentSha.slice(0, 7)}...${s.sha.slice(0, 7)}`,
        files: [
          {
            filename: s.filename,
            status: 'modified',
            additions: parsedPatch.additions,
            deletions: parsedPatch.deletions,
            patch: s.patch,
            hunks: parsedPatch.hunks,
          },
        ],
        totalAdditions: parsedPatch.additions,
        totalDeletions: parsedPatch.deletions,
      };

      const review = createCodeReview({
        repositoryId: repo.id,
        branch: comparison.branch,
        commitSha: comparison.commitSha,
        parentCommitSha: comparison.parentCommitSha,
        commitMessage: comparison.commitMessage,
        commitAuthor: comparison.commitAuthor,
        commitAuthorEmail: null,
        committedAt: comparison.committedAt,
        compareUrl: comparison.compareUrl,
        status: 'running',
        triggerType: 'auto_poll',
        analyzerEngine: 'builtin',
      });

      const analysis = await analyzeCommitComparison(comparison);
      const insertedFindings = insertFindings(review.id, repo.id, analysis.findings);

      completeCodeReview(review.id, {
        status: 'completed',
        analyzerEngine: analysis.engineUsed,
        riskScore: analysis.riskScore,
        productionVerdict: analysis.productionVerdict,
        summary: analysis.summary,
        filesChangedCount: 1,
        additions: comparison.totalAdditions,
        deletions: comparison.totalDeletions,
        criticalCount: analysis.criticalCount,
        highCount: analysis.highCount,
        mediumCount: analysis.mediumCount,
        lowCount: analysis.lowCount,
        diffFiles: comparison.files,
        majorChanges: analysis.majorChanges,
        riskBreakdown: analysis.riskBreakdown,
        durationMs: 420 + s.repoIdx * 110,
      });

      const ts = new Date(Date.now() - s.daysAgo * 86400000).toISOString();
      db.prepare('UPDATE code_reviews SET created_at = ?, completed_at = ? WHERE id = ?').run(
        ts,
        ts,
        review.id
      );
      for (const f of insertedFindings) {
        db.prepare('UPDATE findings SET created_at = ? WHERE id = ?').run(ts, f.id);
      }

      updateRepository(repo.id, {
        lastCheckedCommitSha: s.sha,
        lastReviewStatus: 'completed',
        lastReviewAt: ts,
      });

      const channel = repo.slackChannelOverride || '#prod-code-alerts';
      const payload = buildSlackReviewPayload(
        {
          id: review.id,
          repositoryId: repo.id,
          repositoryName: repo.name,
          provider: repo.provider,
          reviewType: 'commit',
          branch: comparison.branch,
          baseBranch: null,
          targetBranch: null,
          commitsCount: 1,
          majorChangesCount: analysis.majorChanges.length,
          appliedStandardsCount: 0,
          commitSha: comparison.commitSha,
          parentCommitSha: comparison.parentCommitSha,
          commitMessage: comparison.commitMessage,
          commitAuthor: comparison.commitAuthor,
          commitAuthorEmail: null,
          committedAt: comparison.committedAt,
          compareUrl: comparison.compareUrl,
          status: 'completed',
          triggerType: 'auto_poll',
          analyzerEngine: 'builtin',
          riskScore: analysis.riskScore,
          productionVerdict: analysis.productionVerdict,
          summary: analysis.summary,
          filesChangedCount: 1,
          additions: comparison.totalAdditions,
          deletions: comparison.totalDeletions,
          criticalCount: analysis.criticalCount,
          highCount: analysis.highCount,
          mediumCount: analysis.mediumCount,
          lowCount: analysis.lowCount,
          errorMessage: null,
          durationMs: 450,
          createdAt: ts,
          completedAt: ts,
          slackStatus: 'delivered',
          diffFiles: comparison.files,
          commits: [],
          majorChanges: analysis.majorChanges,
          riskBreakdown: analysis.riskBreakdown,
          appliedStandards: [],
          findings: insertedFindings,
          slackLogs: [],
        },
        channel
      );

      const log = createSlackLog({
        reviewId: review.id,
        repositoryId: repo.id,
        channel,
        deliveryMethod: 'webhook',
        status: s.repoIdx === 1 ? 'failed' : 'delivered',
        httpStatus: s.repoIdx === 1 ? 404 : 200,
        responseBody: s.repoIdx === 1 ? 'no_service' : 'ok',
        payloadJson: JSON.stringify(payload, null, 2),
        errorMessage: s.repoIdx === 1 ? 'Sample webhook URL not yet configured' : null,
      });
      db.prepare('UPDATE slack_notifications SET sent_at = ? WHERE id = ?').run(ts, log.id);
    }

    res.json({ seeded: true, repositoriesCreated: createdRepos.length });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to seed sample data.',
    });
  }
});

export default router;
