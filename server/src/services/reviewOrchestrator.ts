import {
  completeCodeReview,
  createCodeReview,
  getCodeReviewDetail,
  getCodingStandardById,
  getRepositoryById,
  getRuntimeSettings,
  insertFindings,
  listAutoReviewRepositories,
  listCodeReviews,
  listCodingStandards,
  listDefaultCodingStandards,
  updateRepository,
  updateReviewScoreAndVerdict,
} from '../db/database.js';
import {
  CodeReviewDetailDto,
  CodingStandardRecord,
  DiffFile,
  StandardSelectionMode,
  TriggerType,
} from '../types/index.js';
import logger from '../utils/logger.js';
import {
  analyzeCommitComparison,
  AnalyzedFinding,
  calculateProductionRiskScore,
  detectMajorProductionChanges,
} from './codeAnalyzer.js';
import { detectStandardsMatchingDiff } from './markdownStandardParser.js';
import {
  fetchBranchComparison,
  fetchLatestCommitComparison,
} from './gitProvider.js';
import { sendReviewToSlack } from './slackService.js';

const activeRepoJobs = new Set<string>();
const activeBranchCompareJobs = new Set<string>();

function resolveStandardsForReview(
  files: DiffFile[],
  standardMode: StandardSelectionMode = 'default',
  standardIds?: string[]
): CodingStandardRecord[] {
  if (standardMode === 'none') {
    return [];
  }
  if (standardMode === 'selected') {
    const ids = (standardIds || []).filter(Boolean);
    const resolved: CodingStandardRecord[] = [];
    for (const id of ids) {
      const found = getCodingStandardById(id);
      if (found) resolved.push(found);
    }
    return resolved;
  }
  if (standardMode === 'auto') {
    return detectStandardsMatchingDiff(listCodingStandards(), files);
  }
  // 'default' mode
  return listDefaultCodingStandards();
}

export async function runRepositoryReview(
  repositoryId: string,
  triggerType: TriggerType = 'manual',
  options?: {
    branchOverride?: string;
    skipIfAlreadyReviewedSha?: boolean;
    standardMode?: StandardSelectionMode;
    standardIds?: string[];
  }
): Promise<CodeReviewDetailDto | null> {
  if (activeRepoJobs.has(repositoryId)) {
    throw new Error('A code review job is already running for this repository.');
  }

  const repo = getRepositoryById(repositoryId);
  if (!repo) {
    throw new Error('Repository not found.');
  }

  activeRepoJobs.add(repositoryId);
  const startedAt = Date.now();
  let reviewId = '';

  try {
    const branch = options?.branchOverride || repo.selectedBranch || repo.defaultBranch || 'main';
    const settings = getRuntimeSettings();

    updateRepository(repo.id, { lastReviewStatus: 'running' });

    const comparison = await fetchLatestCommitComparison(repo, branch);

    if (
      options?.skipIfAlreadyReviewedSha &&
      repo.lastCheckedCommitSha === comparison.commitSha
    ) {
      updateRepository(repo.id, { lastReviewStatus: 'completed' });
      return null;
    }

    const reviewRecord = createCodeReview({
      repositoryId: repo.id,
      branch: comparison.branch,
      commitSha: comparison.commitSha,
      parentCommitSha: comparison.parentCommitSha,
      commitMessage: comparison.commitMessage,
      commitAuthor: comparison.commitAuthor,
      commitAuthorEmail: comparison.commitAuthorEmail,
      committedAt: comparison.committedAt,
      compareUrl: comparison.compareUrl,
      status: 'running',
      triggerType,
      analyzerEngine: settings.aiProvider,
    });
    reviewId = reviewRecord.id;

    const standardMode = options?.standardMode || 'default';
    const standards = resolveStandardsForReview(
      comparison.files,
      standardMode,
      options?.standardIds
    );
    const analysis = await analyzeCommitComparison(comparison, {
      standards,
      standardMode,
    });
    insertFindings(reviewId, repo.id, analysis.findings);

    const durationMs = Date.now() - startedAt;
    completeCodeReview(reviewId, {
      status: 'completed',
      analyzerEngine: analysis.engineUsed,
      riskScore: analysis.riskScore,
      productionVerdict: analysis.productionVerdict,
      summary: analysis.summary,
      filesChangedCount: comparison.files.length,
      additions: comparison.totalAdditions,
      deletions: comparison.totalDeletions,
      criticalCount: analysis.criticalCount,
      highCount: analysis.highCount,
      mediumCount: analysis.mediumCount,
      lowCount: analysis.lowCount,
      diffFiles: comparison.files,
      majorChanges: analysis.majorChanges,
      riskBreakdown: analysis.riskBreakdown,
      appliedStandards: analysis.appliedStandards,
      durationMs,
    });

    updateRepository(repo.id, {
      lastCheckedCommitSha: comparison.commitSha,
      lastReviewStatus: 'completed',
      lastReviewAt: new Date().toISOString(),
    });

    // Automatically deliver report to configured Slack channel if enabled
    if (repo.slackEnabled) {
      await sendReviewToSlack(reviewId).catch((err) => {
        logger.error('Failed to send Slack report after review completion', err);
      });
    }

    logger.info('Completed repository code review', {
      repositoryId: repo.id,
      reviewId,
      commitSha: comparison.commitSha.slice(0, 7),
      verdict: analysis.productionVerdict,
      findingsCount: analysis.findings.length,
    });

    return getCodeReviewDetail(reviewId);
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - startedAt;

    if (reviewId) {
      completeCodeReview(reviewId, {
        status: 'failed',
        analyzerEngine: 'builtin',
        riskScore: 0,
        productionVerdict: 'NEEDS_REVIEW',
        summary: `Analysis failed: ${errorMessage}`,
        filesChangedCount: 0,
        additions: 0,
        deletions: 0,
        criticalCount: 0,
        highCount: 0,
        mediumCount: 0,
        lowCount: 0,
        diffFiles: [],
        errorMessage,
        durationMs,
      });
    } else {
      const failedRecord = createCodeReview({
        repositoryId: repo.id,
        branch: options?.branchOverride || repo.selectedBranch || repo.defaultBranch || 'main',
        commitSha: repo.lastCheckedCommitSha || 'unknown',
        parentCommitSha: null,
        commitMessage: 'Failed to fetch latest commit',
        commitAuthor: 'System',
        commitAuthorEmail: null,
        committedAt: new Date().toISOString(),
        compareUrl: null,
        status: 'failed',
        triggerType,
        analyzerEngine: 'builtin',
      });
      reviewId = failedRecord.id;
      completeCodeReview(reviewId, {
        status: 'failed',
        analyzerEngine: 'builtin',
        riskScore: 0,
        productionVerdict: 'NEEDS_REVIEW',
        summary: `Analysis failed: ${errorMessage}`,
        filesChangedCount: 0,
        additions: 0,
        deletions: 0,
        criticalCount: 0,
        highCount: 0,
        mediumCount: 0,
        lowCount: 0,
        diffFiles: [],
        errorMessage,
        durationMs,
      });
    }

    updateRepository(repo.id, {
      lastReviewStatus: 'failed',
      lastReviewAt: new Date().toISOString(),
    });

    logger.error('Repository code review failed', err);
    throw err;
  } finally {
    activeRepoJobs.delete(repositoryId);
  }
}

