import { Router, Request, Response } from 'express';
import { getCodeReviewDetail, listCodeReviews } from '../db/database.js';
import {
  recalculateAllReviewScores,
  runBranchComparisonReview,
  runRepositoryReview,
} from '../services/reviewOrchestrator.js';
import { sendReviewToSlack } from '../services/slackService.js';
import { ReviewType } from '../types/index.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  try {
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
    const detail = getCodeReviewDetail(String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Code review not found.' });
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
    const existing = getCodeReviewDetail(String(req.params.id));
    if (!existing) {
      res.status(404).json({ error: 'Code review not found.' });
      return;
    }
    const review =
      existing.reviewType === 'branch_diff' && existing.baseBranch && existing.targetBranch
        ? await runBranchComparisonReview(
            existing.repositoryId,
            existing.baseBranch,
            existing.targetBranch
          )
        : await runRepositoryReview(existing.repositoryId, 'manual', {
            branchOverride: existing.branch,
          });
    res.json({ review });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to re-run analysis.',
    });
  }
});

export default router;
