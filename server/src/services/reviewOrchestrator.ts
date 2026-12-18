import {
  canUserAccessStandard,
  completeCodeReview,
  createCodeReview,
  findLatestReviewForScope,
  getCodeReviewDetail,
  getCodingStandardById,
  getRepositoryById,
  getRuntimeSettings,
  insertCodeSuggestions,
  insertFindings,
  listAutoReviewRepositories,
  listCodeReviews,
  listCodingStandards,
  listDefaultCodingStandards,
  listRepositories,
  requireConfiguredUserAiAgent,
  updateRepository,
  resetCodeReviewResults,
  updateReviewScoreAndVerdict,
  updateCodeReviewSnapshot,
} from '../db/database.js';
import {
  AiProviderType,
  AnalyzedFindingInput,
  CodeReviewDetailDto,
  CodingStandardRecord,
  DiffFile,
  FindingRecord,
  RepoIssueTopicRecord,
  StandardSelectionMode,
  TriggerType,
} from '../types/index.js';
import logger from '../utils/logger.js';
import {
  AnalysisResult,
  analyzeCommitComparison,
  AnalyzedFinding,
  calculateProductionRiskScore,
  detectMajorProductionChanges,
  resolveModelCandidates,
  synthesizeMissingAiSuggestions,
} from './codeAnalyzer.js';
import {
  buildScopeKey,
  checkDuplicateCommitAttempt,
  reconcileCommitIssueTopics,
} from './issueLifecycle.js';
import {
  detectStandardsMatchingDiff,
  loadSingleMarkdownFileFromPath,
  scanMarkdownFolder,
} from './markdownStandardParser.js';
import {
  fetchBranchComparison,
  fetchLatestCommitComparison,
} from './gitProvider.js';
import { fetchLocalLatestComparison } from './localFolderProvider.js';
import { generateCodeSuggestionsForFindings } from './codeSuggestionEngine.js';
import {
  ensureUserReviewMemoryStandard,
  updateUserReviewMemoryOnReview,
} from './reviewMemoryService.js';
import { sendReviewToSlack } from './slackService.js';
import {
  refreshRepositoryContext,
  syncProjectPolicyAndStatusMarkdown,
} from './repositoryContextService.js';
import { runLocalLinters } from './localLintService.js';

const activeRepoJobs = new Set<string>();
const activeBranchCompareJobs = new Set<string>();

