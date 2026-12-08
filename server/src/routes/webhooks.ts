import { Router, Request, Response } from 'express';
import { getRepositoryById } from '../db/database.js';
import { verifyGithubWebhookSignature } from '../services/gitProvider.js';
import { runRepositoryReview } from '../services/reviewOrchestrator.js';
import logger from '../utils/logger.js';

const router = Router();

router.post('/github/:repoId', (req: Request, res: Response) => {
  const repoId = String(req.params.repoId);
  const repo = getRepositoryById(repoId);
  if (!repo || repo.provider !== 'github') {
    res.status(404).json({ error: 'Repository not found.' });
    return;
  }

  const rawBody = JSON.stringify(req.body || {});
  const signature = req.header('x-hub-signature-256');
  if (signature && !verifyGithubWebhookSignature(rawBody, signature, repo.webhookSecret)) {
    res.status(401).json({ error: 'Invalid GitHub webhook signature.' });
    return;
  }

  const event = req.header('x-github-event') || 'push';
  if (event === 'ping') {
    res.json({ ok: true, message: 'GitHub webhook ping acknowledged.' });
    return;
  }

  if (event !== 'push') {
    res.json({ ok: true, ignored: true, event });
    return;
  }

  const ref = String((req.body as { ref?: string })?.ref || '');
  const pushedBranch = ref.replace('refs/heads/', '');
  const trackedBranch = repo.selectedBranch || repo.defaultBranch;

  if (pushedBranch && pushedBranch !== trackedBranch) {
    res.json({ ok: true, ignored: true, reason: `Push was to ${pushedBranch}, tracking ${trackedBranch}` });
    return;
  }

  if (!repo.autoReviewEnabled) {
    res.json({ ok: true, ignored: true, reason: 'Automatic review disabled for this repository.' });
    return;
  }

  runRepositoryReview(repo.id, 'webhook').catch((err) => {
    logger.error('GitHub webhook review trigger failed', err);
  });

  res.status(202).json({ accepted: true, repositoryId: repo.id, branch: trackedBranch });
});

router.post('/gitlab/:repoId', (req: Request, res: Response) => {
  const repoId = String(req.params.repoId);
  const repo = getRepositoryById(repoId);
  if (!repo || repo.provider !== 'gitlab') {
    res.status(404).json({ error: 'Repository not found.' });
    return;
  }

  const tokenHeader = req.header('x-gitlab-token');
  if (tokenHeader && tokenHeader !== repo.webhookSecret) {
    res.status(401).json({ error: 'Invalid GitLab webhook token.' });
    return;
  }

  const ref = String((req.body as { ref?: string })?.ref || '');
  const pushedBranch = ref.replace('refs/heads/', '');
  const trackedBranch = repo.selectedBranch || repo.defaultBranch;

  if (pushedBranch && pushedBranch !== trackedBranch) {
    res.json({ ok: true, ignored: true, reason: `Push was to ${pushedBranch}, tracking ${trackedBranch}` });
    return;
  }

  if (!repo.autoReviewEnabled) {
    res.json({ ok: true, ignored: true, reason: 'Automatic review disabled for this repository.' });
    return;
  }

  runRepositoryReview(repo.id, 'webhook').catch((err) => {
    logger.error('GitLab webhook review trigger failed', err);
  });

  res.status(202).json({ accepted: true, repositoryId: repo.id, branch: trackedBranch });
});

export default router;
