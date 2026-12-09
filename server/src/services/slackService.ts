import envConfig from '../config/env.js';
import {
  createSlackLog,
  getCodeReviewDetail,
  getRepositoryById,
  getRuntimeSettings,
  getSlackLogById,
} from '../db/database.js';
import {
  CodeReviewDetailDto,
  RepositoryRecord,
  SeverityLevel,
  SlackNotificationLogRecord,
} from '../types/index.js';
import { decryptSecret } from '../utils/crypto.js';
import logger from '../utils/logger.js';

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function highestReviewSeverity(review: CodeReviewDetailDto): SeverityLevel | null {
  if (review.criticalCount > 0) return 'critical';
  if (review.highCount > 0) return 'high';
  if (review.mediumCount > 0) return 'medium';
  if (review.lowCount > 0) return 'low';
  return null;
}

export function buildSlackReviewPayload(
  review: CodeReviewDetailDto,
  channel: string
): Record<string, unknown> {
  const verdictEmoji =
    review.productionVerdict === 'BLOCK_PRODUCTION'
      ? ':rotating_light:'
      : review.productionVerdict === 'NEEDS_REVIEW'
      ? ':warning:'
      : ':white_check_mark:';

  const verdictLabel = review.productionVerdict.replace(/_/g, ' ');
  const isBranchDiff = review.reviewType === 'branch_diff';
  const shortSha = review.commitSha.slice(0, 7);
  const parentShort = review.parentCommitSha ? review.parentCommitSha.slice(0, 7) : 'root';
  const dashboardUrl = `${envConfig.appBaseUrl}/?review=${review.id}`;

  const topFindings = review.findings.slice(0, 5);
  const findingsText =
    topFindings.length === 0
      ? '_No production risks detected in this diff._'
      : topFindings
          .map(
            (f) =>
              `• *[${f.severity.toUpperCase()}]* \`${f.filePath}${
                f.lineNumber ? `:${f.lineNumber}` : ''
              }\` — *${f.title}*\n   _${f.productionImpact}_`
          )
          .join('\n');

  const topMajorChanges = (review.majorChanges || []).slice(0, 4);
  const majorChangesSection =
    topMajorChanges.length > 0
      ? [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `*Major Changes Affecting Production:*\n${topMajorChanges
                .map(
                  (mc) =>
                    `• *[${mc.impactLevel.toUpperCase()}]* *${mc.title}*\n   _${mc.productionImpact}_`
                )
                .join('\n')}`,
            },
          },
        ]
      : [];

  const blocks: Array<Record<string, unknown>> = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `${review.repositoryName} — ${verdictLabel} (Risk ${review.riskScore}/100)`,
        emoji: true,
      },
    },
    {
      type: 'section',
      fields: [
        {
          type: 'mrkdwn',
          text: `*Verdict:*\n${verdictEmoji} *${verdictLabel}*`,
        },
        {
          type: 'mrkdwn',
          text: isBranchDiff
            ? `*Branch Comparison:*\n\`${review.baseBranch}\` → \`${review.targetBranch}\` (${review.commitsCount} commits)`
            : `*Branch & Commit:*\n\`${review.branch}\` • \`${shortSha}\` (parent \`${parentShort}\`)`,
        },
        {
          type: 'mrkdwn',
          text: isBranchDiff
            ? `*Diff Scope:*\n${review.filesChangedCount} files (+${review.additions}/-${review.deletions})`
            : `*Author:*\n${review.commitAuthor}`,
        },
        {
          type: 'mrkdwn',
          text: `*Findings:*\nCritical: *${review.criticalCount}* | High: *${review.highCount}* | Med: *${review.mediumCount}* | Low: *${review.lowCount}*`,
        },
      ],
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*${isBranchDiff ? 'Comparison Summary' : 'Commit Message'}:*\n>${
          review.commitMessage.split('\n')[0]
        }\n\n*AI Analysis Summary:*\n${review.summary}`,
      },
    },
    ...majorChangesSection,
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Top Production Risk Findings:*\n${findingsText}`,
      },
    },
    {
      type: 'actions',
      elements: [
        {
          type: 'button',
          text: {
            type: 'plain_text',
            text: 'Inspect Full Report & Diff',
          },
          url: dashboardUrl,
          style: review.productionVerdict === 'BLOCK_PRODUCTION' ? 'danger' : 'primary',
        },
        ...(review.compareUrl
          ? [
              {
                type: 'button',
                text: {
                  type: 'plain_text',
                  text: 'View Git Compare',
                },
                url: review.compareUrl,
              },
            ]
          : []),
      ],
    },
  ];

  return {
    channel,
    text: `${review.repositoryName} [${shortSha}]: ${verdictLabel} — Critical: ${review.criticalCount}, High: ${review.highCount}, Medium: ${review.mediumCount}, Low: ${review.lowCount}`,
    blocks,
  };
}

