import { getRuntimeSettings } from '../db/database.js';
import { pollAutoReviewRepositories } from './reviewOrchestrator.js';
import logger from '../utils/logger.js';

let pollTimer: NodeJS.Timeout | null = null;
let currentIntervalSeconds = 0;

export function startAutoReviewScheduler(): void {
  const settings = getRuntimeSettings();
  const intervalSeconds = settings.pollIntervalSeconds;

  if (pollTimer && currentIntervalSeconds === intervalSeconds) {
    return;
  }

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  currentIntervalSeconds = intervalSeconds;
  if (intervalSeconds <= 0) {
    logger.info('Auto-review polling scheduler disabled (interval = 0)');
    return;
  }

  const ms = Math.max(15, intervalSeconds) * 1000;
  logger.info('Auto-review polling scheduler started', { intervalSeconds });

  pollTimer = setInterval(() => {
    pollAutoReviewRepositories().catch((err) => {
      logger.error('Scheduler cycle error', err);
    });
  }, ms);
}

export function stopAutoReviewScheduler(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
    currentIntervalSeconds = 0;
  }
}
