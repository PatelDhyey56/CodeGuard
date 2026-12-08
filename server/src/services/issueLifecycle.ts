import {
  findLatestCompletedReviewForScope,
  getCodeReviewDetail,
  listRepoIssueTopics,
  resolveRepoIssueTopicsByIds,
  upsertOpenRepoIssueTopic,
} from '../db/database.js';
import {
  AnalyzedFindingInput,
  CodeReviewDetailDto,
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

  const latest = findLatestCompletedReviewForScope(
    params.repositoryId,
    params.reviewType,
    params.branch,
    params.baseBranch,
    params.targetBranch
  );

  if (!latest || latest.commitSha !== params.commitSha) {
    return null;
  }

  const openTopics = listRepoIssueTopics(params.repositoryId, {
    scopeKey,
    status: 'open',
  });

  if (openTopics.length === 0) {
    return null;
  }

  const detail = getCodeReviewDetail(latest.id);
  if (!detail) {
    return null;
  }

  const lifecycle: IssueLifecycleSummary = {
    status: 'already_raised',
    deduplicated: true,
    scopeKey,
    message: `Issues were already raised on the previous check (${params.commitSha.slice(0, 7)}) and the code has not been fixed yet. Commit a fix to re-check — no duplicate issues were created.`,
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
  const normalizedTouchedFiles = new Set(
    params.touchedFiles.map((f) => f.filename.trim().replace(/\\/g, '/').toLowerCase())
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
      const isFileTouched = normalizedTouchedFiles.has(prevFile);
      const isGeneralScope = prevFile === 'repository' || prevFile === 'general' || prevFile === '(general)';
      if (isFileTouched || (isGeneralScope && params.analyzedFindings.length === 0)) {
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
