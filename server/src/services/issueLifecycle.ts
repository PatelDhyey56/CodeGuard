import {
  findCompletedReviewForCommit,
  getCodeReviewDetail,
  getRepositoryById,
  getRuntimeSettings,
  listCodeReviews,
  listCodeSuggestionsByReview,
  listRepoIssueTopics,
  resolveRepoIssueTopicsByIds,
  updateReviewAfterFixes,
  upsertOpenRepoIssueTopic,
} from '../db/database.js';
import { calculateProductionRiskScore } from './codeAnalyzer.js';
import {
  AnalyzedFindingInput,
  CodeReviewDetailDto,
  CodeSuggestionRecord,
  DiffFile,
  IssueLifecycleSummary,
  RepoIssueTopicRecord,
  ReviewType,
} from '../types/index.js';

export function buildScopeKey(
  reviewType: ReviewType,
  branch: string,
  baseBranch?: string | null,
  targetBranch?: string | null
): string {
  if (reviewType === 'branch_diff' && baseBranch && targetBranch) {
    return `branch_diff:${baseBranch.trim()}->${targetBranch.trim()}`;
  }
  return `commit:${branch.trim()}`;
}

export function buildIssueTopicKey(
  ruleId: string,
  filePath: string,
  title: string
): string {
  const normRule = ruleId.trim().toLowerCase() || 'rule';
  const normFile = filePath.trim().replace(/\\/g, '/').toLowerCase() || 'general';
  const normTitle = title
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 120);
  return `${normRule}::${normFile}::${normTitle}`;
}

export function topicToAnalyzedFinding(
  topic: RepoIssueTopicRecord
): AnalyzedFindingInput {
  return {
    severity: topic.severity,
    category: topic.category,
    title: topic.title,
    description: `Previously raised open issue (${topic.ruleId}) on commit ${topic.firstCommitSha.slice(0, 7)}. Still unfixed (${topic.occurrencesCount} check(s)).`,
    productionImpact:
      'Unresolved issue from earlier code review remains active in repository code.',
    recommendation: topic.recommendation,
    filePath: topic.filePath,
    lineNumber: topic.lineNumber,
    codeSnippet: null,
    ruleId: topic.ruleId,
    source: 'static_engine',
  };
}

export function checkDuplicateCommitAttempt(params: {
  repositoryId: string;
  reviewType: ReviewType;
  branch: string;
  baseBranch?: string | null;
  targetBranch?: string | null;
  commitSha: string;
}): CodeReviewDetailDto | null {
  const scopeKey = buildScopeKey(
    params.reviewType,
    params.branch,
    params.baseBranch,
    params.targetBranch
  );

  const existing = findCompletedReviewForCommit(
    params.repositoryId,
    params.reviewType,
    params.branch,
    params.commitSha,
    params.baseBranch,
    params.targetBranch
  );

  if (!existing) {
    return null;
  }

  const existingScopeKey = buildScopeKey(
    existing.reviewType,
    existing.branch,
    existing.baseBranch,
    existing.targetBranch
  );

  let openTopics = listRepoIssueTopics(params.repositoryId, {
    scopeKey,
    status: 'open',
  });
  if (openTopics.length === 0 && existingScopeKey !== scopeKey) {
    openTopics = listRepoIssueTopics(params.repositoryId, {
      scopeKey: existingScopeKey,
      status: 'open',
    });
  }

  const detail = getCodeReviewDetail(existing.id);
  if (!detail) {
    return null;
  }

  const shortSha = params.commitSha.slice(0, 7);
  const message =
    openTopics.length > 0
      ? `Code review already raised ${openTopics.length} open issue(s) on ${shortSha} that are not fixed yet. Please fix those logged issues first — no new log was created.`
      : `This branch/code (${shortSha}) was already reviewed on this repository (${existing.branch}). Commit new changes before reviewing again — no duplicate review was created.`;

  const lifecycle: IssueLifecycleSummary = {
    status: 'already_raised',
    deduplicated: true,
    scopeKey: openTopics[0]?.scopeKey || existingScopeKey || scopeKey,
    message,
    newTopics: [],
    alreadyRaisedTopics: openTopics,
    resolvedTopics: [],
    activeOpenCount: openTopics.length,
  };

  return {
    ...detail,
    issueLifecycle: lifecycle,
  };
}

