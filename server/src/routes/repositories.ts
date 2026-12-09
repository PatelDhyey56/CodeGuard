import { Router, Request, Response } from 'express';
import {
  canUserAccessRepository,
  createRepository,
  deleteRepository,
  getRepositoryById,
  listCodeReviews,
  listRepoFindingsHistory,
  listRepoIssueTopics,
  listRepositories,
  revokeRepositoryShare,
  shareRepositoryByUserCode,
  toPublicRepoDto,
  updateRepository,
} from '../db/database.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import {
  fetchRepositoryBranches,
  parseGitRepositoryUrl,
  testRepositoryConnection,
} from '../services/gitProvider.js';
import crypto from 'node:crypto';
import {
  saveUploadedLocalWorkspace,
  testLocalFolderConnection,
} from '../services/localFolderProvider.js';
import {
  runBranchComparisonReview,
  runRepositoryReview,
} from '../services/reviewOrchestrator.js';
import {
  AiProviderType,
  AuthMethod,
  GitProvider,
  StandardSelectionMode,
} from '../types/index.js';
import { decryptSecret } from '../utils/crypto.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repos = listRepositories(userId);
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
      res.status(400).json({ error: 'Repository URL or local folder path is required.' });
      return;
    }

    const parsed = parseGitRepositoryUrl(body.url, body.provider);
    const repoName = body.name?.trim() || parsed.repoName;
    const isLocal = parsed.provider === 'local';
    const authMethod: AuthMethod = isLocal
      ? 'none'
      : body.authMethod || (body.token ? 'pat' : 'none');

    let localHasGit = false;
    let resolvedVisibility: 'public' | 'private' = isLocal
      ? 'private'
      : body.visibility || 'public';
    let resolvedDefaultBranch = body.defaultBranch?.trim() || 'main';
    let resolvedScopeSummary =
      body.tokenScopeSummary ||
      (authMethod === 'none' ? 'Public Read-Only' : 'Read-Only Token');

    if (isLocal) {
      const localInfo = await testLocalFolderConnection(parsed.normalizedUrl);
      localHasGit = localInfo.hasGit;
      resolvedDefaultBranch = body.defaultBranch?.trim() || localInfo.defaultBranch;
      resolvedScopeSummary = localInfo.scopeSummary;
    } else {
      if (body.visibility === 'private' && !body.token && authMethod === 'none') {
        res.status(400).json({
          error: 'Private repositories require read-only OAuth or a Personal Access Token.',
        });
        return;
      }

      // Strictly verify that the GitHub / GitLab repository exists and is accessible
      let verified;
      try {
        verified = await testRepositoryConnection({
          url: parsed.normalizedUrl,
          provider: parsed.provider,
          token: body.token || null,
        });
      } catch (verifyErr) {
        const reason =
          verifyErr instanceof Error ? verifyErr.message : 'Unable to reach repository.';
        res.status(400).json({
          error: `Not a valid or accessible ${parsed.provider === 'github' ? 'GitHub' : 'GitLab'} repository (${parsed.normalizedUrl}): ${reason}. Repository was not added.`,
        });
        return;
      }

      if (!verified.ok) {
        res.status(400).json({
          error: `Repository verification failed for ${parsed.normalizedUrl}. Repository was not added.`,
        });
        return;
      }

      resolvedVisibility = verified.visibility;
      resolvedDefaultBranch = body.defaultBranch?.trim() || verified.defaultBranch || 'main';
      resolvedScopeSummary = verified.scopeSummary || resolvedScopeSummary;
    }

    const userId = (req as AuthenticatedRequest).authUser?.id || null;
    const created = createRepository({
      name: repoName,
      provider: parsed.provider,
      url: parsed.normalizedUrl,
      owner: parsed.owner,
      repoName: parsed.repoName,
      visibility: resolvedVisibility,
      defaultBranch: resolvedDefaultBranch,
      selectedBranch: body.selectedBranch?.trim() || null,
      authMethod,
      plainToken: isLocal ? null : body.token || null,
      tokenScopeSummary: resolvedScopeSummary,
      autoReviewEnabled: body.autoReviewEnabled ?? true,
      slackEnabled: body.slackEnabled ?? true,
      slackChannelOverride: body.slackChannelOverride?.trim() || null,
      localHasGit,
      ownerUserId: userId,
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
      repository: toPublicRepoDto(refreshed, userId || undefined),
      initialReview,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to create repository.',
    });
  }
});

