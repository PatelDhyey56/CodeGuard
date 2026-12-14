import { Router, Request, Response } from 'express';
import {
  canUserAccessRepository,
  getCodeReviewDetail,
  getCodeSuggestionById,
  getDecryptedUserGitCredentialToken,
  getRepositoryById,
  insertCodeSuggestions,
  listCodeReviews,
  listCodeSuggestionsByReview,
  markCodeSuggestionsCommitted,
  updateCodeSuggestion,
  upsertAutoSavedGitCredential,
} from '../db/database.js';
import { verifyGitAccountToken } from '../services/gitProvider.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import {
  buildUpdatedCodeBundle,
  commitApprovedSuggestions,
  generateCodeSuggestionsForFindings,
  loadFilePreviewWithSuggestions,
} from '../services/codeSuggestionEngine.js';
import { solveIssuesFromApprovedSuggestions } from '../services/issueLifecycle.js';
import {
  updateUserReviewMemoryOnApprovedFix,
  updateUserReviewMemoryOnDecisions,
} from '../services/reviewMemoryService.js';
import {
  recalculateAllReviewScores,
  runBranchComparisonReview,
  runRepositoryReview,
} from '../services/reviewOrchestrator.js';
import { sendReviewToSlack } from '../services/slackService.js';
import {
  AiProviderType,
  CodeReviewDetailDto,
  RepositoryRecord,
  ReviewType,
  StandardSelectionMode,
  SuggestionStatus,
} from '../types/index.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  try {
    const viewerUserId = (req as AuthenticatedRequest).authUser?.id;
    const reviewTypeParam = req.query.reviewType ? String(req.query.reviewType) : undefined;
    const reviewType: ReviewType | 'all' | undefined =
      reviewTypeParam === 'commit' || reviewTypeParam === 'branch_diff' || reviewTypeParam === 'all'
        ? reviewTypeParam
        : undefined;

    const reviews = listCodeReviews({
      repositoryId: req.query.repositoryId ? String(req.query.repositoryId) : undefined,
      reviewType,
      status: req.query.status ? String(req.query.status) : undefined,
      severity: req.query.severity ? String(req.query.severity) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 100,
      viewerUserId,
    });
    res.json({ reviews });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list code reviews.',
    });
  }
});

router.post('/recalculate-scores', (req: Request, res: Response) => {
  try {
    const viewerUserId = (req as AuthenticatedRequest).authUser?.id;
    const result = recalculateAllReviewScores(viewerUserId);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to recalculate risk scores.',
    });
  }
});

router.get('/:id', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const detail = getCodeReviewDetail(String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Code review not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, detail.repositoryId)) {
      res.status(403).json({ error: 'Access denied for this code review.' });
      return;
    }
    const suggestions = ensureSuggestionsForReview(detail);
    res.json({ review: { ...detail, suggestions } });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load review detail.',
    });
  }
});

router.post('/:id/send-slack', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const detail = getCodeReviewDetail(String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Code review not found.' });
      return;
    }
    const repo = getRepositoryById(detail.repositoryId);
    if (!userId || !repo || repo.ownerUserId !== userId) {
      res.status(403).json({ error: 'Only the repository creator can send Slack notifications.' });
      return;
    }
    const log = await sendReviewToSlack(String(req.params.id), { force: true });
    res.json({ slackLog: log });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to send Slack report.',
    });
  }
});