export async function runBranchComparisonReview(
  repositoryId: string,
  baseBranch: string,
  targetBranch: string,
  options?: {
    sendSlack?: boolean;
    sendSlackIfHighRisk?: boolean;
    standardMode?: StandardSelectionMode;
    standardIds?: string[];
  }
): Promise<CodeReviewDetailDto> {
  const base = baseBranch.trim();
  const target = targetBranch.trim();
  if (!base || !target) {
    throw new Error('Both base branch and compare branch are required.');
  }
  if (base === target) {
    throw new Error('Base branch and compare branch must be different.');
  }

  const jobKey = `${repositoryId}:${base}:${target}`;
  if (activeBranchCompareJobs.has(jobKey)) {
    throw new Error('A branch comparison job for these branches is already running.');
  }

  const repo = getRepositoryById(repositoryId);
  if (!repo) {
    throw new Error('Repository not found.');
  }

  activeBranchCompareJobs.add(jobKey);
  const startedAt = Date.now();
  let reviewId = '';

  try {
    const settings = getRuntimeSettings();
    const comparison = await fetchBranchComparison(repo, base, target);

    const reviewRecord = createCodeReview({
      repositoryId: repo.id,
      reviewType: 'branch_diff',
      branch: comparison.branch,
      baseBranch: base,
      targetBranch: target,
      commitsCount: comparison.commitsCount ?? comparison.commits?.length ?? 0,
      commitSha: comparison.commitSha,
      parentCommitSha: comparison.parentCommitSha,
      commitMessage: comparison.commitMessage,
      commitAuthor: comparison.commitAuthor,
      commitAuthorEmail: comparison.commitAuthorEmail,
      committedAt: comparison.committedAt,
      compareUrl: comparison.compareUrl,
      status: 'running',
      triggerType: 'manual',
      analyzerEngine: settings.aiProvider,
    });
    reviewId = reviewRecord.id;

    const standardMode = options?.standardMode || 'default';
    const standards = resolveStandardsForReview(
      comparison.files,
      standardMode,
      options?.standardIds
    );
    const analysis = await analyzeCommitComparison(comparison, {
      standards,
      standardMode,
    });
    insertFindings(reviewId, repo.id, analysis.findings);

    const durationMs = Date.now() - startedAt;
    completeCodeReview(reviewId, {
      status: 'completed',
      analyzerEngine: analysis.engineUsed,
      riskScore: analysis.riskScore,
      productionVerdict: analysis.productionVerdict,
      summary: analysis.summary,
      filesChangedCount: comparison.files.length,
      additions: comparison.totalAdditions,
      deletions: comparison.totalDeletions,
      criticalCount: analysis.criticalCount,
      highCount: analysis.highCount,
      mediumCount: analysis.mediumCount,
      lowCount: analysis.lowCount,
      diffFiles: comparison.files,
      commits: comparison.commits || [],
      majorChanges: analysis.majorChanges,
      riskBreakdown: analysis.riskBreakdown,
      appliedStandards: analysis.appliedStandards,
      durationMs,
    });

    const isHighRisk =
      analysis.productionVerdict !== 'SAFE_TO_DEPLOY' ||
      analysis.criticalCount > 0 ||
      analysis.highCount > 0 ||
      analysis.riskScore >= settings.riskScoringPolicy.reviewThreshold;

    const shouldSendSlack =
      repo.slackEnabled &&
      (options?.sendSlack || (options?.sendSlackIfHighRisk && isHighRisk));

    if (shouldSendSlack) {
      await sendReviewToSlack(reviewId).catch((err) => {
        logger.error('Failed to send Slack report after branch comparison', err);
      });
    }

    logger.info('Completed branch-to-branch comparison review', {
      repositoryId: repo.id,
      reviewId,
      baseBranch: base,
      targetBranch: target,
      verdict: analysis.productionVerdict,
      majorChangesCount: analysis.majorChanges.length,
      findingsCount: analysis.findings.length,
    });

    return getCodeReviewDetail(reviewId)!;
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - startedAt;

    if (reviewId) {
      completeCodeReview(reviewId, {
        status: 'failed',
        analyzerEngine: 'builtin',
        riskScore: 0,
        productionVerdict: 'NEEDS_REVIEW',
        summary: `Branch comparison failed: ${errorMessage}`,
        filesChangedCount: 0,
        additions: 0,
        deletions: 0,
        criticalCount: 0,
        highCount: 0,
        mediumCount: 0,
        lowCount: 0,
        diffFiles: [],
        commits: [],
        majorChanges: [],
        errorMessage,
        durationMs,
      });
    }

    logger.error('Branch-to-branch comparison failed', err);
    throw err;
  } finally {
    activeBranchCompareJobs.delete(jobKey);
  }
}

