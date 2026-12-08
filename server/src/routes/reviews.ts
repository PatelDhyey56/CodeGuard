import { Router, Request, Response } from 'express';
import {
  canUserAccessRepository,
  getCodeReviewDetail,
  listCodeReviews,
} from '../db/database.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import {
  recalculateAllReviewScores,
  runBranchComparisonReview,
  runRepositoryReview,
} from '../services/reviewOrchestrator.js';
import { sendReviewToSlack } from '../services/slackService.js';
import { AiProviderType, ReviewType, StandardSelectionMode } from '../types/index.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  try {
    const viewerUserId = (req as AuthenticatedRequest).authUser?.id;
    const reviewTypeParam = req.query.reviewType ? String(req.query.reviewType) : undefined;
    const reviewType: ReviewType | 'all' | undefined =
      reviewTypeParam === 'commit' || reviewTypeParam === 'branch_diff' || reviewTypeParam === 'all'
        ? reviewTypeParam
        : undefined;

    const reviews = listCodeReviews({
      repositoryId: req.query.repositoryId ? String(req.query.repositoryId) : undefined,
      reviewType,
      status: req.query.status ? String(req.query.status) : undefined,
      severity: req.query.severity ? String(req.query.severity) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 100,
      viewerUserId,
    });
    res.json({ reviews });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list code reviews.',
    });
  }
});

router.post('/recalculate-scores', (_req: Request, res: Response) => {
  try {
    const result = recalculateAllReviewScores();
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to recalculate risk scores.',
    });
  }
});

router.get('/:id', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const detail = getCodeReviewDetail(String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Code review not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, detail.repositoryId)) {
      res.status(403).json({ error: 'Access denied for this code review.' });
      return;
    }
    res.json({ review: detail });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load review detail.',
    });
  }
});

router.post('/:id/send-slack', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const detail = getCodeReviewDetail(String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Code review not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, detail.repositoryId)) {
      res.status(403).json({ error: 'Access denied for this code review.' });
      return;
    }
    const log = await sendReviewToSlack(String(req.params.id), { force: true });
    res.json({ slackLog: log });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to send Slack report.',
    });
  }
});

router.post('/:id/rerun', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = getCodeReviewDetail(String(req.params.id));
    if (!existing) {
      res.status(404).json({ error: 'Code review not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, existing.repositoryId)) {
      res.status(403).json({ error: 'Access denied for this code review.' });
      return;
    }

    const body = (req.body || {}) as {
      standardMode?: StandardSelectionMode;
      standardId?: string;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    };
    const resolvedIds = Array.isArray(body.standardIds)
      ? body.standardIds
      : body.standardId
        ? [body.standardId]
        : undefined;

    const review =
      existing.reviewType === 'branch_diff' && existing.baseBranch && existing.targetBranch
        ? await runBranchComparisonReview(
            existing.repositoryId,
            existing.baseBranch,
            existing.targetBranch,
            {
              standardMode: body.standardMode,
              standardIds: resolvedIds,
              mdFolderPath: body.mdFolderPath,
              aiProvider: body.aiProvider,
              aiModel: body.aiModel,
            }
          )
        : await runRepositoryReview(existing.repositoryId, 'manual', {
            branchOverride: existing.branch,
            standardMode: body.standardMode,
            standardIds: resolvedIds,
            mdFolderPath: body.mdFolderPath,
            aiProvider: body.aiProvider,
            aiModel: body.aiModel,
          });
    res.json({ review });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to re-run analysis.',
    });
  }
});

export default router;