router.post('/upload-local', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      name?: string;
      folderLabel?: string;
      files?: Array<{ relativePath: string; content: string }>;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
      runInitialAnalysis?: boolean;
    };

    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Please select or drop files/folder to upload.' });
      return;
    }

    const tempWorkspaceKey = `upload-${crypto.randomUUID().slice(0, 8)}`;
    const { workspaceDir, writtenCount } = await saveUploadedLocalWorkspace(
      tempWorkspaceKey,
      files
    );
    const localInfo = await testLocalFolderConnection(workspaceDir);
    const repoName =
      body.name?.trim() || body.folderLabel?.trim() || localInfo.folderName || 'local-upload';

    const userId = (req as AuthenticatedRequest).authUser?.id || null;
    const created = createRepository({
      name: repoName,
      provider: 'local',
      url: workspaceDir,
      owner: 'local-upload',
      repoName,
      visibility: 'private',
      defaultBranch: 'filesystem',
      selectedBranch: null,
      authMethod: 'none',
      plainToken: null,
      tokenScopeSummary: `Uploaded Snapshot (${writtenCount} files)`,
      autoReviewEnabled: body.autoReviewEnabled ?? true,
      slackEnabled: body.slackEnabled ?? true,
      slackChannelOverride: body.slackChannelOverride?.trim() || null,
      localHasGit: false,
      ownerUserId: userId,
    });

    let initialReview = null;
    if (body.runInitialAnalysis) {
      try {
        initialReview = await runRepositoryReview(created.id, 'manual');
      } catch {
        // Repo stays created; initial review failure recorded cleanly
      }
    }

    const refreshed = getRepositoryById(created.id) || created;
    res.status(201).json({
      repository: toPublicRepoDto(refreshed, userId || undefined),
      initialReview,
      writtenCount,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to upload local folder project.',
    });
  }
});

router.post('/:id/upload-local', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = getRepositoryById(id);
    if (!existing) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (!userId || existing.ownerUserId !== userId) {
      res.status(403).json({ error: 'Only the repository creator/owner can update this folder.' });
      return;
    }

    const body = req.body as {
      name?: string;
      files?: Array<{ relativePath: string; content: string }>;
      resetSnapshot?: boolean;
      runInitialAnalysis?: boolean;
      autoReviewEnabled?: boolean;
      slackEnabled?: boolean;
      slackChannelOverride?: string | null;
    };

    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Please select or drop updated files/folder.' });
      return;
    }

    const isManagedUpload = existing.owner === 'local-upload';
    const workspaceKey = isManagedUpload
      ? existing.url.split(/[\\/]/).pop() || `upload-${existing.id.slice(0, 8)}`
      : `upload-${existing.id.slice(0, 8)}`;

    const { workspaceDir, writtenCount } = await saveUploadedLocalWorkspace(
      workspaceKey,
      files
    );

    const updated = updateRepository(id, {
      name: body.name?.trim() || existing.name,
      url: workspaceDir,
      owner: 'local-upload',
      localHasGit: false,
      tokenScopeSummary: `Uploaded Snapshot (${writtenCount} files)`,
      autoReviewEnabled: body.autoReviewEnabled ?? existing.autoReviewEnabled,
      slackEnabled: body.slackEnabled ?? existing.slackEnabled,
      slackChannelOverride:
        body.slackChannelOverride !== undefined
          ? body.slackChannelOverride
          : existing.slackChannelOverride,
      ...(body.resetSnapshot ? { localSnapshotJson: 'null' } : {}),
    });

    let review = null;
    if (body.runInitialAnalysis) {
      try {
        review = await runRepositoryReview(id, 'manual');
      } catch {
        // Update succeeded; scan failure recorded if any
      }
    }

    res.json({
      repository: toPublicRepoDto(updated!, userId),
      review,
      writtenCount,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update uploaded local folder.',
    });
  }
});