function normalizeFindingFilePath(fp: string): string {
  return fp.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Persists findings and AI/static code suggestions for a review run cleanly.
 */
async function persistReviewFindingsAndSuggestions(
  reviewId: string,
  repositoryId: string,
  findingsToStore: AnalyzedFindingInput[],
  analyzedFindings: AnalyzedFinding[],
  diffFiles: DiffFile[],
  projectRoot?: string,
  alreadyRaisedTopics: RepoIssueTopicRecord[] = [],
  aiFixConfig?: {
    provider: AiProviderType;
    apiKey: string;
    model: string;
    baseUrl: string;
  }
): Promise<void> {
  resetCodeReviewResults(reviewId);
  const insertedFindings = insertFindings(reviewId, repositoryId, findingsToStore);

  const aiSuggestedCodeByFindingKey = new Map<string, string>();
  const aiOriginalCodeByFindingKey = new Map<string, string>();
  for (const f of analyzedFindings) {
    if (f.suggestedCode && f.suggestedCode.trim()) {
      const normPath = normalizeFindingFilePath(f.filePath);
      aiSuggestedCodeByFindingKey.set(
        `${normPath}:${f.lineNumber ?? 0}:${f.category}`,
        f.suggestedCode
      );
      aiSuggestedCodeByFindingKey.set(`${normPath}:${f.lineNumber ?? 0}`, f.suggestedCode);
      if (f.codeSnippet && f.codeSnippet.trim()) {
        aiSuggestedCodeByFindingKey.set(
          `${normPath}:snip:${f.codeSnippet.trim()}`,
          f.suggestedCode
        );
      }
    }
  }

  // Also include open alreadyRaisedTopics present in diffFiles that were not re-inserted as newFindings
  const insertedKeys = new Set(
    insertedFindings.map(
      (f) => `${normalizeFindingFilePath(f.filePath)}:${f.lineNumber ?? 0}:${f.ruleId}`
    )
  );
  const openTopicCandidates: FindingRecord[] = alreadyRaisedTopics
    .filter(
      (t) =>
        !insertedKeys.has(
          `${normalizeFindingFilePath(t.filePath)}:${t.lineNumber ?? 0}:${t.ruleId}`
        )
    )
    .map((t) => ({
      id: `topic:${t.id}`,
      reviewId,
      repositoryId,
      severity: t.severity,
      category: t.category,
      title: t.title,
      description: t.recommendation || t.title,
      productionImpact: 'Unfixed issue from earlier review.',
      recommendation: t.recommendation,
      filePath: t.filePath,
      lineNumber: t.lineNumber,
      codeSnippet: null,
      ruleId: t.ruleId,
      source: 'static_engine',
      createdAt: t.createdAt,
    }));

  const candidateFindings: FindingRecord[] = [...insertedFindings, ...openTopicCandidates];

  let generatedSuggestions = generateCodeSuggestionsForFindings({
    findings: candidateFindings,
    diffFiles,
    aiSuggestedCodeByFindingKey,
    aiOriginalCodeByFindingKey,
    projectRoot,
  });

  // Focused second-pass AI fix synthesis for findings that still lack a verified code suggestion
  if (aiFixConfig && aiFixConfig.provider !== 'builtin' && aiFixConfig.apiKey.trim()) {
    const coveredIds = new Set(
      generatedSuggestions.map((s) => s.findingId).filter((id): id is string => Boolean(id))
    );
    const coveredCoords = new Set(
      generatedSuggestions.map(
        (s) => `${normalizeFindingFilePath(s.filePath)}:${s.lineNumber ?? 0}`
      )
    );
    const uncoveredFindings = candidateFindings.filter((f) => {
      if (coveredIds.has(f.id)) return false;
      const coord = `${normalizeFindingFilePath(f.filePath)}:${f.lineNumber ?? 0}`;
      if (f.lineNumber !== null && coveredCoords.has(coord)) return false;
      return Boolean(f.filePath && f.filePath !== 'repository' && f.filePath !== 'general');
    });

    if (uncoveredFindings.length > 0) {
      const synthesized = await synthesizeMissingAiSuggestions({
        findings: uncoveredFindings,
        diffFiles,
        ...aiFixConfig,
      });
      if (synthesized.size > 0) {
        for (const [findingId, fix] of synthesized.entries()) {
          aiSuggestedCodeByFindingKey.set(`id:${findingId}`, fix.suggestedCode);
          if (fix.originalCode) {
            aiOriginalCodeByFindingKey.set(findingId, fix.originalCode);
          }
        }
        const extraSuggestions = generateCodeSuggestionsForFindings({
          findings: uncoveredFindings,
          diffFiles,
          aiSuggestedCodeByFindingKey,
          aiOriginalCodeByFindingKey,
          projectRoot,
        }).filter(
          (g) =>
            !coveredCoords.has(`${normalizeFindingFilePath(g.filePath)}:${g.lineNumber ?? 0}`)
        );
        generatedSuggestions = [...generatedSuggestions, ...extraSuggestions];
      }
    }
  }

  const sanitizedSuggestions = generatedSuggestions.map((s) => ({
    ...s,
    findingId: s.findingId && s.findingId.startsWith('topic:') ? null : s.findingId,
  }));

  if (sanitizedSuggestions.length > 0) {
    insertCodeSuggestions(reviewId, repositoryId, sanitizedSuggestions);
  }
}

function summarizeAnalysisWithLifecycle(params: {
  repositoryId: string;
  reviewType: 'commit' | 'branch_diff';
  scopeKey: string;
  commitSha: string;
  comparison: {
    files: DiffFile[];
    totalAdditions: number;
    totalDeletions: number;
  };
  analysis: AnalysisResult;
  settingsUserId?: string | null;
}) {
  const settings = getRuntimeSettings(params.settingsUserId);
  const { newFindings, lifecycle } = reconcileCommitIssueTopics({
    repositoryId: params.repositoryId,
    reviewType: params.reviewType,
    scopeKey: params.scopeKey,
    commitSha: params.commitSha,
    touchedFiles: params.comparison.files,
    analyzedFindings: params.analysis.findings,
  });

  const criticalCount =
    newFindings.filter((f) => f.severity === 'critical').length +
    lifecycle.alreadyRaisedTopics.filter((t) => t.severity === 'critical').length;
  const highCount =
    newFindings.filter((f) => f.severity === 'high').length +
    lifecycle.alreadyRaisedTopics.filter((t) => t.severity === 'high').length;
  const mediumCount =
    newFindings.filter((f) => f.severity === 'medium').length +
    lifecycle.alreadyRaisedTopics.filter((t) => t.severity === 'medium').length;
  const lowCount =
    newFindings.filter((f) => f.severity === 'low').length +
    lifecycle.alreadyRaisedTopics.filter((t) => t.severity === 'low').length;

  const hasOpenIssues =
    newFindings.length > 0 || lifecycle.alreadyRaisedTopics.length > 0;

  const scoreEval = calculateProductionRiskScore({
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    majorChanges: hasOpenIssues ? params.analysis.majorChanges : [],
    files: params.comparison.files,
    totalAdditions: params.comparison.totalAdditions,
    totalDeletions: params.comparison.totalDeletions,
    policy: settings.riskScoringPolicy,
  });

  const summary =
    lifecycle.status === 'resolved' || lifecycle.status === 'already_raised'
      ? `${lifecycle.message} ${params.analysis.summary}`.trim()
      : lifecycle.alreadyRaisedTopics.length > 0
      ? `${lifecycle.message} ${params.analysis.summary}`.trim()
      : params.analysis.summary;

  const findingsToStore = newFindings;

  return {
    newFindings,
    findingsToStore,
    lifecycle,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    riskScore: scoreEval.riskScore,
    productionVerdict: scoreEval.productionVerdict,
    riskBreakdown: scoreEval.riskBreakdown,
    summary,
  };
}

async function resolveStandardsForReview(
  files: DiffFile[],
  standardMode: StandardSelectionMode = 'default',
  standardIds?: string[],
  mdFolderPath?: string,
  effectiveUserId?: string | null
): Promise<CodingStandardRecord[]> {
  if (standardMode === 'none') {
    return [];
  }

  const settings = getRuntimeSettings(effectiveUserId);
  const folderPath = (mdFolderPath || settings.defaultMdFolderPath || '').trim();

  if (standardMode === 'folder') {
    if (!folderPath) {
      throw new Error('Please provide or configure a Markdown (.md) folder path.');
    }
    const { standards } = await scanMarkdownFolder(folderPath);
    return standards;
  }

  if (standardMode === 'selected') {
    const ids = (standardIds || []).filter(Boolean);
    if (ids.length === 0) {
      throw new Error('Select at least one coding standard before starting this review.');
    }
    const resolved: CodingStandardRecord[] = [];
    for (const id of ids) {
      if (id.startsWith('folder-file:')) {
        const loaded = await loadSingleMarkdownFileFromPath(
          id.slice('folder-file:'.length),
          folderPath || undefined
        );
        resolved.push(loaded);
      } else {
        const found = getCodingStandardById(id);
        if (!found) {
          throw new Error(`The selected coding standard "${id}" no longer exists.`);
        }
        if (effectiveUserId && !canUserAccessStandard(effectiveUserId, found.id)) {
          throw new Error(
            `You no longer have access to the selected coding standard "${found.title}".`
          );
        }
        resolved.push(found);
      }
    }
    return resolved;
  }

  let folderStandards: CodingStandardRecord[] = [];
  if (folderPath) {
    try {
      const scanned = await scanMarkdownFolder(folderPath);
      folderStandards = scanned.standards;
    } catch {
      // ignore invalid saved folder fallback unless explicitly in 'folder' mode
    }
  }

  if (standardMode === 'auto') {
    const combined = [
      ...listCodingStandards(undefined, effectiveUserId || undefined),
      ...folderStandards,
    ];
    return detectStandardsMatchingDiff(combined, files);
  }

  // 'default' mode: default DB standards + configured default .md folder (if set)
  const dbDefaults = listDefaultCodingStandards(effectiveUserId || undefined);
  const seen = new Set(dbDefaults.map((s) => s.fileName.toLowerCase()));
  const merged = [...dbDefaults];
  for (const fsStd of folderStandards) {
    if (!seen.has(fsStd.fileName.toLowerCase())) {
      merged.push(fsStd);
      seen.add(fsStd.fileName.toLowerCase());
    }
  }
  return merged;
}

export async function runRepositoryReview(
  repositoryId: string,
  triggerType: TriggerType = 'manual',
  options?: {
    branchOverride?: string;
    skipIfAlreadyReviewedSha?: boolean;
    standardMode?: StandardSelectionMode;
    standardIds?: string[];
    mdFolderPath?: string;
    aiProvider?: AiProviderType;
    aiModel?: string;
    viewerUserId?: string;
    forceRecheck?: boolean;
  }
): Promise<CodeReviewDetailDto | null> {
  if (activeRepoJobs.has(repositoryId)) {
    throw new Error('A code review job is already running for this repository.');
  }

  const repo = getRepositoryById(repositoryId);
  if (!repo) {
    throw new Error('Repository not found.');
  }

  const aiKeyUserId = options?.viewerUserId || repo.ownerUserId || null;
  const resolvedAi = requireConfiguredUserAiAgent(aiKeyUserId, options?.aiProvider);

  activeRepoJobs.add(repositoryId);
  const startedAt = Date.now();
  let reviewId = '';

  try {
    const branch = options?.branchOverride || repo.selectedBranch || repo.defaultBranch || 'main';
    const settingsOwnerUserId = repo.ownerUserId || options?.viewerUserId || null;
    const standardsUserId = options?.viewerUserId || repo.ownerUserId || null;
    const settings = getRuntimeSettings(settingsOwnerUserId);

    updateRepository(repo.id, { lastReviewStatus: 'running' });

    let comparison;
    let nextSnapshotJson: string | undefined;
    let detectedHasGit: boolean | undefined;

    if (repo.provider === 'local') {
      const localRes = await fetchLocalLatestComparison(repo, branch);
      comparison = localRes.comparison;
      nextSnapshotJson = localRes.nextSnapshotJson;
      detectedHasGit = localRes.detectedHasGit;
    } else {
      comparison = await fetchLatestCommitComparison(repo, branch);
    }

    let localLintFindings: AnalyzedFinding[] = [];
    let localLintContext = 'Local repository checkers did not run.';
    const contextRepo = await refreshRepositoryContext(repo, branch, async (workspace) => {
      const localLint = await runLocalLinters({
        workspaceRoot: workspace.root,
        changedFiles: comparison.files,
        sourceFiles: workspace.files,
      });
      localLintFindings = localLint.findings;
      localLintContext = localLint.report;
    }).catch((err) => {
      localLintContext = `Local repository checkers could not run: ${err instanceof Error ? err.message : String(err)}`;
      logger.warn('Could not refresh repository agent context', { repositoryId: repo.id, error: String(err) });
      return repo;
    });

    if (
      options?.skipIfAlreadyReviewedSha &&
      repo.lastCheckedCommitSha === comparison.commitSha
    ) {
      updateRepository(repo.id, { lastReviewStatus: 'completed' });
      return null;
    }

    const scopeKey = buildScopeKey('commit', comparison.branch);
    const duplicateReview = checkDuplicateCommitAttempt({
      repositoryId: repo.id,
      reviewType: 'commit',
      branch: comparison.branch,
      commitSha: comparison.commitSha,
    });
    if (duplicateReview && !options?.forceRecheck) {
      updateRepository(repo.id, {
        lastCheckedCommitSha: comparison.commitSha,
        lastReviewStatus: 'completed',
      });
      logger.info('Deduplicated repository review: issues already raised for this commit', {
        repositoryId: repo.id,
        reviewId: duplicateReview.id,
        commitSha: comparison.commitSha.slice(0, 7),
        openTopics: duplicateReview.issueLifecycle?.activeOpenCount ?? 0,
      });
      return duplicateReview;
    }

    const latestBranchReview = findLatestReviewForScope(
      repo.id,
      'commit',
      comparison.branch
    );

    const personalMemory = standardsUserId
      ? ensureUserReviewMemoryStandard(standardsUserId)
      : null;

    const standardMode = options?.standardMode || 'default';
    const standards = await resolveStandardsForReview(
      comparison.files,
      standardMode,
      options?.standardIds,
      options?.mdFolderPath,
      standardsUserId
    );
    const personalReviewMemory = personalMemory &&
      !standards.some((standard) => standard.id === personalMemory.id)
      ? personalMemory.content
      : '';
    const analysis = await analyzeCommitComparison(comparison, {
      standards,
      standardMode,
      aiProvider: resolvedAi.provider,
      aiModel: options?.aiModel,
      repositoryContext: contextRepo.repositoryContextMarkdown,
      localLintContext,
      localLintFindings,
      personalReviewMemory,
      settingsUserId: aiKeyUserId,
      policyUserId: settingsOwnerUserId,
      requireUserAiKey: true,
    });

    const finalized = summarizeAnalysisWithLifecycle({
      repositoryId: repo.id,
      reviewType: 'commit',
      scopeKey,
      commitSha: comparison.commitSha,
      comparison,
      analysis,
      settingsUserId: settingsOwnerUserId,
    });

    // If earlier raised issues remain unfixed with no new issues and no resolved fixes,
    // preserve the existing review log and notify caller instead of creating/wiping logs or spamming Slack.
    if (
      finalized.lifecycle.status === 'already_raised' &&
      finalized.lifecycle.alreadyRaisedTopics.length > 0 &&
      latestBranchReview &&
      latestBranchReview.status === 'completed'
    ) {
      finalized.lifecycle = {
        ...finalized.lifecycle,
        deduplicated: true,
        message: `Code review already raised ${finalized.lifecycle.alreadyRaisedTopics.length} open issue(s) (commit ${comparison.commitSha.slice(0, 7)}) that are not fixed yet. Please fix those logged issues first — no new log was created.`,
      };
      logger.info('Refreshing existing review log because raised issues remain unfixed', {
        repositoryId: repo.id,
        reviewId: latestBranchReview.id,
        commitSha: comparison.commitSha.slice(0, 7),
        openTopics: finalized.lifecycle.activeOpenCount,
      });
    }

    if (latestBranchReview) {
      updateCodeReviewSnapshot(latestBranchReview.id, {
        branch: comparison.branch,
        commitSha: comparison.commitSha,
        parentCommitSha: comparison.parentCommitSha,
        commitMessage: comparison.commitMessage,
        commitAuthor: comparison.commitAuthor,
        commitAuthorEmail: comparison.commitAuthorEmail,
        committedAt: comparison.committedAt,
        compareUrl: comparison.compareUrl,
        triggerType,
      });
      reviewId = latestBranchReview.id;
    } else {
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
        analyzerEngine: analysis.engineUsed,
      });
      reviewId = reviewRecord.id;
    }

    await persistReviewFindingsAndSuggestions(
      reviewId,
      repo.id,
      finalized.findingsToStore,
      analysis.findings,
      comparison.files,
      repo.provider === 'local' ? repo.url : undefined,
      finalized.lifecycle.alreadyRaisedTopics,
      resolvedAi.apiKey
        ? {
            provider: resolvedAi.provider,
            apiKey: resolvedAi.apiKey,
            model:
              options?.aiModel?.trim() ||
              resolvedAi.model ||
              resolveModelCandidates(resolvedAi.provider)[0],
            baseUrl: resolvedAi.baseUrl,
          }
        : undefined
    );

    const durationMs = Date.now() - startedAt;
    completeCodeReview(reviewId, {
      status: 'completed',
      analyzerEngine: analysis.engineUsed,
      riskScore: finalized.riskScore,
      productionVerdict: finalized.productionVerdict,
      summary: finalized.summary,
      filesChangedCount: comparison.files.length,
      additions: comparison.totalAdditions,
      deletions: comparison.totalDeletions,
      criticalCount: finalized.criticalCount,
      highCount: finalized.highCount,
      mediumCount: finalized.mediumCount,
      lowCount: finalized.lowCount,
      diffFiles: comparison.files,
      majorChanges: analysis.majorChanges,
      riskBreakdown: finalized.riskBreakdown,
      appliedStandards: analysis.appliedStandards,
      issueLifecycle: finalized.lifecycle,
      durationMs,
    });

    updateUserReviewMemoryOnReview({
      userId: standardsUserId,
      repositoryName: repo.name,
      branch: comparison.branch,
      commitSha: comparison.commitSha,
      newTopics: finalized.lifecycle.newTopics,
      resolvedTopics: finalized.lifecycle.resolvedTopics,
      alreadyRaisedTopics: finalized.lifecycle.alreadyRaisedTopics,
      reviewedFiles: comparison.files.map((file) => file.filename),
    });

    updateRepository(repo.id, {
      lastCheckedCommitSha: comparison.commitSha,
      lastReviewStatus: 'completed',
      lastReviewAt: new Date().toISOString(),
      ...(detectedHasGit !== undefined ? { localHasGit: detectedHasGit } : {}),
      ...(nextSnapshotJson !== undefined ? { localSnapshotJson: nextSnapshotJson } : {}),
    });

    // Automatically deliver report to configured Slack channel if enabled
    // Do not spam Slack when previously raised issues remain unfixed without changes
    if (repo.slackEnabled && finalized.lifecycle.status !== 'already_raised') {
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
      updateRepository(repo.id, {
        lastReviewStatus: 'failed',
        lastReviewAt: new Date().toISOString(),
      });
    } else {
      // Do not pollute code_reviews with empty "NEEDS_REVIEW / failed" logs when
      // pre-analysis fetch fails (e.g. API rate limit, auth error, offline poll).
      const restoredStatus =
        repo.lastReviewStatus === 'running'
          ? repo.lastCheckedCommitSha
            ? 'completed'
            : 'never'
          : repo.lastReviewStatus;
      updateRepository(repo.id, {
        lastReviewStatus: restoredStatus,
      });
    }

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
    mdFolderPath?: string;
    aiProvider?: AiProviderType;
    aiModel?: string;
    viewerUserId?: string;
    forceRecheck?: boolean;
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

  const aiKeyUserId = options?.viewerUserId || repo.ownerUserId || null;
  const resolvedAi = requireConfiguredUserAiAgent(aiKeyUserId, options?.aiProvider);

  activeBranchCompareJobs.add(jobKey);
  const startedAt = Date.now();
  let reviewId = '';

  try {
    const settingsOwnerUserId = repo.ownerUserId || options?.viewerUserId || null;
    const standardsUserId = options?.viewerUserId || repo.ownerUserId || null;
    const settings = getRuntimeSettings(settingsOwnerUserId);
    const comparison = await fetchBranchComparison(repo, base, target);
    let localLintFindings: AnalyzedFinding[] = [];
    let localLintContext = 'Local repository checkers did not run.';
    const contextRepo = await refreshRepositoryContext(repo, target, async (workspace) => {
      const localLint = await runLocalLinters({
        workspaceRoot: workspace.root,
        changedFiles: comparison.files,
        sourceFiles: workspace.files,
      });
      localLintFindings = localLint.findings;
      localLintContext = localLint.report;
    }).catch((err) => {
      localLintContext = `Local repository checkers could not run: ${err instanceof Error ? err.message : String(err)}`;
      logger.warn('Could not refresh branch repository agent context', { repositoryId: repo.id, error: String(err) });
      return repo;
    });

    const scopeKey = buildScopeKey('branch_diff', comparison.branch, base, target);
    const duplicateReview = checkDuplicateCommitAttempt({
      repositoryId: repo.id,
      reviewType: 'branch_diff',
      branch: comparison.branch,
      baseBranch: base,
      targetBranch: target,
      commitSha: comparison.commitSha,
    });
    if (duplicateReview && !options?.forceRecheck) {
      logger.info('Deduplicated branch comparison: issues already raised for this commit', {
        repositoryId: repo.id,
        reviewId: duplicateReview.id,
        baseBranch: base,
        targetBranch: target,
        commitSha: comparison.commitSha.slice(0, 7),
        openTopics: duplicateReview.issueLifecycle?.activeOpenCount ?? 0,
      });
      return duplicateReview;
    }

    const latestBranchReview = findLatestReviewForScope(
      repo.id,
      'branch_diff',
      comparison.branch,
      base,
      target
    );

    const personalMemory = standardsUserId
      ? ensureUserReviewMemoryStandard(standardsUserId)
      : null;

    const standardModeBranch = options?.standardMode || 'default';
    const standardsBranch = await resolveStandardsForReview(
      comparison.files,
      standardModeBranch,
      options?.standardIds,
      options?.mdFolderPath,
      standardsUserId
    );
    const personalReviewMemory = personalMemory &&
      !standardsBranch.some((standard) => standard.id === personalMemory.id)
      ? personalMemory.content
      : '';
    const analysis = await analyzeCommitComparison(comparison, {
      standards: standardsBranch,
      standardMode: standardModeBranch,
      aiProvider: resolvedAi.provider,
      aiModel: options?.aiModel,
      repositoryContext: contextRepo.repositoryContextMarkdown,
      localLintContext,
      localLintFindings,
      personalReviewMemory,
      settingsUserId: aiKeyUserId,
      policyUserId: settingsOwnerUserId,
      requireUserAiKey: true,
    });

    const finalized = summarizeAnalysisWithLifecycle({
      repositoryId: repo.id,
      reviewType: 'branch_diff',
      scopeKey,
      commitSha: comparison.commitSha,
      comparison,
      analysis,
      settingsUserId: settingsOwnerUserId,
    });

    if (
      finalized.lifecycle.status === 'already_raised' &&
      finalized.lifecycle.alreadyRaisedTopics.length > 0 &&
      latestBranchReview &&
      latestBranchReview.status === 'completed'
    ) {
      finalized.lifecycle = {
        ...finalized.lifecycle,
        deduplicated: true,
        message: `Branch comparison already has ${finalized.lifecycle.alreadyRaisedTopics.length} unfixed open issue(s). Please fix those logged issues first — no new log was created.`,
      };
      logger.info('Refreshing existing branch comparison review with unfixed raised issues', {
        repositoryId: repo.id,
        reviewId: latestBranchReview.id,
        baseBranch: base,
        targetBranch: target,
        openTopics: finalized.lifecycle.activeOpenCount,
      });
    }

    if (latestBranchReview) {
      updateCodeReviewSnapshot(latestBranchReview.id, {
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
        triggerType: 'manual',
      });
      reviewId = latestBranchReview.id;
    } else {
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
        analyzerEngine: analysis.engineUsed,
      });
      reviewId = reviewRecord.id;
    }

    await persistReviewFindingsAndSuggestions(
      reviewId,
      repo.id,
      finalized.findingsToStore,
      analysis.findings,
      comparison.files,
      repo.provider === 'local' ? repo.url : undefined,
      finalized.lifecycle.alreadyRaisedTopics,
      resolvedAi.apiKey
        ? {
            provider: resolvedAi.provider,
            apiKey: resolvedAi.apiKey,
            model:
              options?.aiModel?.trim() ||
              resolvedAi.model ||
              resolveModelCandidates(resolvedAi.provider)[0],
            baseUrl: resolvedAi.baseUrl,
          }
        : undefined
    );

    const durationMs = Date.now() - startedAt;
    completeCodeReview(reviewId, {
      status: 'completed',
      analyzerEngine: analysis.engineUsed,
      riskScore: finalized.riskScore,
      productionVerdict: finalized.productionVerdict,
      summary: finalized.summary,
      filesChangedCount: comparison.files.length,
      additions: comparison.totalAdditions,
      deletions: comparison.totalDeletions,
      criticalCount: finalized.criticalCount,
      highCount: finalized.highCount,
      mediumCount: finalized.mediumCount,
      lowCount: finalized.lowCount,
      diffFiles: comparison.files,
      commits: comparison.commits || [],
      majorChanges: analysis.majorChanges,
      riskBreakdown: finalized.riskBreakdown,
      appliedStandards: analysis.appliedStandards,
      issueLifecycle: finalized.lifecycle,
      durationMs,
    });

    updateUserReviewMemoryOnReview({
      userId: standardsUserId,
      repositoryName: repo.name,
      branch: `${base} -> ${target}`,
      commitSha: comparison.commitSha,
      newTopics: finalized.lifecycle.newTopics,
      resolvedTopics: finalized.lifecycle.resolvedTopics,
      alreadyRaisedTopics: finalized.lifecycle.alreadyRaisedTopics,
      reviewedFiles: comparison.files.map((file) => file.filename),
    });

    const isHighRisk =
      finalized.productionVerdict !== 'SAFE_TO_DEPLOY' ||
      finalized.criticalCount > 0 ||
      finalized.highCount > 0 ||
      finalized.riskScore >= settings.riskScoringPolicy.reviewThreshold;

    const shouldSendSlack =
      repo.slackEnabled &&
      finalized.lifecycle.status !== 'already_raised' &&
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