export function reconcileCommitIssueTopics(params: {
  repositoryId: string;
  reviewType: ReviewType;
  scopeKey: string;
  commitSha: string;
  touchedFiles: DiffFile[];
  analyzedFindings: AnalyzedFindingInput[];
}): {
  newFindings: AnalyzedFindingInput[];
  lifecycle: IssueLifecycleSummary;
} {
  const priorOpenTopics = listRepoIssueTopics(params.repositoryId, {
    scopeKey: params.scopeKey,
    status: 'open',
  });
  const priorByKey = new Map<string, RepoIssueTopicRecord>(
    priorOpenTopics.map((t) => [t.topicKey, t])
  );

  const currentTopicKeys = new Set<string>();
  const touchedFileByPath = new Map<string, DiffFile>(
    params.touchedFiles.map((f) => [f.filename.trim().replace(/\\/g, '/').toLowerCase(), f])
  );

  for (const f of params.analyzedFindings) {
    currentTopicKeys.add(buildIssueTopicKey(f.ruleId, f.filePath, f.title));
  }

  // Resolve previously raised topics that are now fixed
  const idsToResolve: string[] = [];
  for (const prev of priorOpenTopics) {
    if (currentTopicKeys.has(prev.topicKey)) continue;

    if (params.reviewType === 'branch_diff') {
      // Branch comparison inspects the entire diff between base and target branches
      idsToResolve.push(prev.id);
    } else {
      const prevFile = prev.filePath.trim().replace(/\\/g, '/').toLowerCase();
      const touchedFile = touchedFileByPath.get(prevFile);
      const isGeneralScope = prevFile === 'repository' || prevFile === 'general' || prevFile === '(general)';
      if (touchedFile) {
        const isLineTouched =
          touchedFile.status === 'removed' ||
          prev.lineNumber === null ||
          touchedFile.hunks.length === 0 ||
          touchedFile.hunks.some((h) =>
            h.lines.some(
              (l) =>
                (l.type === 'del' && l.oldLineNumber === prev.lineNumber) ||
                (l.type === 'add' && l.newLineNumber === prev.lineNumber)
            )
          );
        if (isLineTouched) {
          idsToResolve.push(prev.id);
        }
      } else if (isGeneralScope && params.analyzedFindings.length === 0) {
        idsToResolve.push(prev.id);
      }
    }
  }

  const resolvedTopics = resolveRepoIssueTopicsByIds(idsToResolve, params.commitSha);
  const resolvedIdSet = new Set(resolvedTopics.map((r) => r.id));

  const newFindings: AnalyzedFindingInput[] = [];
  const newTopics: RepoIssueTopicRecord[] = [];
  const alreadyRaisedMap = new Map<string, RepoIssueTopicRecord>();
  const seenKeysThisCommit = new Set<string>();

  for (const finding of params.analyzedFindings) {
    const topicKey = buildIssueTopicKey(finding.ruleId, finding.filePath, finding.title);
    if (seenKeysThisCommit.has(topicKey)) {
      continue;
    }
    seenKeysThisCommit.add(topicKey);

    const prior = priorByKey.get(topicKey);
    const { record } = upsertOpenRepoIssueTopic({
      repositoryId: params.repositoryId,
      scopeKey: params.scopeKey,
      topicKey,
      ruleId: finding.ruleId,
      title: finding.title,
      severity: finding.severity,
      category: finding.category,
      filePath: finding.filePath,
      lineNumber: finding.lineNumber,
      recommendation: finding.recommendation,
      commitSha: params.commitSha,
    });

    if (!prior) {
      newFindings.push(finding);
      newTopics.push(record);
    } else {
      alreadyRaisedMap.set(record.id, record);
    }
  }

  // Also retain any other still-open prior topics (e.g. from untouched files)
  for (const prev of priorOpenTopics) {
    if (!resolvedIdSet.has(prev.id) && !alreadyRaisedMap.has(prev.id)) {
      alreadyRaisedMap.set(prev.id, prev);
    }
  }

  const alreadyRaisedTopics = Array.from(alreadyRaisedMap.values());
  const activeOpenCount = newTopics.length + alreadyRaisedTopics.length;

  let status: IssueLifecycleSummary['status'] = 'clean';
  let message = 'Code check passed cleanly with zero open issues.';

  if (newTopics.length > 0) {
    status = 'new_issues';
    const parts: string[] = [
      `Showing ${newTopics.length} new issue topic(s) from commit ${params.commitSha.slice(0, 7)}.`,
    ];
    if (resolvedTopics.length > 0) {
      parts.push(`Fixed & removed ${resolvedTopics.length} earlier topic(s).`);
    }
    if (alreadyRaisedTopics.length > 0) {
      parts.push(
        `${alreadyRaisedTopics.length} earlier topic(s) remain open and were not duplicated.`
      );
    }
    message = parts.join(' ');
  } else if (resolvedTopics.length > 0) {
    status = 'resolved';
    message = `Code fix verified (${params.commitSha.slice(0, 7)})! Removed ${resolvedTopics.length} previously raised issue topic(s).`;
  } else if (alreadyRaisedTopics.length > 0) {
    status = 'already_raised';
    message = `No new issues in commit ${params.commitSha.slice(0, 7)}, but ${alreadyRaisedTopics.length} previously raised issue topic(s) remain unfixed.`;
  }

  return {
    newFindings,
    lifecycle: {
      status,
      deduplicated: false,
      scopeKey: params.scopeKey,
      message,
      newTopics,
      alreadyRaisedTopics,
      resolvedTopics,
      activeOpenCount,
    },
  };
}