router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = getRepositoryById(id);
    if (!existing) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (!userId || existing.ownerUserId !== userId) {
      res.status(403).json({ error: 'Only the repository creator/owner can edit repository settings.' });
      return;
    }

    const body = req.body as {
      name?: string;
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
      resetSnapshot?: boolean;
    };

    let urlUpdates: Partial<{
      url: string;
      owner: string;
      repoName: string;
      visibility: 'public' | 'private';
      localHasGit: boolean;
      localSnapshotJson: string;
      tokenScopeSummary: string | null;
      defaultBranch: string;
    }> = {};

    const nextTokenForCheck =
      body.token !== undefined
        ? body.token
        : existing.encryptedToken
          ? decryptSecret(existing.encryptedToken)
          : null;

    if (body.url !== undefined && body.url.trim()) {
      const parsed = parseGitRepositoryUrl(body.url, existing.provider);
      urlUpdates.url = parsed.normalizedUrl;
      urlUpdates.owner = parsed.owner;
      urlUpdates.repoName = parsed.repoName;

      if (existing.provider === 'local') {
        const localInfo = await testLocalFolderConnection(parsed.normalizedUrl);
        urlUpdates.localHasGit = localInfo.hasGit;
        urlUpdates.tokenScopeSummary = localInfo.scopeSummary;
        if (!body.defaultBranch) {
          urlUpdates.defaultBranch = localInfo.defaultBranch;
        }
        if (parsed.normalizedUrl !== existing.url || body.resetSnapshot) {
          urlUpdates.localSnapshotJson = 'null';
        }
      } else {
        const verified = await testRepositoryConnection({
          url: parsed.normalizedUrl,
          provider: existing.provider,
          token: nextTokenForCheck,
        });
        urlUpdates.visibility = verified.visibility;
        urlUpdates.tokenScopeSummary = verified.scopeSummary;
        if (!body.defaultBranch) {
          urlUpdates.defaultBranch = verified.defaultBranch;
        }
      }
    } else if (existing.provider === 'local') {
      // Refresh local folder Git/file status if requested or on folder update
      const localInfo = await testLocalFolderConnection(existing.url);
      urlUpdates.localHasGit = localInfo.hasGit;
      urlUpdates.tokenScopeSummary = localInfo.scopeSummary;
      if (body.resetSnapshot) {
        urlUpdates.localSnapshotJson = 'null';
      }
    } else if (body.token && body.token.trim()) {
      const verified = await testRepositoryConnection({
        url: existing.url,
        provider: existing.provider,
        token: body.token.trim(),
      });
      urlUpdates.visibility = verified.visibility;
      urlUpdates.tokenScopeSummary = verified.scopeSummary;
    }

    const updated = updateRepository(id, {
      name: body.name,
      visibility: body.visibility ?? urlUpdates.visibility,
      defaultBranch: body.defaultBranch ?? urlUpdates.defaultBranch,
      selectedBranch: body.selectedBranch,
      authMethod: body.authMethod,
      plainToken: body.token,
      tokenScopeSummary:
        body.tokenScopeSummary !== undefined
          ? body.tokenScopeSummary
          : urlUpdates.tokenScopeSummary,
      autoReviewEnabled: body.autoReviewEnabled,
      slackEnabled: body.slackEnabled,
      slackChannelOverride: body.slackChannelOverride,
      url: urlUpdates.url,
      owner: urlUpdates.owner,
      repoName: urlUpdates.repoName,
      localHasGit: urlUpdates.localHasGit,
      localSnapshotJson: urlUpdates.localSnapshotJson,
    });

    res.json({ repository: toPublicRepoDto(updated!, userId) });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update repository.',
    });
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = getRepositoryById(id);
    if (!existing) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (!userId || existing.ownerUserId !== userId) {
      res.status(403).json({ error: 'Only the repository creator/owner can disconnect this repository.' });
      return;
    }
    const ok = deleteRepository(id);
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

router.post('/:id/share', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const ownerUserId = (req as AuthenticatedRequest).authUser?.id;
    if (!ownerUserId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { targetUserCode } = (req.body || {}) as { targetUserCode?: string };
    const share = shareRepositoryByUserCode({
      repositoryId: id,
      ownerUserId,
      targetUserCode: targetUserCode || '',
    });
    const refreshed = getRepositoryById(id)!;
    res.status(201).json({
      share,
      repository: toPublicRepoDto(refreshed, ownerUserId),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to share repository.',
    });
  }
});