router.post('/:id/rerun', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const existing = getCodeReviewDetail(String(req.params.id));
    if (!existing) {
      res.status(404).json({ error: 'Code review not found.' });
      return;
    }
    if (userId && !canUserAccessRepository(userId, existing.repositoryId)) {
      res.status(403).json({ error: 'Access denied for this code review.' });
      return;
    }

    const body = (req.body || {}) as {
      standardMode?: StandardSelectionMode;
      standardId?: string;
      standardIds?: string[];
      mdFolderPath?: string;
      aiProvider?: AiProviderType;
      aiModel?: string;
    };
    const resolvedIds = Array.isArray(body.standardIds)
      ? body.standardIds
      : body.standardId
        ? [body.standardId]
        : undefined;

    const review =
      existing.reviewType === 'branch_diff' && existing.baseBranch && existing.targetBranch
        ? await runBranchComparisonReview(
            existing.repositoryId,
            existing.baseBranch,
            existing.targetBranch,
            {
              standardMode: body.standardMode,
              standardIds: resolvedIds,
              mdFolderPath: body.mdFolderPath,
              aiProvider: body.aiProvider,
              aiModel: body.aiModel,
              viewerUserId: userId,
              forceRecheck: true,
            }
          )
        : await runRepositoryReview(existing.repositoryId, 'manual', {
            branchOverride: existing.branch,
            standardMode: body.standardMode,
            standardIds: resolvedIds,
            mdFolderPath: body.mdFolderPath,
            aiProvider: body.aiProvider,
            aiModel: body.aiModel,
            viewerUserId: userId,
            forceRecheck: true,
          });
    res.json({ review });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to re-run analysis.',
    });
  }
});

function ensureSuggestionsForReview(detail: CodeReviewDetailDto) {
  const existing =
    detail.suggestions && detail.suggestions.length > 0
      ? detail.suggestions
      : listCodeSuggestionsByReview(detail.id);
  if (existing.length > 0 || detail.status !== 'completed' || detail.findings.length === 0) {
    return existing;
  }
  const generated = generateCodeSuggestionsForFindings({
    findings: detail.findings,
    diffFiles: detail.diffFiles,
  });
  if (generated.length === 0) return existing;
  return insertCodeSuggestions(detail.id, detail.repositoryId, generated);
}

function loadAuthorizedReviewAndRepo(
  reviewId: string,
  userId?: string
):
  | { ok: true; review: CodeReviewDetailDto; repo: RepositoryRecord }
  | { ok: false; status: number; error: string } {
  const review = getCodeReviewDetail(reviewId);
  if (!review) {
    return { ok: false, status: 404, error: 'Code review not found.' };
  }
  if (!userId || !canUserAccessRepository(userId, review.repositoryId)) {
    return { ok: false, status: 403, error: 'You do not have access to this repository review.' };
  }
  const repo = getRepositoryById(review.repositoryId);
  if (!repo) {
    return { ok: false, status: 404, error: 'Repository not found.' };
  }
  return { ok: true, review, repo };
}

router.get('/:id/suggestions', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const auth = loadAuthorizedReviewAndRepo(String(req.params.id), userId);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const suggestions = ensureSuggestionsForReview(auth.review);
    res.json({
      suggestions,
      repositoryProvider: auth.repo.provider,
      defaultBranch: auth.review.targetBranch || auth.review.branch || auth.repo.defaultBranch,
      isOwner: Boolean(auth.repo.ownerUserId && auth.repo.ownerUserId === userId),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load code suggestions.',
    });
  }
});

router.get('/:id/suggestions/file-content', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const auth = loadAuthorizedReviewAndRepo(String(req.params.id), userId);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const filePath = String(req.query.filePath || '').trim();
    if (!filePath) {
      res.status(400).json({ error: 'filePath query parameter is required.' });
      return;
    }

    const branch = req.query.branch ? String(req.query.branch) : undefined;
    const suggestions = ensureSuggestionsForReview(auth.review);
    const preview = await loadFilePreviewWithSuggestions({
      repo: auth.repo,
      review: auth.review,
      filePath,
      suggestions,
      branch,
    });
    res.json(preview);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to load file context.',
    });
  }
});