export function solveIssuesFromApprovedSuggestions(params: {
  review: CodeReviewDetailDto;
  approvedSuggestions: CodeSuggestionRecord[];
  customFilePaths?: string[];
  resolvedRefSha: string;
  actionLabel: 'commit' | 'zip_download';
}): {
  solvedTopics: RepoIssueTopicRecord[];
  activeOpenCount: number;
  lifecycle: IssueLifecycleSummary;
} {
  const scopeKey =
    params.review.issueLifecycle?.scopeKey ||
    buildScopeKey(
      params.review.reviewType,
      params.review.branch,
      params.review.baseBranch,
      params.review.targetBranch
    );

  const normalizeTopicPath = (p: string) =>
    p.trim().replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

  const openTopicsAll = listRepoIssueTopics(params.review.repositoryId, {
    status: 'open',
  });
  const customFiles = new Set(
    (params.customFilePaths || []).map(normalizeTopicPath)
  );
  const approvedIdSet = new Set(params.approvedSuggestions.map((s) => s.id));
  const reviewSuggestions = listCodeSuggestionsByReview(params.review.id);

  const matchedTopicIds: string[] = [];
  for (const topic of openTopicsAll) {
    const topicFile = normalizeTopicPath(topic.filePath);
    const topicRule = topic.ruleId.trim().toLowerCase();
    const topicTitle = topic.title.trim().toLowerCase();

    if (customFiles.has(topicFile)) {
      matchedTopicIds.push(topic.id);
      continue;
    }

    const matchedBySuggestion = params.approvedSuggestions.some((s) => {
      const sugFile = normalizeTopicPath(s.filePath);
      const sugRule = s.ruleId.trim().toLowerCase();
      const sugTitle = s.title.trim().toLowerCase();
      const sameFileOrGeneric =
        sugFile === topicFile || topicFile === 'general' || topicFile === 'repository';
      return sameFileOrGeneric && (sugRule === topicRule || sugTitle === topicTitle);
    });

    if (matchedBySuggestion) {
      // Do not mark a multi-occurrence topic solved if other pending suggestions for the same file+rule remain unfixed
      const hasUnselectedPendingSameRule = reviewSuggestions.some((s) => {
        if (s.status !== 'pending' || approvedIdSet.has(s.id)) return false;
        const sugFile = normalizeTopicPath(s.filePath);
        const sugRule = s.ruleId.trim().toLowerCase();
        const sugTitle = s.title.trim().toLowerCase();
        const sameFileOrGeneric =
          sugFile === topicFile || topicFile === 'general' || topicFile === 'repository';
        return sameFileOrGeneric && (sugRule === topicRule || sugTitle === topicTitle);
      });
      if (!hasUnselectedPendingSameRule) {
        matchedTopicIds.push(topic.id);
      }
    }
  }

  const solvedTopics =
    matchedTopicIds.length > 0
      ? resolveRepoIssueTopicsByIds(matchedTopicIds, params.resolvedRefSha)
      : [];

  const remainingScopeOpen = listRepoIssueTopics(params.review.repositoryId, {
    scopeKey,
    status: 'open',
  });

  const prev = params.review.issueLifecycle;
  const solvedIdSet = new Set(solvedTopics.map((t) => t.id));
  const mergedResolved = mergeResolvedTopics(prev?.resolvedTopics, solvedTopics);
  const remainingNew = (prev?.newTopics || []).filter((t) => !solvedIdSet.has(t.id));
  const remainingAlready = (prev?.alreadyRaisedTopics || []).filter(
    (t) => !solvedIdSet.has(t.id)
  );

  const shortRef = params.resolvedRefSha.slice(0, 7);
  const actionText =
    params.actionLabel === 'commit'
      ? `commit ${shortRef}`
      : 'Final Approval (.zip download)';

  const lifecycle: IssueLifecycleSummary = {
    status:
      remainingScopeOpen.length === 0 && mergedResolved.length > 0
        ? 'resolved'
        : prev?.status || 'clean',
    deduplicated: false,
    scopeKey,
    message:
      solvedTopics.length > 0
        ? `Solved ${solvedTopics.length} code issue(s) via ${actionText}. Remaining open on scope: ${remainingScopeOpen.length}.`
        : prev?.message || 'Approved code updates applied.',
    newTopics: remainingNew,
    alreadyRaisedTopics: remainingAlready,
    resolvedTopics: mergedResolved,
    activeOpenCount: remainingScopeOpen.length,
  };

  syncReviewAfterTopicResolution({
    review: params.review,
    remainingScopeOpen,
    lifecycle,
    summaryMessage: lifecycle.message,
  });

  return {
    solvedTopics,
    activeOpenCount: remainingScopeOpen.length,
    lifecycle,
  };
}