export function recalculateAllReviewScores(): {
  updatedCount: number;
} {
  const settings = getRuntimeSettings();
  const reviews = listCodeReviews({ status: 'completed', limit: 500 });
  let updatedCount = 0;

  for (const item of reviews) {
    const detail = getCodeReviewDetail(item.id);
    if (!detail) continue;

    const mappedFindings: AnalyzedFinding[] = detail.findings.map((f) => ({
      severity: f.severity,
      category: f.category,
      title: f.title,
      description: f.description,
      productionImpact: f.productionImpact,
      recommendation: f.recommendation,
      filePath: f.filePath,
      lineNumber: f.lineNumber,
      codeSnippet: f.codeSnippet,
      ruleId: f.ruleId,
      source: f.source,
    }));

    const majorChanges =
      detail.majorChanges.length > 0
        ? detail.majorChanges
        : detectMajorProductionChanges(
            {
              comparisonType: detail.reviewType,
              branch: detail.branch,
              baseBranch: detail.baseBranch,
              targetBranch: detail.targetBranch,
              commitsCount: detail.commitsCount,
              commits: detail.commits,
              commitSha: detail.commitSha,
              parentCommitSha: detail.parentCommitSha,
              commitMessage: detail.commitMessage,
              commitAuthor: detail.commitAuthor,
              commitAuthorEmail: detail.commitAuthorEmail,
              committedAt: detail.committedAt,
              compareUrl: detail.compareUrl,
              files: detail.diffFiles,
              totalAdditions: detail.additions,
              totalDeletions: detail.deletions,
            },
            mappedFindings
          );

    const { riskScore, productionVerdict, riskBreakdown } =
      calculateProductionRiskScore({
        criticalCount: detail.criticalCount,
        highCount: detail.highCount,
        mediumCount: detail.mediumCount,
        lowCount: detail.lowCount,
        majorChanges,
        files: detail.diffFiles,
        totalAdditions: detail.additions,
        totalDeletions: detail.deletions,
        policy: settings.riskScoringPolicy,
      });

    updateReviewScoreAndVerdict(detail.id, {
      riskScore,
      productionVerdict,
      riskBreakdown,
      majorChanges,
    });
    updatedCount += 1;
  }

  return { updatedCount };
}

export async function pollAutoReviewRepositories(): Promise<void> {
  const repos = listAutoReviewRepositories();
  for (const repo of repos) {
    if (activeRepoJobs.has(repo.id)) continue;
    try {
      await runRepositoryReview(repo.id, 'auto_poll', {
        skipIfAlreadyReviewedSha: true,
      });
    } catch (err) {
      logger.warn('Auto-poll check failed for repository', {
        repositoryId: repo.id,
        name: repo.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
