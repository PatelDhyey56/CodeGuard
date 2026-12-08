import { Router, Request, Response } from 'express';
import { getDashboardAnalytics } from '../db/database.js';
import { AuthenticatedRequest } from '../middleware/auth.js';

const router = Router();

function resolveDateRange(
  range: string,
  customFrom?: string,
  customTo?: string
): { fromIso: string; toIso: string } {
  const now = new Date();
  const toIso = customTo ? new Date(customTo).toISOString() : now.toISOString();

  if (range === 'custom' && customFrom) {
    const start = new Date(customFrom);
    const end = customTo ? new Date(customTo) : now;
    if (!Number.isNaN(start.getTime())) {
      end.setHours(23, 59, 59, 999);
      return { fromIso: start.toISOString(), toIso: end.toISOString() };
    }
  }

  const start = new Date(now);
  if (range === 'today') {
    start.setHours(0, 0, 0, 0);
  } else if (range === '7d') {
    start.setDate(start.getDate() - 7);
  } else if (range === '90d') {
    start.setDate(start.getDate() - 90);
  } else {
    // default 30d
    start.setDate(start.getDate() - 30);
  }

  return { fromIso: start.toISOString(), toIso };
}

router.get('/analytics', (req: Request, res: Response) => {
  try {
    const range = String(req.query.range || '30d');
    const customFrom = req.query.from ? String(req.query.from) : undefined;
    const customTo = req.query.to ? String(req.query.to) : undefined;
    const { fromIso, toIso } = resolveDateRange(range, customFrom, customTo);
    const viewerUserId = (req as AuthenticatedRequest).authUser?.id;

    const analytics = getDashboardAnalytics(fromIso, toIso, viewerUserId);
    res.json({
      range,
      from: fromIso,
      to: toIso,
      ...analytics,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load dashboard analytics.',
    });
  }
});

export default router;
