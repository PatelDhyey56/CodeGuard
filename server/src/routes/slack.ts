import { Router, Request, Response } from 'express';
import {
  getRepositoryById,
  getSlackLogById,
  listSlackLogs,
} from '../db/database.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import {
  retrySlackNotification,
  sendTestSlackNotification,
} from '../services/slackService.js';

const router = Router();

router.get('/logs', (req: Request, res: Response) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    const viewerUserId = (req as AuthenticatedRequest).authUser?.id;
    const logs = listSlackLogs(limit, viewerUserId);
    res.json({ logs });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to fetch Slack logs.',
    });
  }
});

router.post('/test', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const channel = req.body?.channel ? String(req.body.channel) : undefined;
    const log = await sendTestSlackNotification(channel, userId);
    res.json({ log });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Slack test failed.',
    });
  }
});

router.post('/logs/:id/retry', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existingLog = getSlackLogById(String(req.params.id));
    if (existingLog?.repositoryId) {
      const repo = getRepositoryById(existingLog.repositoryId);
      if (!userId || !repo || repo.ownerUserId !== userId) {
        res.status(403).json({ error: 'Only the repository creator can retry Slack notifications.' });
        return;
      }
    }
    const log = await retrySlackNotification(String(req.params.id));
    res.json({ log });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Slack retry failed.',
    });
  }
});

export default router;
