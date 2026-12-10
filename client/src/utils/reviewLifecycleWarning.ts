import { CodeReviewDetail } from '../types';

export interface LifecyclePopupApi {
  showToast: (options: {
    title: string;
    message: string;
    detail?: string;
    tone?: 'danger' | 'warning' | 'info' | 'success';
    durationMs?: number;
    actionLabel?: string;
    onAction?: () => void;
  }) => string;
}

/**
 * Returns true when a review has active unfixed issues or pending code fixes that
 * need inspection/editing in Web VS Code. Returns false once a review passes cleanly
 * or all raised issues have been solved.
 */
export function hasPendingReviewFixes(
  review:
    | Pick<
        CodeReviewDetail,
        'productionVerdict' | 'findings' | 'suggestions' | 'issueLifecycle'
      >
    | null
    | undefined
): boolean {
  if (!review) return false;
  if (review.issueLifecycle) {
    if (
      review.issueLifecycle.status === 'resolved' &&
      review.issueLifecycle.activeOpenCount === 0
    ) {
      return false;
    }
    if (review.issueLifecycle.activeOpenCount > 0) return true;
  }
  if (review.productionVerdict === 'SAFE_TO_DEPLOY' && review.findings.length === 0) {
    return false;
  }
  const hasActiveSuggestions = (review.suggestions || []).some(
    (s) => s.status === 'pending' || s.status === 'approved' || s.status === 'rejected'
  );
  return review.findings.length > 0 || hasActiveSuggestions;
}

/**
 * Returns true when a review response indicates the repo/branch already had open
 * unfixed issues that remain unresolved (no duplicate log created).
 */
export function hasUnfixedRaisedIssues(
  review: Pick<CodeReviewDetail, 'issueLifecycle'> | null | undefined
): boolean {
  const lc = review?.issueLifecycle;
  return Boolean(
    lc &&
      lc.activeOpenCount > 0 &&
      (lc.deduplicated || lc.status === 'already_raised')
  );
}

/**
 * Displays a non-blocking toast notification whenever a user re-triggers a code review
 * on unfixed raised issues, optionally letting them jump straight to inspect & fix.
 */
export function showUnfixedRaisedIssuesPopup(params: {
  popup: LifecyclePopupApi;
  review: CodeReviewDetail;
  repoName?: string;
  onInspectIssues?: () => void;
}): boolean {
  const lc = params.review.issueLifecycle;
  const openCount = lc?.activeOpenCount ?? 0;
  const targetLabel = params.repoName || params.review.repositoryName || 'This repository';

  const message = `${targetLabel} already has ${openCount} open raised issue(s) that are not fixed yet.`;
  const detail =
    lc?.message ||
    'Please fix these logged issues before re-checking this repository. No new duplicate review log was created.';

  params.popup.showToast({
    tone: 'warning',
    title: 'Code Review Already Raised Issues',
    message,
    detail,
    durationMs: 7000,
    ...(params.onInspectIssues
      ? {
          actionLabel: 'View & Fix Issues',
          onAction: params.onInspectIssues,
        }
      : {}),
  });
  return false;
}

/**
 * Formats and displays a consistent toast notification for Slack report delivery status.
 */
export function notifySlackDeliveryToast(
  popup: LifecyclePopupApi,
  slackLog: { status: string; channel: string; errorMessage?: string | null }
): string {
  const isDelivered = slackLog.status === 'delivered';
  popup.showToast({
    tone: isDelivered ? 'success' : 'warning',
    title: isDelivered ? 'Slack Alert Sent' : 'Slack Notification Update',
    message: isDelivered
      ? `Report delivered to ${slackLog.channel}.`
      : `${slackLog.status}: ${slackLog.errorMessage || ''}`,
  });
  return isDelivered
    ? `Report delivered to Slack (${slackLog.channel})`
    : `Slack status: ${slackLog.status} — ${slackLog.errorMessage || ''}`;
}