function rewriteSummaryVerdict(
  summary: string,
  riskScore: number,
  productionVerdict: string
): string {
  const verdictLabel = productionVerdict.replace(/_/g, ' ');
  const pattern = /Risk Score:\s*\d+\/100\.\s*Verdict:\s*[^.]+\.?/i;
  const replacement = `Risk Score: ${riskScore}/100. Verdict: ${verdictLabel}.`;
  return pattern.test(summary) ? summary.replace(pattern, replacement) : summary;
}

export function recalculateAllReviewScores(viewerUserId?: string): {
  updatedCount: number;
  updatedProjectsCount: number;
  updatedMarkdownCount: number;
} {
  const visibleRepos = listRepositories(viewerUserId);
  const ownedRepos = visibleRepos.filter((repo) =>
    viewerUserId ? repo.ownerUserId === viewerUserId : true
  );
  let updatedCount = 0;
  let updatedMarkdownCount = 0;

  for (const repo of ownedRepos) {
    const ownerSettings = getRuntimeSettings(repo.ownerUserId || viewerUserId);
    const repoReviews = listCodeReviews({
      repositoryId: repo.id,
      status: 'completed',
      limit: 500,
    });

    let latestUpdatedReview: {
      productionVerdict: 'SAFE_TO_DEPLOY' | 'NEEDS_REVIEW' | 'BLOCK_PRODUCTION';
      riskScore: number;
      commitSha: string;
      criticalCount: number;
      highCount: number;
      mediumCount: number;
      lowCount: number;
    } | null = null;

    for (let idx = 0; idx < repoReviews.length; idx += 1) {
      const item = repoReviews[idx];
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

      const hasCounts =
        detail.criticalCount + detail.highCount + detail.mediumCount + detail.lowCount > 0;
      const isResolved = detail.issueLifecycle?.status === 'resolved' && !hasCounts;

      const { riskScore, productionVerdict, riskBreakdown } = isResolved
        ? calculateProductionRiskScore({
            criticalCount: 0,
            highCount: 0,
            mediumCount: 0,
            lowCount: 0,
            majorChanges: [],
            files: detail.diffFiles,
            totalAdditions: detail.additions,
            totalDeletions: detail.deletions,
            policy: ownerSettings.riskScoringPolicy,
          })
        : calculateProductionRiskScore({
            criticalCount: detail.criticalCount,
            highCount: detail.highCount,
            mediumCount: detail.mediumCount,
            lowCount: detail.lowCount,
            majorChanges,
            files: detail.diffFiles,
            totalAdditions: detail.additions,
            totalDeletions: detail.deletions,
            policy: ownerSettings.riskScoringPolicy,
          });

      const updatedSummary = rewriteSummaryVerdict(
        detail.summary,
        riskScore,
        productionVerdict
      );

      updateReviewScoreAndVerdict(detail.id, {
        riskScore,
        productionVerdict,
        riskBreakdown,
        majorChanges,
        summary: updatedSummary,
      });
      updatedCount += 1;

      if (idx === 0) {
        latestUpdatedReview = {
          productionVerdict,
          riskScore,
          commitSha: detail.commitSha,
          criticalCount: detail.criticalCount,
          highCount: detail.highCount,
          mediumCount: detail.mediumCount,
          lowCount: detail.lowCount,
        };
      }
    }

    syncProjectPolicyAndStatusMarkdown({
      repository: repo,
      policy: ownerSettings.riskScoringPolicy,
      latestReview: latestUpdatedReview,
    });
    updatedMarkdownCount += 1;
  }

  return {
    updatedCount,
    updatedProjectsCount: ownedRepos.length,
    updatedMarkdownCount,
  };
}

