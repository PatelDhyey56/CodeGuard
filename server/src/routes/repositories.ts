import { Router, Request, Response } from 'express';
import {
  createRepository,
  deleteRepository,
  getRepositoryById,
  listRepositories,
  toPublicRepoDto,
  updateRepository,
} from '../db/database.js';
import {
  fetchRepositoryBranches,
  parseGitRepositoryUrl,
  testRepositoryConnection,
} from '../services/gitProvider.js';
import {
  runBranchComparisonReview,
  runRepositoryReview,
} from '../services/reviewOrchestrator.js';
import {
  AuthMethod,
  GitProvider,
  StandardSelectionMode,
} from '../types/index.js';
import { decryptSecret } from '../utils/crypto.js';

const router = Router();

router.get('/', (_req: Request, res: Response) => {
  try {
    const repos = listRepositories();
    res.json({ repositories: repos });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list repositories.',
    });
  }
});

router.post('/test-connection', async (req: Request, res: Response) => {
  try {
    const { url, provider, token } = req.body as {
      url?: string;
      provider?: GitProvider;
      token?: string;
    };

    if (!url) {
      res.status(400).json({ error: 'Repository URL is required.' });
      return;
    }

    const result = await testRepositoryConnection({ url, provider, token });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Connection verification failed.',
    });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      name?: string;
      provider?: GitProvider;
      url?: string;
      visibility?: 'public' | 'private';
      defaultBranch?: string;
      selectedBranch?: string | null;
      authMethod?: AuthMethod;
      token?: string | null;
      tokenScopeSummary?: string | null;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
      runInitialAnalysis?: boolean;
    };

    if (!body.url) {
      res.status(400).json({ error: 'Git repository URL is required.' });
      return;
    }

    const parsed = parseGitRepositoryUrl(body.url, body.provider);
    const repoName = body.name?.trim() || parsed.repoName;
    const authMethod: AuthMethod = body.authMethod || (body.token ? 'pat' : 'none');

    if (body.visibility === 'private' && !body.token && authMethod === 'none') {
      res.status(400).json({
        error: 'Private repositories require read-only OAuth or a Personal Access Token.',
      });
      return;
    }

    const created = createRepository({
      name: repoName,
      provider: parsed.provider,
      url: parsed.normalizedUrl,
      owner: parsed.owner,
      repoName: parsed.repoName,
      visibility: body.visibility || 'public',
      defaultBranch: body.defaultBranch?.trim() || 'main',
      selectedBranch: body.selectedBranch?.trim() || null,
      authMethod,
      plainToken: body.token || null,
      tokenScopeSummary:
        body.tokenScopeSummary ||
        (authMethod === 'none' ? 'Public Read-Only' : 'Read-Only Token'),
      autoReviewEnabled: body.autoReviewEnabled ?? true,
      slackEnabled: body.slackEnabled ?? true,
      slackChannelOverride: body.slackChannelOverride?.trim() || null,
    });

    let initialReview = null;
    if (body.runInitialAnalysis) {
      try {
        initialReview = await runRepositoryReview(created.id, 'manual');
      } catch {
        // Repo stays created; initial review failure is recorded in code_reviews
      }
    }

    const refreshed = getRepositoryById(created.id) || created;
    res.status(201).json({
      repository: toPublicRepoDto(refreshed),
      initialReview,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to create repository.',
    });
  }
});

router.patch('/:id', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const existing = getRepositoryById(id);
    if (!existing) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }

    const body = req.body as {
      name?: string;
      visibility?: 'public' | 'private';
      defaultBranch?: string;
      selectedBranch?: string | null;
      authMethod?: AuthMethod;
      token?: string | null;
      tokenScopeSummary?: string | null;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
    };

    const updated = updateRepository(id, {
      name: body.name,
      visibility: body.visibility,
      defaultBranch: body.defaultBranch,
      selectedBranch: body.selectedBranch,
      authMethod: body.authMethod,
      plainToken: body.token,
      tokenScopeSummary: body.tokenScopeSummary,
      autoReviewEnabled: body.autoReviewEnabled,
      slackEnabled: body.slackEnabled,
      slackChannelOverride: body.slackChannelOverride,
    });

    res.json({ repository: toPublicRepoDto(updated!) });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update repository.',
    });
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  try {
    const ok = deleteRepository(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to delete repository.',
    });
  }
});

router.get('/:id/branches', async (req: Request, res: Response) => {
  try {
    const repo = getRepositoryById(String(req.params.id));
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    const branches = await fetchRepositoryBranches(repo);
    res.json({ branches });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to fetch branches.',
    });
  }
});

router.post('/:id/test', async (req: Request, res: Response) => {
  try {
    const repo = getRepositoryById(String(req.params.id));
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    const token = decryptSecret(repo.encryptedToken);
    const result = await testRepositoryConnection({
      url: repo.url,
      provider: repo.provider,
      token: token || null,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Connection test failed.',
    });
  }
});

router.post('/:id/analyze', async (req: Request, res: Response) => {
  try {
    const repoId = String(req.params.id);
    const branchOverride = req.body?.branch ? String(req.body.branch) : undefined;
    const review = await runRepositoryReview(repoId, 'manual', { branchOverride });
    res.json({ review });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Code analysis failed.',
    });
  }
});

router.post('/:id/compare-branches', async (req: Request, res: Response) => {
  try {
    const repoId = String(req.params.id);
    const {
      baseBranch,
      targetBranch,
      sendSlack,
      sendSlackIfHighRisk,
      standardMode,
      standardId,
      standardIds,
    } = req.body as {
      baseBranch?: string;
      targetBranch?: string;
      sendSlack?: boolean;
      sendSlackIfHighRisk?: boolean;
      standardMode?: StandardSelectionMode;
      standardId?: string;
      standardIds?: string[];
    };

    if (!baseBranch || !targetBranch) {
      res.status(400).json({
        error: 'Both baseBranch and targetBranch are required.',
      });
      return;
    }

    const resolvedIds = Array.isArray(standardIds)
      ? standardIds
      : standardId
      ? [standardId]
      : undefined;

    const review = await runBranchComparisonReview(repoId, baseBranch, targetBranch, {
      sendSlack: Boolean(sendSlack),
      sendSlackIfHighRisk: Boolean(sendSlackIfHighRisk),
      standardMode,
      standardIds: resolvedIds,
    });
    res.json({ review });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Branch comparison failed.',
    });
  }
});

export default router;