router.patch('/:id/suggestions/:suggestionId', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const auth = loadAuthorizedReviewAndRepo(String(req.params.id), userId);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const existing = getCodeSuggestionById(String(req.params.suggestionId));
    if (!existing || existing.reviewId !== auth.review.id) {
      res.status(404).json({ error: 'Code suggestion not found for this review.' });
      return;
    }

    const body = (req.body || {}) as {
      status?: SuggestionStatus;
      suggestedCode?: string;
    };

    if (
      body.status !== undefined &&
      body.status !== 'pending' &&
      body.status !== 'approved' &&
      body.status !== 'rejected'
    ) {
      res.status(400).json({ error: 'Status must be pending, approved, or rejected.' });
      return;
    }

    if (existing.status === 'committed' && body.status && body.status !== 'pending') {
      res.status(400).json({ error: 'Committed suggestions cannot be changed directly.' });
      return;
    }

    const updated = updateCodeSuggestion(existing.id, {
      status: body.status,
      suggestedCode: typeof body.suggestedCode === 'string' ? body.suggestedCode : undefined,
      reviewedByUserId: userId || null,
    });

    let memoryUpdated = false;
    if (
      updated &&
      body.status &&
      (body.status === 'approved' || body.status === 'rejected' || body.status === 'pending')
    ) {
      const mem = updateUserReviewMemoryOnDecisions({
        userId: userId || auth.repo.ownerUserId,
        repositoryName: auth.repo.name,
        branch: auth.review.targetBranch || auth.review.branch,
        commitSha: auth.review.commitSha,
        items: [
          {
            decision: body.status,
            ruleId: updated.ruleId,
            title: updated.title,
            severity: updated.severity,
            filePath: updated.filePath,
            lineNumber: updated.lineNumber,
            explanation: updated.explanation,
            originalCode: updated.originalCode,
            suggestedCode: updated.suggestedCode,
          },
        ],
      });
      memoryUpdated = Boolean(mem);
    }

    res.json({ suggestion: updated, memoryUpdated });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update code suggestion.',
    });
  }
});

router.post('/:id/suggestions/bulk-status', (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const auth = loadAuthorizedReviewAndRepo(String(req.params.id), userId);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const body = (req.body || {}) as {
      status?: SuggestionStatus;
      suggestionIds?: string[];
    };

    if (
      body.status !== 'pending' &&
      body.status !== 'approved' &&
      body.status !== 'rejected'
    ) {
      res.status(400).json({ error: 'Status must be pending, approved, or rejected.' });
      return;
    }

    const filterIds = Array.isArray(body.suggestionIds)
      ? new Set(body.suggestionIds)
      : null;

    const current = listCodeSuggestionsByReview(auth.review.id);
    const touchedItems: Array<{
      decision: 'approved' | 'rejected' | 'pending';
      ruleId: string;
      title: string;
      severity: string;
      filePath: string;
      lineNumber: number | null;
      explanation: string;
      originalCode: string;
      suggestedCode: string;
    }> = [];

    for (const s of current) {
      if (s.status === 'committed') continue;
      if (filterIds && !filterIds.has(s.id)) continue;
      const rec = updateCodeSuggestion(s.id, {
        status: body.status,
        reviewedByUserId: userId || null,
      });
      if (rec) {
        touchedItems.push({
          decision: body.status,
          ruleId: rec.ruleId,
          title: rec.title,
          severity: rec.severity,
          filePath: rec.filePath,
          lineNumber: rec.lineNumber,
          explanation: rec.explanation,
          originalCode: rec.originalCode,
          suggestedCode: rec.suggestedCode,
        });
      }
    }

    let memoryUpdated = false;
    if (touchedItems.length > 0) {
      const mem = updateUserReviewMemoryOnDecisions({
        userId: userId || auth.repo.ownerUserId,
        repositoryName: auth.repo.name,
        branch: auth.review.targetBranch || auth.review.branch,
        commitSha: auth.review.commitSha,
        items: touchedItems,
      });
      memoryUpdated = Boolean(mem);
    }

    res.json({
      suggestions: listCodeSuggestionsByReview(auth.review.id),
      memoryUpdated,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to bulk update code suggestions.',
    });
  }
});