router.delete('/:id/share/:targetUserId', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const targetUserId = String(req.params.targetUserId);
    const ownerUserId = (req as AuthenticatedRequest).authUser?.id;
    if (!ownerUserId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const revoked = revokeRepositoryShare({
      repositoryId: id,
      ownerUserId,
      targetUserId,
    });
    const refreshed = getRepositoryById(id)!;
    res.json({
      revoked,
      repository: toPublicRepoDto(refreshed, ownerUserId),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to revoke repository share.',
    });
  }
});

router.get('/:id/branches', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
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
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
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

router.get('/:id/issue-topics', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const statusParam = req.query.status ? String(req.query.status) : undefined;
    const status =
      statusParam === 'open' || statusParam === 'resolved' ? statusParam : undefined;
    const topics = listRepoIssueTopics(id, { status });
    res.json({ topics });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list repository issue topics.',
    });
  }
});

router.get('/:id/issues-overview', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, id)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }

    const topics = listRepoIssueTopics(id);
    const findings = listRepoFindingsHistory(id, 400);
    const reviews = listCodeReviews({ repositoryId: id, limit: 100, viewerUserId: userId });

    const openTopicsList = topics.filter((t) => t.status === 'open');
    const resolvedTopicsList = topics.filter((t) => t.status === 'resolved');

    res.json({
      repository: toPublicRepoDto(repo, userId),
      topics,
      findings,
      reviews,
      summary: {
        openTopics: openTopicsList.length,
        resolvedTopics: resolvedTopicsList.length,
        criticalOpen: openTopicsList.filter((t) => t.severity === 'critical').length,
        highOpen: openTopicsList.filter((t) => t.severity === 'high').length,
        mediumOpen: openTopicsList.filter((t) => t.severity === 'medium').length,
        lowOpen: openTopicsList.filter((t) => t.severity === 'low').length,
        totalFindings: findings.length,
        totalReviews: reviews.length,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load repository issues overview.',
    });
  }
});

router.post('/:id/analyze', async (req: Request, res: Response) => {
  try {
    const repoId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(repoId);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, repoId)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const {
      branch,
      standardMode,
      standardId,
      standardIds,
      mdFolderPath,
      aiProvider,
      aiModel,
    } = (req.body || {}) as {
      branch?: string;
      standardMode?: StandardSelectionMode;
      standardId?: string;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    };

    const resolvedIds = Array.isArray(standardIds)
      ? standardIds
      : standardId
      ? [standardId]
      : undefined;

    const review = await runRepositoryReview(repoId, 'manual', {
      branchOverride: branch ? String(branch) : undefined,
      standardMode,
      standardIds: resolvedIds,
      mdFolderPath,
      aiProvider,
      aiModel,
      viewerUserId: userId,
    });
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
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const repo = getRepositoryById(repoId);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, repoId)) {
      res.status(403).json({ error: 'Access denied for this repository.' });
      return;
    }
    const {
      baseBranch,
      targetBranch,
      sendSlack,
      sendSlackIfHighRisk,
      standardMode,
      standardId,
      standardIds,
      mdFolderPath,
      aiProvider,
      aiModel,
    } = req.body as {
      baseBranch?: string;
      targetBranch?: string;
      sendSlack?: boolean;
      sendSlackIfHighRisk?: boolean;
      standardMode?: StandardSelectionMode;
      standardId?: string;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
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

    if ((sendSlack || sendSlackIfHighRisk) && (!userId || repo.ownerUserId !== userId)) {
      res.status(403).json({
        error: 'Only the repository creator can trigger Slack notifications.',
      });
      return;
    }

    const review = await runBranchComparisonReview(repoId, baseBranch, targetBranch, {
      sendSlack: Boolean(sendSlack),
      sendSlackIfHighRisk: Boolean(sendSlackIfHighRisk),
      standardMode,
      standardIds: resolvedIds,
      mdFolderPath,
      aiProvider,
      aiModel,
      viewerUserId: userId,
    });
    res.json({ review });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Branch comparison failed.',
    });
  }
});

export default router;