async function dispatchToSlack(
  payload: Record<string, unknown>,
  channel: string,
  settingsUserId?: string | null
): Promise<{
  deliveryMethod: 'webhook' | 'bot_api';
  ok: boolean;
  httpStatus: number | null;
  responseBody: string;
  errorMessage: string | null;
}> {
  const settings = getRuntimeSettings(settingsUserId);
  const webhookUrl = decryptSecret(settings.slackWebhookUrlEncrypted);
  const botToken = decryptSecret(settings.slackBotTokenEncrypted);

  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      return {
        deliveryMethod: 'webhook',
        ok: res.ok,
        httpStatus: res.status,
        responseBody: text.slice(0, 1000),
        errorMessage: res.ok ? null : `Slack Webhook HTTP ${res.status}: ${text}`,
      };
    } catch (err) {
      return {
        deliveryMethod: 'webhook',
        ok: false,
        httpStatus: null,
        responseBody: '',
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (botToken) {
    try {
      const res = await fetch('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${botToken}`,
        },
        body: JSON.stringify({ ...payload, channel }),
      });
      const text = await res.text();
      let parsedOk = res.ok;
      let errMsg: string | null = null;
      try {
        const parsed = JSON.parse(text) as { ok?: boolean; error?: string };
        if (parsed.ok === false) {
          parsedOk = false;
          errMsg = `Slack API error: ${parsed.error || 'unknown'}`;
        }
      } catch {
        // non-json response
      }
      return {
        deliveryMethod: 'bot_api',
        ok: parsedOk,
        httpStatus: res.status,
        responseBody: text.slice(0, 1000),
        errorMessage: errMsg,
      };
    } catch (err) {
      return {
        deliveryMethod: 'bot_api',
        ok: false,
        httpStatus: null,
        responseBody: '',
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    deliveryMethod: 'webhook',
    ok: false,
    httpStatus: null,
    responseBody: '',
    errorMessage: 'No Slack Webhook URL or Bot Token configured in Settings.',
  };
}

export async function sendReviewToSlack(
  reviewId: string,
  options?: { force?: boolean }
): Promise<SlackNotificationLogRecord> {
  const review = getCodeReviewDetail(reviewId);
  if (!review) {
    throw new Error('Code review not found.');
  }

  const repo: RepositoryRecord | null = getRepositoryById(review.repositoryId);
  const settingsUserId = repo?.ownerUserId || null;
  const settings = getRuntimeSettings(settingsUserId);
  const channel =
    repo?.slackChannelOverride || settings.slackChannelName || '#prod-code-alerts';

  const payload = buildSlackReviewPayload(review, channel);
  const payloadJson = JSON.stringify(payload, null, 2);

  if (!options?.force) {
    if (!settings.slackEnabledGlobal || (repo && !repo.slackEnabled)) {
      return createSlackLog({
        reviewId: review.id,
        repositoryId: review.repositoryId,
        channel,
        deliveryMethod: 'webhook',
        status: 'skipped',
        httpStatus: null,
        responseBody: null,
        payloadJson,
        errorMessage: 'Slack notifications disabled for this repository or globally.',
      });
    }

    const highest = highestReviewSeverity(review);
    if (
      highest &&
      SEVERITY_RANK[highest] < SEVERITY_RANK[settings.slackMinSeverity]
    ) {
      return createSlackLog({
        reviewId: review.id,
        repositoryId: review.repositoryId,
        channel,
        deliveryMethod: 'webhook',
        status: 'skipped',
        httpStatus: null,
        responseBody: null,
        payloadJson,
        errorMessage: `Highest finding (${highest}) is below configured Slack threshold (${settings.slackMinSeverity}).`,
      });
    }
  }

  const result = await dispatchToSlack(payload, channel, settingsUserId);
  const log = createSlackLog({
    reviewId: review.id,
    repositoryId: review.repositoryId,
    channel,
    deliveryMethod: result.deliveryMethod,
    status: result.ok ? 'delivered' : 'failed',
    httpStatus: result.httpStatus,
    responseBody: result.responseBody || null,
    payloadJson,
    errorMessage: result.errorMessage,
  });

  if (!result.ok) {
    logger.warn('Slack notification delivery failed', {
      reviewId,
      channel,
      error: result.errorMessage,
    });
  } else {
    logger.info('Slack notification delivered', { reviewId, channel });
  }

  return log;
}

export async function sendTestSlackNotification(
  overrideChannel?: string,
  settingsUserId?: string | null
): Promise<SlackNotificationLogRecord> {
  const settings = getRuntimeSettings(settingsUserId);
  const channel = overrideChannel || settings.slackChannelName || '#prod-code-alerts';

  const payload = {
    channel,
    text: 'CodeGuard AI — Slack Integration Test Successful',
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: 'CodeGuard AI — Slack Connection Verified',
          emoji: true,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `Your production risk & commit review reports will be delivered to *${channel}* automatically after every commit analysis.`,
        },
      },
    ],
  };

  const result = await dispatchToSlack(payload, channel, settingsUserId);
  return createSlackLog({
    reviewId: null,
    repositoryId: null,
    channel,
    deliveryMethod: result.deliveryMethod,
    status: result.ok ? 'delivered' : 'failed',
    httpStatus: result.httpStatus,
    responseBody: result.responseBody || null,
    payloadJson: JSON.stringify(payload, null, 2),
    errorMessage: result.errorMessage,
  });
}

export async function retrySlackNotification(
  logId: string
): Promise<SlackNotificationLogRecord> {
  const existing = getSlackLogById(logId);
  if (!existing) {
    throw new Error('Slack notification log entry not found.');
  }

  if (existing.reviewId) {
    return sendReviewToSlack(existing.reviewId, { force: true });
  }

  const repo = existing.repositoryId ? getRepositoryById(existing.repositoryId) : null;
  const payload = JSON.parse(existing.payloadJson) as Record<string, unknown>;
  const result = await dispatchToSlack(payload, existing.channel, repo?.ownerUserId || null);
  return createSlackLog({
    reviewId: existing.reviewId,
    repositoryId: existing.repositoryId,
    channel: existing.channel,
    deliveryMethod: result.deliveryMethod,
    status: result.ok ? 'delivered' : 'failed',
    httpStatus: result.httpStatus,
    responseBody: result.responseBody || null,
    payloadJson: existing.payloadJson,
    errorMessage: result.errorMessage,
  });
}