router.post('/:id/suggestions/commit', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const auth = loadAuthorizedReviewAndRepo(String(req.params.id), userId);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    if (auth.repo.ownerUserId && auth.repo.ownerUserId !== userId) {
      res.status(403).json({
        error:
          'Only the repository creator/owner can create a commit in this repository. Use Download Updated Code (.zip) instead.',
      });
      return;
    }

    const body = (req.body || {}) as {
      suggestionIds?: string[];
      customFileContents?: Record<string, string>;
      branch?: string;
      commitMessage?: string;
      overrideToken?: string;
      credentialId?: string;
      saveCredential?: boolean;
      credentialLabel?: string;
    };

    let resolvedOverrideToken = body.overrideToken?.trim() || undefined;
    if (!resolvedOverrideToken && body.credentialId && userId) {
      const saved = getDecryptedUserGitCredentialToken(body.credentialId, userId);
      if (saved?.token) {
        resolvedOverrideToken = saved.token;
      }
    }

    const customFileContents =
      body.customFileContents && typeof body.customFileContents === 'object'
        ? body.customFileContents
        : {};
    const customPaths = new Set(Object.keys(customFileContents));

    const allSuggestions = listCodeSuggestionsByReview(auth.review.id);
    const idSet = Array.isArray(body.suggestionIds) && body.suggestionIds.length > 0
      ? new Set(body.suggestionIds)
      : null;

    const approvedToCommit = allSuggestions.filter((s) =>
      idSet
        ? idSet.has(s.id) && s.status !== 'rejected'
        : s.status === 'approved' || (customPaths.has(s.filePath) && s.status !== 'rejected')
    );

    if (approvedToCommit.length === 0 && customPaths.size === 0) {
      res.status(400).json({
        error: 'Approve at least one suggested fix or edit a file before creating a commit.',
      });
      return;
    }

    const commitResult = await commitApprovedSuggestions({
      repo: auth.repo,
      review: auth.review,
      suggestions: approvedToCommit,
      customFileContents,
      branch: body.branch,
      commitMessage: body.commitMessage,
      overrideToken: resolvedOverrideToken,
    });

    if (
      userId &&
      body.overrideToken?.trim() &&
      body.saveCredential &&
      (auth.repo.provider === 'github' || auth.repo.provider === 'gitlab')
    ) {
      try {
        let verifiedUser: string | null = null;
        let scopeSummary = 'Write PAT (Commit Fixes)';
        let hostUrl: string | undefined;
        try {
          const check = await verifyGitAccountToken({
            provider: auth.repo.provider,
            token: body.overrideToken.trim(),
          });
          verifiedUser = check.gitUsername || null;
          scopeSummary = check.scopeSummary;
          hostUrl = check.hostUrl;
        } catch {
          // Still save token even if /user lookup fails
        }
        upsertAutoSavedGitCredential({
          userId,
          provider: auth.repo.provider,
          label: body.credentialLabel?.trim() || `${auth.repo.name} Write Key`,
          gitUsername: verifiedUser || auth.repo.gitUsername || null,
          hostUrl,
          authType: 'pat',
          plainToken: body.overrideToken.trim(),
          scopeSummary,
          lastVerifiedAt: new Date().toISOString(),
        });
      } catch {
        // Non-fatal
      }
    }

    if (approvedToCommit.length > 0) {
      markCodeSuggestionsCommitted(
        approvedToCommit.map((s) => s.id),
        commitResult.commitSha,
        userId || null
      );

      updateUserReviewMemoryOnApprovedFix({
        userId: userId || auth.repo.ownerUserId,
        repositoryName: auth.repo.name,
        branch: commitResult.branch,
        commitSha: commitResult.commitSha,
        fixedItems: approvedToCommit.map((s) => ({
          ruleId: s.ruleId,
          title: s.title,
          severity: s.severity,
          filePath: s.filePath,
          lineNumber: s.lineNumber,
          explanation: s.explanation,
        })),
      });
    } else if (customPaths.size > 0) {
      updateUserReviewMemoryOnApprovedFix({
        userId: userId || auth.repo.ownerUserId,
        repositoryName: auth.repo.name,
        branch: commitResult.branch,
        commitSha: commitResult.commitSha,
        fixedItems: Array.from(customPaths).map((fp) => ({
          ruleId: 'VSCODE-DIRECT-EDIT',
          title: `Direct code update in ${fp}`,
          severity: 'medium',
          filePath: fp,
          lineNumber: null,
          explanation: body.commitMessage || 'Updated directly in Web VS Code editor.',
        })),
      });
    }

    const solvedResult = solveIssuesFromApprovedSuggestions({
      review: auth.review,
      approvedSuggestions: approvedToCommit,
      customFilePaths: Array.from(customPaths),
      resolvedRefSha: commitResult.commitSha,
      actionLabel: 'commit',
    });

    res.json({
      ...commitResult,
      suggestions: listCodeSuggestionsByReview(auth.review.id),
      solvedTopicsCount: solvedResult.solvedTopics.length,
      solvedTopics: solvedResult.solvedTopics,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to create commit from approved fixes.',
    });
  }
});