function mergeResolvedTopics(
  previous: RepoIssueTopicRecord[] | undefined,
  newlyResolved: RepoIssueTopicRecord[]
): RepoIssueTopicRecord[] {
  const merged = [...(previous || [])];
  for (const item of newlyResolved) {
    if (!merged.some((r) => r.id === item.id)) {
      merged.push(item);
    }
  }
  return merged;
}

function syncReviewAfterTopicResolution(params: {
  review: Pick<
    CodeReviewDetailDto,
    'id' | 'repositoryId' | 'diffFiles' | 'additions' | 'deletions'
  >;
  remainingScopeOpen: RepoIssueTopicRecord[];
  lifecycle: IssueLifecycleSummary;
  summaryMessage: string;
}): void {
  const criticalCount = params.remainingScopeOpen.filter(
    (t) => t.severity === 'critical'
  ).length;
  const highCount = params.remainingScopeOpen.filter((t) => t.severity === 'high').length;
  const mediumCount = params.remainingScopeOpen.filter(
    (t) => t.severity === 'medium'
  ).length;
  const lowCount = params.remainingScopeOpen.filter((t) => t.severity === 'low').length;

  let riskScore = 0;
  let productionVerdict: 'SAFE_TO_DEPLOY' | 'NEEDS_REVIEW' | 'BLOCK_PRODUCTION' =
    'SAFE_TO_DEPLOY';

  if (params.remainingScopeOpen.length > 0) {
    const repo = getRepositoryById(params.review.repositoryId);
    const settings = getRuntimeSettings(repo?.ownerUserId);
    const scoreEval = calculateProductionRiskScore({
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
      majorChanges: [],
      files: params.review.diffFiles || [],
      totalAdditions: params.review.additions || 0,
      totalDeletions: params.review.deletions || 0,
      policy: settings.riskScoringPolicy,
    });
    riskScore = scoreEval.riskScore;
    productionVerdict = scoreEval.productionVerdict;
  }

  updateReviewAfterFixes(params.review.id, {
    riskScore,
    productionVerdict,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    summary: params.summaryMessage,
    issueLifecycle: params.lifecycle,
  });
}