export async function reviewAllRepositoriesWithStandards(options: {
  standardMode: StandardSelectionMode;
  standardIds?: string[];
  mdFolderPath?: string;
  aiProvider?: AiProviderType;
  aiModel?: string;
  viewerUserId?: string;
}): Promise<{
  totalRepos: number;
  reviewedCount: number;
  failedCount: number;
  results: Array<{
    repositoryId: string;
    repositoryName: string;
    ok: boolean;
    reviewId?: string;
    riskScore?: number;
    productionVerdict?: string;
    deduplicated?: boolean;
    lifecycleStatus?: string;
    openIssuesCount?: number;
    error?: string;
  }>;
}> {
  requireConfiguredUserAiAgent(options.viewerUserId || null, options.aiProvider);
  const repos = listRepositories(options.viewerUserId);
  const results: Array<{
    repositoryId: string;
    repositoryName: string;
    ok: boolean;
    reviewId?: string;
    riskScore?: number;
    productionVerdict?: string;
    deduplicated?: boolean;
    lifecycleStatus?: string;
    openIssuesCount?: number;
    error?: string;
  }> = [];

  let reviewedCount = 0;
  let failedCount = 0;

  for (const repo of repos) {
    try {
      const review = await runRepositoryReview(repo.id, 'manual', {
        standardMode: options.standardMode,
        standardIds: options.standardIds,
        mdFolderPath: options.mdFolderPath,
        aiProvider: options.aiProvider,
        aiModel: options.aiModel,
        viewerUserId: options.viewerUserId,
      });
      reviewedCount += 1;
      results.push({
        repositoryId: repo.id,
        repositoryName: repo.name,
        ok: true,
        reviewId: review?.id,
        riskScore: review?.riskScore,
        productionVerdict: review?.productionVerdict,
        deduplicated: review?.issueLifecycle?.deduplicated,
        lifecycleStatus: review?.issueLifecycle?.status,
        openIssuesCount: review?.issueLifecycle?.activeOpenCount,
      });
    } catch (err) {
      failedCount += 1;
      results.push({
        repositoryId: repo.id,
        repositoryName: repo.name,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    totalRepos: repos.length,
    reviewedCount,
    failedCount,
    results,
  };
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