router.post('/:id/suggestions/download', async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).authUser?.id;
    const auth = loadAuthorizedReviewAndRepo(String(req.params.id), userId);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const body = (req.body || {}) as {
      suggestionIds?: string[];
      customFileContents?: Record<string, string>;
      branch?: string;
      recordFixActivity?: boolean;
      finalApproval?: boolean;
    };

    const customFileContents =
      body.customFileContents && typeof body.customFileContents === 'object'
        ? body.customFileContents
        : {};
    const customPaths = new Set(Object.keys(customFileContents));

    const allSuggestions = listCodeSuggestionsByReview(auth.review.id);
    const idSet = Array.isArray(body.suggestionIds) && body.suggestionIds.length > 0
      ? new Set(body.suggestionIds)
      : null;

    const selected = allSuggestions.filter((s) =>
      idSet
        ? idSet.has(s.id) && s.status !== 'rejected'
        : s.status === 'approved' ||
          s.status === 'committed' ||
          (customPaths.has(s.filePath) && s.status !== 'rejected')
    );

    if (selected.length === 0 && customPaths.size === 0) {
      res.status(400).json({
        error: 'Approve at least one suggested fix or edit a file before downloading updated code.',
      });
      return;
    }

    const bundle = await buildUpdatedCodeBundle({
      repo: auth.repo,
      review: auth.review,
      suggestions: selected,
      customFileContents,
      branch: body.branch,
    });

    let solvedTopicsCount = 0;
    let solvedTopics: ReturnType<typeof solveIssuesFromApprovedSuggestions>['solvedTopics'] = [];

    if (body.finalApproval) {
      for (const s of selected) {
        if (s.status === 'pending') {
          updateCodeSuggestion(s.id, {
            status: 'approved',
            reviewedByUserId: userId || null,
          });
        }
      }
      const solvedResult = solveIssuesFromApprovedSuggestions({
        review: auth.review,
        approvedSuggestions: selected,
        customFilePaths: Array.from(customPaths),
        resolvedRefSha: auth.review.commitSha,
        actionLabel: 'zip_download',
      });
      solvedTopicsCount = solvedResult.solvedTopics.length;
      solvedTopics = solvedResult.solvedTopics;
    }

    if (body.recordFixActivity || body.finalApproval) {
      const memoryItems =
        selected.length > 0
          ? selected.map((s) => ({
              ruleId: s.ruleId,
              title: s.title,
              severity: s.severity,
              filePath: s.filePath,
              lineNumber: s.lineNumber,
              explanation: s.explanation,
            }))
          : Array.from(customPaths).map((fp) => ({
              ruleId: 'VSCODE-DIRECT-EDIT',
              title: `Final Approved Zip Update in ${fp}`,
              severity: 'medium',
              filePath: fp,
              lineNumber: null,
              explanation: 'Final approved & downloaded via Web VS Code.',
            }));

      updateUserReviewMemoryOnApprovedFix({
        userId: userId || auth.repo.ownerUserId,
        repositoryName: auth.repo.name,
        branch: body.branch || auth.review.targetBranch || auth.review.branch,
        commitSha: auth.review.commitSha,
        fixedItems: memoryItems,
      });
    }

    res.json({
      ...bundle,
      suggestions: listCodeSuggestionsByReview(auth.review.id),
      solvedTopicsCount,
      solvedTopics,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to build updated code download.',
    });
  }
});

export default router;