export function resolveTopicManuallyAndSyncReview(params: {
  repositoryId: string;
  topicId: string;
}): {
  solvedTopic: RepoIssueTopicRecord | null;
  activeOpenCount: number;
  updatedReviewId: string | null;
} {
  const allTopics = listRepoIssueTopics(params.repositoryId);
  const target = allTopics.find((t) => t.id === params.topicId);
  if (!target) {
    return { solvedTopic: null, activeOpenCount: 0, updatedReviewId: null };
  }

  const solvedList =
    target.status === 'resolved'
      ? [target]
      : resolveRepoIssueTopicsByIds([target.id], target.lastCommitSha || 'manual-fix');
  const solvedTopic = solvedList[0] || target;

  const remainingScopeOpen = listRepoIssueTopics(params.repositoryId, {
    scopeKey: target.scopeKey,
    status: 'open',
  });

  // Find latest review matching this repository & scope to sync its log verdict/counts
  const repoReviews = listCodeReviews({ repositoryId: params.repositoryId, limit: 50 });
  const matchingReviewMeta =
    repoReviews.find((r) => {
      const rScope = buildScopeKey(r.reviewType, r.branch, r.baseBranch, r.targetBranch);
      return rScope === target.scopeKey;
    }) || repoReviews[0];

  let updatedReviewId: string | null = null;
  if (matchingReviewMeta) {
    const detail = getCodeReviewDetail(matchingReviewMeta.id);
    if (detail) {
      const prev = detail.issueLifecycle;
      const mergedResolved = mergeResolvedTopics(prev?.resolvedTopics, [solvedTopic]);
      const lifecycle: IssueLifecycleSummary = {
        status:
          remainingScopeOpen.length === 0
            ? 'resolved'
            : prev?.status || 'already_raised',
        deduplicated: false,
        scopeKey: target.scopeKey,
        message:
          remainingScopeOpen.length === 0
            ? `Solved "${solvedTopic.title}" on repository page. All open issues in this scope are now fixed.`
            : `Solved "${solvedTopic.title}" on repository page. Remaining open on scope: ${remainingScopeOpen.length}.`,
        newTopics: (prev?.newTopics || []).filter((t) => t.id !== solvedTopic.id),
        alreadyRaisedTopics: (prev?.alreadyRaisedTopics || []).filter(
          (t) => t.id !== solvedTopic.id
        ),
        resolvedTopics: mergedResolved,
        activeOpenCount: remainingScopeOpen.length,
      };
      syncReviewAfterTopicResolution({
        review: detail,
        remainingScopeOpen,
        lifecycle,
        summaryMessage: lifecycle.message,
      });
      updatedReviewId = detail.id;
    }
  }

  const activeOpenTotal = listRepoIssueTopics(params.repositoryId, { status: 'open' }).length;
  return {
    solvedTopic,
    activeOpenCount: activeOpenTotal,
    updatedReviewId,
  };
}
