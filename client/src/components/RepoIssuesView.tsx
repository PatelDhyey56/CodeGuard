import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Bell,
  BookOpenCheck,
  CheckCircle2,
  ChevronRight,
  Code2,
  ExternalLink,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  History,
  Layers,
  ListChecks,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import {
  CodeReviewDetail,
  CodeReviewListItem,
  CodingStandard,
  PublicSettings,
  RepoIssueTopic,
  Repository,
  RepositoryIssuesOverview,
  SeverityLevel,
} from '../types';
import {
  ProviderBadge,
  ReviewStatusBadge,
  SeverityBadge,
  SlackStatusBadge,
  VerdictBadge,
  formatCategoryLabel,
  formatRelativeTime,
} from './Badges';
import { BranchCompareView } from './BranchCompareView';
import {
  CheckOptionsBar,
  CheckSelectionState,
  createInitialCheckSelection,
  formatCheckSelectionSummary,
  guardUserAiKeyForReview,
  resolveCheckPayload,
} from './CheckOptionsBar';
import { DiffFilesViewer } from './DiffFilesViewer';
import { FindingsList } from './FindingsList';
import { MajorChangesPanel } from './MajorChangesPanel';
import { RiskScoreBreakdownCard } from './RiskScoreBreakdownCard';
import { StatusBanner, StatusBannerTone } from './StatusBanner';
import { WebVsCodeReviewPanel } from './WebVsCodeReviewPanel';
import { usePopup } from '../context/PopupContext';
import {
  hasPendingReviewFixes,
  hasUnfixedRaisedIssues,
  showUnfixedRaisedIssuesPopup,
} from '../utils/reviewLifecycleWarning';
import {
  notifyReviewUpdatedAcrossTabs,
  openWebVsCodeTab,
  subscribeReviewUpdatesAcrossTabs,
} from '../utils/vscodeLauncher';

export type RepoWorkspaceSection = 'past_logs' | 'check_branches';

interface RepoIssuesViewProps {
  repositories: Repository[];
  selectedRepoId: string | null;
  selectedReviewId: string | null;
  initialSection?: RepoWorkspaceSection;
  standards: CodingStandard[];
  settings: PublicSettings | null;
  onSelectRepo: (repoId: string) => void;
  onSelectReview: (reviewId: string | null) => void;
  onBack: () => void;
  onOpenOnboarding: () => void;
  onOpenAiSettings?: () => void;
  onNavigateStandards: () => void;
  onRefresh: () => void;
}

type PastLogsSubView = 'checks' | 'topics' | 'findings';
type CheckLogFilter = 'all' | 'commit' | 'branch_diff' | 'has_fixes' | 'has_raised';
type ReportSubTab =
  | 'findings'
  | 'vscode_fixes'
  | 'diff'
  | 'major'
  | 'commits'
  | 'slack';

function getCheckIssueCounts(rev: CodeReviewListItem): {
  raisedCount: number;
  carriedCount: number;
  solvedCount: number;
} {
  const lifecycle = rev.issueLifecycle;
  if (lifecycle) {
    return {
      raisedCount: lifecycle.newTopics.length,
      carriedCount: lifecycle.alreadyRaisedTopics.length,
      solvedCount: lifecycle.resolvedTopics.length,
    };
  }
  return {
    raisedCount: rev.criticalCount + rev.highCount + rev.mediumCount + rev.lowCount,
    carriedCount: 0,
    solvedCount: 0,
  };
}

export function RepoIssuesView({
  repositories,
  selectedRepoId,
  selectedReviewId,
  initialSection = 'past_logs',
  standards,
  settings,
  onSelectRepo,
  onSelectReview,
  onBack,
  onOpenOnboarding,
  onOpenAiSettings,
  onNavigateStandards,
  onRefresh,
}: RepoIssuesViewProps) {
  const popup = usePopup();
  const effectiveRepoId = useMemo(() => {
    if (selectedRepoId && repositories.some((r) => r.id === selectedRepoId)) {
      return selectedRepoId;
    }
    return repositories[0]?.id || '';
  }, [selectedRepoId, repositories]);

  const activeRepo = useMemo(
    () => repositories.find((r) => r.id === effectiveRepoId) || null,
    [repositories, effectiveRepoId]
  );

  // Clear separation between Past Raised Logs & Check Other Branches
  const [workspaceSection, setWorkspaceSection] = useState<RepoWorkspaceSection>(
    selectedReviewId ? 'past_logs' : initialSection
  );
  const [pastSubView, setPastSubView] = useState<PastLogsSubView>('checks');

  const [overview, setOverview] = useState<RepositoryIssuesOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState('');

  // Past Logs filters
  const [checkLogFilter, setCheckLogFilter] = useState<CheckLogFilter>('all');
  const [branchLogFilter, setBranchLogFilter] = useState<string>('all');
  const [checksSearch, setChecksSearch] = useState('');

  // Topics & Findings filters
  const [topicStatusFilter, setTopicStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | SeverityLevel>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Selected Code Review Check Detail state
  const [reviewDetail, setReviewDetail] = useState<CodeReviewDetail | null>(null);
  const [loadingReview, setLoadingReview] = useState(false);
  const [reportSubTab, setReportSubTab] = useState<ReportSubTab>('vscode_fixes');
  const [reportSeverityFilter, setReportSeverityFilter] = useState<'all' | SeverityLevel>('all');
  const [repoCheckSelection, setRepoCheckSelection] = useState<CheckSelectionState>(() =>
    createInitialCheckSelection(settings?.defaultMdFolderPath || '')
  );

  // Single-branch commit check state inside "Check Other Branches"
  const [repoBranches, setRepoBranches] = useState<string[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [targetSingleBranch, setTargetSingleBranch] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [sendingSlack, setSendingSlack] = useState(false);
  const [vsCodeFocusFile, setVsCodeFocusFile] = useState<string | null>(null);
  const vsCodePanelRef = useRef<HTMLDivElement | null>(null);
  const [resolvingTopicId, setResolvingTopicId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: StatusBannerTone; text: string } | null>(null);

  const openVsCodeForFile = useCallback((filePath?: string | null) => {
    setVsCodeFocusFile(filePath || null);
    setReportSubTab('vscode_fixes');
    setTimeout(() => {
      vsCodePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }, []);

  const reviewedBranchShaMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of overview?.reviews || []) {
      if (r.status === 'completed' && !map.has(r.branch)) {
        map.set(r.branch, r.commitSha);
      }
    }
    return map;
  }, [overview?.reviews]);

  useEffect(() => {
    if (settings?.defaultMdFolderPath) {
      setRepoCheckSelection((prev) =>
        prev.mdFolderPath ? prev : { ...prev, mdFolderPath: settings.defaultMdFolderPath || '' }
      );
    }
  }, [settings?.defaultMdFolderPath]);

  useEffect(() => {
    if (selectedReviewId) {
      setWorkspaceSection('past_logs');
      setPastSubView('checks');
    }
  }, [selectedReviewId]);

  useEffect(() => {
    setWorkspaceSection(selectedReviewId ? 'past_logs' : initialSection);
  }, [initialSection, selectedReviewId]);

  const loadOverview = useCallback(async (repoId: string, opts?: { silent?: boolean }) => {
    if (!repoId) {
      setOverview(null);
      return;
    }
    if (!opts?.silent) setLoadingOverview(true);
    setOverviewError('');
    try {
      const data = await api.getRepositoryIssuesOverview(repoId);
      setOverview(data);
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : 'Failed to load repository issues.'
      );
    } finally {
      if (!opts?.silent) setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    if (effectiveRepoId) {
      loadOverview(effectiveRepoId);
    } else {
      setOverview(null);
    }
  }, [effectiveRepoId, loadOverview]);

  useEffect(() => {
    if (!activeRepo) {
      setRepoBranches([]);
      setTargetSingleBranch('');
      return;
    }
    if (activeRepo.provider === 'local' && !activeRepo.localHasGit) {
      setRepoBranches(['filesystem']);
      setTargetSingleBranch('filesystem');
      return;
    }
    setLoadingBranches(true);
    api
      .fetchBranches(activeRepo.id)
      .then((res) => {
        setRepoBranches(res.branches);
        setTargetSingleBranch(
          activeRepo.selectedBranch ||
            activeRepo.defaultBranch ||
            res.branches[0] ||
            'main'
        );
      })
      .catch(() => {
        setRepoBranches([]);
        setTargetSingleBranch(activeRepo.selectedBranch || activeRepo.defaultBranch || 'main');
      })
      .finally(() => setLoadingBranches(false));
  }, [activeRepo]);

  const resolvedReviewId = useMemo(() => {
    if (selectedReviewId && overview?.reviews.some((r) => r.id === selectedReviewId)) {
      return selectedReviewId;
    }
    if (selectedReviewId && !overview) {
      return selectedReviewId;
    }
    return overview?.reviews[0]?.id || null;
  }, [selectedReviewId, overview]);

  const loadReviewDetail = useCallback(
    async (revId: string | null, opts?: { silent?: boolean }) => {
      if (!revId) {
        setReviewDetail(null);
        return;
      }
      if (!opts?.silent) setLoadingReview(true);
      try {
        const res = await api.getReviewDetail(revId);
        setReviewDetail(res.review);
        if (!opts?.silent) {
          setReportSubTab(hasPendingReviewFixes(res.review) ? 'vscode_fixes' : 'findings');
        } else if (!hasPendingReviewFixes(res.review)) {
          setReportSubTab((curr) => (curr === 'vscode_fixes' ? 'findings' : curr));
        }
      } catch (err) {
        setBanner({
          type: 'err',
          text: err instanceof Error ? err.message : 'Failed to load review detail.',
        });
      } finally {
        if (!opts?.silent) setLoadingReview(false);
      }
    },
    []
  );

  useEffect(() => {
    if (resolvedReviewId) {
      loadReviewDetail(resolvedReviewId);
    } else {
      setReviewDetail(null);
    }
  }, [resolvedReviewId, loadReviewDetail]);

  useEffect(() => {
    if (!effectiveRepoId) return;
    return subscribeReviewUpdatesAcrossTabs((evt) => {
      if (!evt.repositoryId || evt.repositoryId === effectiveRepoId) {
        void loadOverview(effectiveRepoId, { silent: true });
        const targetReviewId =
          resolvedReviewId && (!evt.reviewId || evt.reviewId === resolvedReviewId)
            ? resolvedReviewId
            : evt.reviewId || resolvedReviewId;
        if (targetReviewId) {
          void loadReviewDetail(targetReviewId, { silent: true });
        }
        onRefresh();
      }
    });
  }, [effectiveRepoId, resolvedReviewId, loadOverview, loadReviewDetail, onRefresh]);

  async function handleResolveTopic(topic: RepoIssueTopic) {
    if (!activeRepo) return;
    setResolvingTopicId(topic.id);
    setBanner(null);
    try {
      const res = await api.resolveIssueTopic(activeRepo.id, topic.id);
      setBanner({
        type: 'ok',
        text: `Marked "${topic.title}" as Solved (${res.activeOpenCount} open topic(s) remaining on ${activeRepo.name}).`,
      });
      await loadOverview(activeRepo.id);
      const revToReload = res.updatedReviewId || resolvedReviewId;
      if (revToReload) {
        await loadReviewDetail(revToReload);
      }
      onRefresh();
      notifyReviewUpdatedAcrossTabs(revToReload || '', activeRepo.id);
      popup.showToast({
        tone: 'success',
        title: 'Issue Marked Solved',
        message: `"${topic.title}" solved (${res.activeOpenCount} open remaining).`,
        durationMs: 4000,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to mark issue topic as solved.',
      });
    } finally {
      setResolvingTopicId(null);
    }
  }

  async function handleRunBranchCheck(branchOverride?: string, customSel?: CheckSelectionState) {
    if (!activeRepo) return;
    if (!guardUserAiKeyForReview(settings, popup, onOpenAiSettings)) return;
    setAnalyzing(true);
    setBanner(null);
    try {
      const checkPayload = resolveCheckPayload(customSel || repoCheckSelection);
      const { review } = await api.analyzeRepository(activeRepo.id, {
        ...checkPayload,
        ...(branchOverride?.trim() ? { branch: branchOverride.trim() } : {}),
      });
      const unfixedRaised = hasUnfixedRaisedIssues(review);
      setBanner({
        type: unfixedRaised ? 'warning' : 'ok',
        text: review.issueLifecycle?.deduplicated
          ? review.issueLifecycle.message
          : unfixedRaised && review.issueLifecycle
            ? review.issueLifecycle.message
            : `Completed check on "${review.branch}" (${review.commitSha.slice(0, 7)}) — ${review.productionVerdict.replace(/_/g, ' ')}.`,
      });
      await loadOverview(activeRepo.id);
      onSelectReview(review.id);
      setWorkspaceSection('past_logs');
      setPastSubView(unfixedRaised ? 'topics' : 'checks');
      onRefresh();
      if (unfixedRaised) {
        showUnfixedRaisedIssuesPopup({
          popup,
          review,
          repoName: activeRepo.name,
        });
      }
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Analysis failed.',
      });
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleRerun() {
    if (!reviewDetail) return;
    if (!guardUserAiKeyForReview(settings, popup, onOpenAiSettings)) return;
    setRerunning(true);
    setBanner(null);
    try {
      const checkPayload = resolveCheckPayload(repoCheckSelection);
      const { review } = await api.rerunReview(reviewDetail.id, checkPayload);
      setReviewDetail(review);
      onSelectReview(review.id);
      if (effectiveRepoId) await loadOverview(effectiveRepoId);
      onRefresh();
      const unfixedRaised = hasUnfixedRaisedIssues(review);
      setBanner({
        type: unfixedRaised ? 'warning' : 'ok',
        text: review.issueLifecycle?.deduplicated
          ? review.issueLifecycle.message
          : review.issueLifecycle?.status === 'resolved'
            ? review.issueLifecycle.message
            : unfixedRaised && review.issueLifecycle
              ? review.issueLifecycle.message
              : `Re-analysis completed for commit ${review.commitSha.slice(0, 7)}.`,
      });
      if (unfixedRaised) {
        showUnfixedRaisedIssuesPopup({
          popup,
          review,
          repoName: activeRepo?.name,
        });
      }
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Re-run failed.',
      });
    } finally {
      setRerunning(false);
    }
  }

  async function handleSendSlack() {
    if (!reviewDetail) return;
    setSendingSlack(true);
    setBanner(null);
    try {
      const { slackLog } = await api.sendReviewToSlack(reviewDetail.id);
      setBanner({
        type: slackLog.status === 'delivered' ? 'ok' : 'err',
        text:
          slackLog.status === 'delivered'
            ? `Report delivered to Slack (${slackLog.channel}).`
            : `Slack status: ${slackLog.status} — ${slackLog.errorMessage || ''}`,
      });
      await loadReviewDetail(reviewDetail.id);
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to send to Slack.',
      });
    } finally {
      setSendingSlack(false);
    }
  }

  const availableReviewBranches = useMemo(() => {
    const set = new Set<string>();
    for (const r of overview?.reviews || []) {
      if (r.branch) set.add(r.branch);
      if (r.baseBranch) set.add(r.baseBranch);
      if (r.targetBranch) set.add(r.targetBranch);
    }
    return Array.from(set).sort();
  }, [overview?.reviews]);

  const filteredReviews = useMemo(() => {
    const list = overview?.reviews || [];
    const q = checksSearch.trim().toLowerCase();
    return list.filter((r) => {
      const counts = getCheckIssueCounts(r);
      if (checkLogFilter === 'commit' && r.reviewType !== 'commit') return false;
      if (checkLogFilter === 'branch_diff' && r.reviewType !== 'branch_diff') return false;
      if (checkLogFilter === 'has_fixes' && counts.solvedCount === 0) return false;
      if (
        checkLogFilter === 'has_raised' &&
        counts.raisedCount === 0 &&
        counts.carriedCount === 0
      ) {
        return false;
      }
      if (
        branchLogFilter !== 'all' &&
        r.branch !== branchLogFilter &&
        r.baseBranch !== branchLogFilter &&
        r.targetBranch !== branchLogFilter
      ) {
        return false;
      }
      if (q) {
        return (
          r.commitSha.toLowerCase().includes(q) ||
          r.commitMessage.toLowerCase().includes(q) ||
          r.commitAuthor.toLowerCase().includes(q) ||
          r.branch.toLowerCase().includes(q) ||
          (r.baseBranch || '').toLowerCase().includes(q) ||
          (r.targetBranch || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [overview?.reviews, checkLogFilter, branchLogFilter, checksSearch]);

  const filteredTopics = useMemo(() => {
    const list = overview?.topics || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((t) => {
      if (topicStatusFilter !== 'all' && t.status !== topicStatusFilter) return false;
      if (severityFilter !== 'all' && t.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (q) {
        return (
          t.title.toLowerCase().includes(q) ||
          t.filePath.toLowerCase().includes(q) ||
          t.ruleId.toLowerCase().includes(q) ||
          t.recommendation.toLowerCase().includes(q) ||
          t.firstCommitSha.toLowerCase().includes(q) ||
          t.lastCommitSha.toLowerCase().includes(q) ||
          (t.resolvedCommitSha || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [overview?.topics, topicStatusFilter, severityFilter, categoryFilter, searchQuery]);

  const filteredAllFindings = useMemo(() => {
    const list = overview?.findings || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((f) => {
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      if (q) {
        return (
          f.title.toLowerCase().includes(q) ||
          f.filePath.toLowerCase().includes(q) ||
          f.description.toLowerCase().includes(q) ||
          f.recommendation.toLowerCase().includes(q) ||
          f.ruleId.toLowerCase().includes(q) ||
          f.commitSha.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [overview?.findings, severityFilter, categoryFilter, searchQuery]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const t of overview?.topics || []) set.add(t.category);
    for (const f of overview?.findings || []) set.add(f.category);
    return Array.from(set).sort();
  }, [overview]);

  const filteredReportFindings = (reviewDetail?.findings || []).filter((f) =>
    reportSeverityFilter === 'all' ? true : f.severity === reportSeverityFilter
  );

  const selectedCheckTracker = useMemo(() => {
    if (!reviewDetail) {
      return {
        newlyRaised: [] as RepoIssueTopic[],
        stillOpen: [] as RepoIssueTopic[],
        solved: [] as RepoIssueTopic[],
        legacyRaisedCount: 0,
      };
    }
    if (reviewDetail.issueLifecycle) {
      return {
        newlyRaised: reviewDetail.issueLifecycle.newTopics,
        stillOpen: reviewDetail.issueLifecycle.alreadyRaisedTopics,
        solved: reviewDetail.issueLifecycle.resolvedTopics,
        legacyRaisedCount: 0,
      };
    }
    return {
      newlyRaised: [] as RepoIssueTopic[],
      stillOpen: [] as RepoIssueTopic[],
      solved: [] as RepoIssueTopic[],
      legacyRaisedCount: reviewDetail.findings.length,
    };
  }, [reviewDetail]);

  if (repositories.length === 0) {
    return (
      <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-12 text-center space-y-4">
        <ShieldAlert className="w-11 h-11 text-indigo-400 mx-auto" />
        <h1 className="text-xl font-bold text-slate-100">Repository Checks &amp; Issues</h1>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Connect a GitHub, GitLab, or local project to inspect past raised logs, fixed issues, and branch comparisons.
        </p>
        <button
          type="button"
          onClick={onOpenOnboarding}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
        >
          <Plus className="w-4 h-4" />
          Connect Repository
        </button>
      </div>
    );
  }

  const repoForDisplay = overview?.repository || activeRepo;
  const isOwner = repoForDisplay?.isOwner !== false;
  const latestReview = overview?.reviews[0] || null;
  const reviewsWithFixesCount = (overview?.reviews || []).filter(
    (r) => getCheckIssueCounts(r).solvedCount > 0
  ).length;

  return (
    <div className="space-y-5">
      {/* Top Breadcrumb & Repository Identity Header */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Git Repositories
              </button>

              <select
                value={effectiveRepoId}
                onChange={(e) => {
                  onSelectRepo(e.target.value);
                  onSelectReview(null);
                }}
                aria-label="Select repository"
                className="w-full sm:w-auto max-w-full sm:max-w-sm px-3.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm font-bold text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                {repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name} ({repo.activeOpenIssuesCount ?? 0} open)
                  </option>
                ))}
              </select>

              {repoForDisplay && (
                <>
                  <ProviderBadge provider={repoForDisplay.provider} />
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono bg-slate-950 text-indigo-300 border border-slate-800">
                    <GitBranch className="w-3 h-3" />
                    {repoForDisplay.activeBranch}
                  </span>
                  {!isOwner ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-500/40">
                      <Users className="w-3 h-3 text-indigo-300" />
                      Shared With You • by {repoForDisplay.ownerDisplayName || 'Owner'}
                      {repoForDisplay.ownerUserCode ? ` (${repoForDisplay.ownerUserCode})` : ''}
                    </span>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        Creator / Owner
                      </span>
                      {repoForDisplay.sharedWith && repoForDisplay.sharedWith.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-indigo-500/15 text-indigo-200 border border-indigo-500/30">
                          <Users className="w-3 h-3 text-indigo-300" />
                          Access:{' '}
                          {repoForDisplay.sharedWith
                            .map((s) => `${s.sharedWithDisplayName} (${s.sharedWithUserCode})`)
                            .join(', ')}
                        </span>
                      )}
                    </>
                  )}
                </>
              )}
            </div>

            {repoForDisplay && (
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                {repoForDisplay.provider === 'local' ? (
                  <span className="inline-flex items-center gap-1 font-mono text-slate-300 break-all">
                    <FolderOpen className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    {repoForDisplay.url}
                  </span>
                ) : (
                  <a
                    href={repoForDisplay.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 hover:text-indigo-400 transition-colors break-all"
                  >
                    {repoForDisplay.url}
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                )}
                {!isOwner && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-300/90">
                    <Lock className="w-3 h-3" />
                    Repo settings, issues policy &amp; notify configs maintained by creator only
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => effectiveRepoId && loadOverview(effectiveRepoId)}
              disabled={loadingOverview}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
              Refresh Logs
            </button>
            <button
              type="button"
              onClick={() => handleRunBranchCheck()}
              disabled={analyzing || !activeRepo}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
            >
              {analyzing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {analyzing
                ? 'Analyzing...'
                : activeRepo?.provider === 'local' && !activeRepo.localHasGit
                  ? 'Scan Folder Now'
                  : `Check ${activeRepo?.activeBranch || 'Default Branch'}`}
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => {
              setWorkspaceSection('past_logs');
              setPastSubView('topics');
              setTopicStatusFilter('open');
            }}
            className="text-left p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-amber-500/40 transition-colors"
          >
            <div className="text-[11px] font-medium text-slate-400 flex items-center justify-between">
              <span>Currently Open Issues</span>
              <AlertOctagon className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <div className="text-2xl font-bold text-slate-100 mt-1">
              {overview?.summary.openTopics ?? 0}
            </div>
            <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-2">
              <span className="text-rose-400">{overview?.summary.criticalOpen ?? 0}C</span>
              <span className="text-orange-400">{overview?.summary.highOpen ?? 0}H</span>
              <span className="text-amber-300">{overview?.summary.mediumOpen ?? 0}M</span>
              <span className="text-sky-300">{overview?.summary.lowOpen ?? 0}L</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setWorkspaceSection('past_logs');
              setPastSubView('topics');
              setTopicStatusFilter('resolved');
            }}
            className="text-left p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-emerald-500/40 transition-colors"
          >
            <div className="text-[11px] font-medium text-slate-400 flex items-center justify-between">
              <span>Actually Fixed Issues</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="text-2xl font-bold text-emerald-400 mt-1">
              {overview?.summary.resolvedTopics ?? 0}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Verified resolved across {reviewsWithFixesCount} check(s)
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setWorkspaceSection('past_logs');
              setPastSubView('checks');
            }}
            className="text-left p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/40 transition-colors"
          >
            <div className="text-[11px] font-medium text-slate-400 flex items-center justify-between">
              <span>Past Review Logs</span>
              <History className="w-3.5 h-3.5 text-indigo-400" />
            </div>
            <div className="text-2xl font-bold text-slate-100 mt-1">
              {overview?.summary.totalReviews ?? 0}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              {overview?.summary.totalFindings ?? 0} finding(s) recorded
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              if (latestReview) {
                onSelectReview(latestReview.id);
                setWorkspaceSection('past_logs');
                setPastSubView('checks');
              }
            }}
            className="text-left p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-cyan-500/40 transition-colors"
          >
            <div className="text-[11px] font-medium text-slate-400 flex items-center justify-between">
              <span>Latest Check Verdict</span>
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            </div>
            {latestReview ? (
              <>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-2xl font-bold text-slate-100">
                    {latestReview.riskScore}
                    <span className="text-xs font-normal text-slate-500">/100</span>
                  </span>
                  <VerdictBadge verdict={latestReview.productionVerdict} />
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  {latestReview.branch} • {formatRelativeTime(latestReview.createdAt)}
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500 mt-2">No checks run yet</div>
            )}
          </button>
        </div>

        {/* Single Unified AI Agent & .md Coding Standards Section (shown once for both new & existing repos) */}
        <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-200">
              <SlidersHorizontal className="w-4 h-4 text-indigo-400" />
              <span>AI Agent &amp; Coding Standards (.md)</span>
              <span className="text-[11px] font-normal text-slate-400">
                ({formatCheckSelectionSummary(repoCheckSelection, settings)})
              </span>
            </div>
            <button
              type="button"
              onClick={onNavigateStandards}
              className="text-[11px] text-indigo-400 hover:underline inline-flex items-center gap-1"
            >
              <BookOpenCheck className="w-3.5 h-3.5" />
              Manage .md Files ({standards.length})
            </button>
          </div>
          <CheckOptionsBar
            standards={standards}
            settings={settings}
            value={repoCheckSelection}
            onChange={setRepoCheckSelection}
            onStandardsUpdated={onRefresh}
            onOpenAiSettings={onOpenAiSettings}
            onError={(msg) => setBanner({ type: 'err', text: msg })}
          />
        </div>

        {/* Crystal-Clear Two-Mode Workspace Switcher */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => setWorkspaceSection('past_logs')}
            className={`text-left p-4 rounded-xl border transition-all flex items-start gap-3 ${
              workspaceSection === 'past_logs'
                ? 'bg-indigo-600/20 border-indigo-500 shadow-sm'
                : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                workspaceSection === 'past_logs'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-indigo-400'
              }`}
            >
              <History className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-100">
                  Past Raised Logs &amp; Fixed Issues
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-900 border border-slate-700 text-slate-200">
                  {overview?.reviews.length ?? 0} Logs
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Inspect previous code review checks, see what issues were raised at each commit, and verify what was actually fixed.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setWorkspaceSection('check_branches')}
            className={`text-left p-4 rounded-xl border transition-all flex items-start gap-3 ${
              workspaceSection === 'check_branches'
                ? 'bg-emerald-600/15 border-emerald-500 shadow-sm'
                : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                workspaceSection === 'check_branches'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-emerald-400'
              }`}
            >
              <GitCompare className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-100">
                  Check Other Branches &amp; Compare
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                  Run Live Check
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Run a fresh code review on any other branch or compare two branches (e.g. main vs staging/feature) right here.
              </p>
            </div>
          </button>
        </div>
      </div>

      <StatusBanner type="err" message={overviewError} onDismiss={() => setOverviewError('')} />
      <StatusBanner
        type={banner?.type}
        message={banner?.text}
        onDismiss={() => setBanner(null)}
      />

      {/* ===================================================================== */}
      {/* WORKSPACE A: PAST RAISED LOGS & ACTUALLY FIXED ISSUES                 */}
      {/* ===================================================================== */}
      {workspaceSection === 'past_logs' && (
        <div className="space-y-4">
          {/* Sub-navigation inside Past Raised Logs */}
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-2 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPastSubView('checks')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  pastSubView === 'checks'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                Check-by-Check Logs ({overview?.reviews.length ?? 0})
              </button>

              <button
                type="button"
                onClick={() => setPastSubView('topics')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  pastSubView === 'topics'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
                }`}
              >
                <ListChecks className="w-3.5 h-3.5" />
                Open vs Actually Fixed Ledger ({overview?.topics.length ?? 0})
              </button>

              <button
                type="button"
                onClick={() => setPastSubView('findings')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  pastSubView === 'findings'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                All Findings History ({overview?.findings.length ?? 0})
              </button>
            </div>

            <span className="text-[11px] text-slate-400 px-2">
              Showing past review history for <strong className="text-slate-200">{repoForDisplay?.name}</strong>
            </span>
          </div>

          {/* SUB-VIEW 1: CHECK-BY-CHECK LOGS */}
          {pastSubView === 'checks' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              {/* Left Column: Past Review Logs List with Clear Type & Branch Filters */}
              <div className="xl:col-span-4 bg-slate-900/75 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 border-b border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                      <History className="w-4 h-4 text-indigo-400" />
                      Past Code Review Logs
                    </h2>
                    <span className="text-[11px] text-slate-400">
                      {filteredReviews.length} log(s)
                    </span>
                  </div>

                  {/* Quick Log Type Filters */}
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'commit', label: 'Commits' },
                        { id: 'branch_diff', label: 'Branch Compares' },
                        { id: 'has_fixes', label: 'Has Fixes' },
                        { id: 'has_raised', label: 'Has Raised' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setCheckLogFilter(f.id)}
                        className={`px-2 py-1 rounded-md text-[10px] font-semibold transition-colors ${
                          checkLogFilter === f.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={checksSearch}
                        onChange={(e) => setChecksSearch(e.target.value)}
                        placeholder="Search SHA, commit message, author..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    {availableReviewBranches.length > 1 && (
                      <select
                        value={branchLogFilter}
                        onChange={(e) => setBranchLogFilter(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
                      >
                        <option value="all">All Branches ({availableReviewBranches.length})</option>
                        {availableReviewBranches.map((b) => (
                          <option key={b} value={b}>
                            Branch: {b}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                {loadingOverview && !overview ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    Loading past raised logs...
                  </div>
                ) : filteredReviews.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400 space-y-3">
                    <p>No past review logs match the current filter.</p>
                    <button
                      type="button"
                      onClick={() => setWorkspaceSection('check_branches')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-semibold"
                    >
                      <GitCompare className="w-3.5 h-3.5" />
                      Run a Check on Any Branch
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/80 max-h-[75vh] overflow-y-auto">
                    {filteredReviews.map((rev) => {
                      const isSelected = rev.id === resolvedReviewId;
                      const counts = getCheckIssueCounts(rev);
                      return (
                        <button
                          key={rev.id}
                          type="button"
                          onClick={() => onSelectReview(rev.id)}
                          className={`w-full text-left p-4 transition-colors space-y-2 ${
                            isSelected
                              ? 'bg-indigo-600/15 border-l-4 border-l-indigo-500'
                              : 'hover:bg-slate-800/40 border-l-4 border-l-transparent'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              {rev.reviewType === 'branch_diff' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-500/15 border border-purple-500/35 text-[10px] font-semibold text-purple-200">
                                  <GitCompare className="w-3 h-3" />
                                  Branch Compare
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-[10px] font-semibold text-sky-200">
                                  <GitCommitHorizontal className="w-3 h-3" />
                                  Commit {rev.commitSha.slice(0, 7)}
                                </span>
                              )}
                              <VerdictBadge verdict={rev.productionVerdict} />
                              <ReviewStatusBadge status={rev.status} />
                            </div>
                            <div className="flex items-center gap-1 text-xs font-bold text-slate-200 shrink-0">
                              <span>{rev.riskScore}/100</span>
                              <ChevronRight
                                className={`w-4 h-4 ${
                                  isSelected ? 'text-indigo-400' : 'text-slate-500'
                                }`}
                              />
                            </div>
                          </div>

                          {rev.reviewType === 'branch_diff' && (
                            <div className="text-[11px] font-mono text-indigo-300 truncate">
                              {rev.baseBranch} → {rev.targetBranch}
                            </div>
                          )}

                          <div className="text-xs font-medium text-slate-100 truncate">
                            {rev.commitMessage.split('\n')[0]}
                          </div>

                          {/* Raised vs Actually Fixed badges */}
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                            <span
                              className={`px-2 py-0.5 rounded-full border ${
                                counts.raisedCount > 0
                                  ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                                  : 'bg-slate-950 border-slate-800 text-slate-400'
                              }`}
                            >
                              +{counts.raisedCount} Raised
                            </span>
                            {counts.carriedCount > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300">
                                {counts.carriedCount} Unfixed
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded-full border ${
                                counts.solvedCount > 0
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                  : 'bg-slate-950 border-slate-800 text-slate-400'
                              }`}
                            >
                              {counts.solvedCount} Fixed
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span className="truncate font-mono">
                              {rev.branch} • {rev.commitAuthor}
                            </span>
                            <span className="shrink-0">{formatRelativeTime(rev.createdAt)}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right Column: Selected Past Check Detail — Raised vs Actually Fixed */}
              <div className="xl:col-span-8 space-y-5 min-w-0">
                {loadingReview ? (
                  <div className="bg-slate-900/70 border border-slate-800 rounded-xl py-20 text-center text-sm text-slate-400">
                    Loading past review check &amp; fixes...
                  </div>
                ) : !reviewDetail ? (
                  <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-12 text-center text-sm text-slate-400">
                    Select any past review log on the left to see its raised issues and what was actually fixed.
                  </div>
                ) : (
                  <>
                    {/* Review Header & Actions */}
                    <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                reviewDetail.reviewType === 'branch_diff'
                                  ? 'bg-purple-500/15 border border-purple-500/35 text-purple-200'
                                  : 'bg-sky-500/15 border border-sky-500/35 text-sky-200'
                              }`}
                            >
                              {reviewDetail.reviewType === 'branch_diff'
                                ? 'Past Branch Comparison Log'
                                : 'Past Commit Check Log'}
                            </span>
                            <VerdictBadge verdict={reviewDetail.productionVerdict} />
                            <ReviewStatusBadge status={reviewDetail.status} />
                            <SlackStatusBadge status={reviewDetail.slackStatus} />
                            {reviewDetail.appliedStandards &&
                              reviewDetail.appliedStandards.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
                                  <BookOpenCheck className="w-3.5 h-3.5" />
                                  {reviewDetail.appliedStandards.map((s) => s.fileName).join(', ')}
                                </span>
                              )}
                          </div>
                          <h3 className="text-sm font-bold text-slate-100 break-words">
                            {reviewDetail.commitMessage}
                          </h3>
                          <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
                            {reviewDetail.reviewType === 'branch_diff' ? (
                              <span>
                                <span className="font-mono text-indigo-300">
                                  {reviewDetail.baseBranch}
                                </span>
                                {' → '}
                                <span className="font-mono text-indigo-300">
                                  {reviewDetail.targetBranch}
                                </span>{' '}
                                ({reviewDetail.commitsCount} commit(s))
                              </span>
                            ) : (
                              <span>
                                Commit{' '}
                                <span className="font-mono text-indigo-300">
                                  {reviewDetail.commitSha.slice(0, 7)}
                                </span>{' '}
                                vs{' '}
                                <span className="font-mono text-slate-300">
                                  {reviewDetail.parentCommitSha
                                    ? reviewDetail.parentCommitSha.slice(0, 7)
                                    : 'root'}
                                </span>{' '}
                                • Branch <span className="font-mono">{reviewDetail.branch}</span>
                              </span>
                            )}
                            <span>•</span>
                            <span>
                              {reviewDetail.filesChangedCount} files (
                              <span className="text-emerald-400">+{reviewDetail.additions}</span> /{' '}
                              <span className="text-rose-400">-{reviewDetail.deletions}</span>)
                            </span>
                            <span>•</span>
                            <span>Risk: {reviewDetail.riskScore}/100</span>
                            {reviewDetail.compareUrl && (
                              <>
                                <span>•</span>
                                <a
                                  href={reviewDetail.compareUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-indigo-400 hover:underline"
                                >
                                  Git Compare <ExternalLink className="w-3 h-3" />
                                </a>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {hasPendingReviewFixes(reviewDetail) && (
                            <>
                              <button
                                type="button"
                                onClick={() => openWebVsCodeTab(reviewDetail.id, vsCodeFocusFile)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white shadow-sm"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                Open in Web VS Code (New Tab)
                              </button>
                              <button
                                type="button"
                                onClick={() => openVsCodeForFile(null)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-sky-500/40 text-xs font-semibold text-sky-200"
                              >
                                <Code2 className="w-3.5 h-3.5" />
                                Inline VS Code
                              </button>
                            </>
                          )}
                          {isOwner ? (
                            <button
                              type="button"
                              onClick={handleSendSlack}
                              disabled={sendingSlack}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-50"
                            >
                              <Send className="w-3.5 h-3.5 text-indigo-400" />
                              {sendingSlack ? 'Sending...' : 'Send to Slack'}
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-400">
                              <Lock className="w-3 h-3" />
                              Notify (Creator Only)
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={handleRerun}
                            disabled={rerunning}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${rerunning ? 'animate-spin' : ''}`}
                            />
                            {rerunning ? 'Re-running...' : 'Re-run'}
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/60 border border-slate-800/80 rounded-lg p-3">
                        {reviewDetail.summary}
                      </p>
                    </div>

                    {/* Raised & unfixed issues for this check */}
                    <div>
                      <div
                        className={`bg-slate-900/75 border rounded-xl p-4 space-y-3 ${
                          hasPendingReviewFixes(reviewDetail)
                            ? 'border-rose-500/30'
                            : 'border-emerald-500/35'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                          <div className="flex items-center gap-2">
                            {hasPendingReviewFixes(reviewDetail) ? (
                              <AlertTriangle className="w-4 h-4 text-rose-400" />
                            ) : (
                              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                            )}
                            <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wide">
                              {hasPendingReviewFixes(reviewDetail)
                                ? 'Raised & Unfixed Issues'
                                : 'Review Complete — Clean / All Fixed'}
                            </h4>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${
                                hasPendingReviewFixes(reviewDetail)
                                  ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                                  : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                              }`}
                            >
                              {!hasPendingReviewFixes(reviewDetail)
                                ? `${selectedCheckTracker.solved.length} fixed • 0 open`
                                : selectedCheckTracker.newlyRaised.length > 0 ||
                                  selectedCheckTracker.stillOpen.length > 0
                                  ? `${selectedCheckTracker.newlyRaised.length} new • ${selectedCheckTracker.stillOpen.length} unfixed`
                                  : `${selectedCheckTracker.legacyRaisedCount} raised`}
                            </span>
                            {hasPendingReviewFixes(reviewDetail) &&
                              (reviewDetail.suggestions?.length || 0) > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openVsCodeForFile(null)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-600/25 hover:bg-sky-600/40 border border-sky-500/40 text-[10px] text-sky-200 font-semibold"
                                >
                                  <Code2 className="w-3 h-3" />
                                  Fix in Web VS Code ({reviewDetail.suggestions?.length})
                                </button>
                              )}
                          </div>
                        </div>

                        {selectedCheckTracker.newlyRaised.length === 0 &&
                        selectedCheckTracker.stillOpen.length === 0 &&
                        selectedCheckTracker.solved.length === 0 ? (
                          selectedCheckTracker.legacyRaisedCount > 0 ? (
                            <div className="space-y-2 max-h-80 overflow-y-auto">
                              {reviewDetail.findings.map((f) => (
                                <div
                                  key={f.id}
                                  className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 space-y-1 text-xs"
                                >
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <SeverityBadge severity={f.severity} />
                                    <span className="font-semibold text-slate-100">{f.title}</span>
                                  </div>
                                  <div className="font-mono text-[11px] text-sky-300 break-all">
                                    {f.filePath}
                                    {f.lineNumber ? `:${f.lineNumber}` : ''}
                                  </div>
                                  {f.recommendation && (
                                    <div className="text-[11px] text-slate-300">
                                      Fix: {f.recommendation}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="py-8 text-center text-xs text-emerald-300/90">
                              No new or unfixed issues raised in this check.
                            </div>
                          )
                        ) : (
                          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                            {selectedCheckTracker.solved.map((topic) => (
                              <div
                                key={topic.id}
                                className="p-3 rounded-lg bg-emerald-950/20 border border-emerald-500/30 space-y-1.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <SeverityBadge severity={topic.severity} />
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 text-[10px] font-bold uppercase">
                                      Actually Fixed
                                    </span>
                                  </div>
                                  {topic.resolvedCommitSha && (
                                    <span className="font-mono text-[10px] text-emerald-300">
                                      fixed in {topic.resolvedCommitSha.slice(0, 7)}
                                    </span>
                                  )}
                                </div>
                                <div className="font-semibold text-slate-100">{topic.title}</div>
                                <div className="font-mono text-[11px] text-sky-300 break-all">
                                  {topic.filePath}
                                  {topic.lineNumber ? `:${topic.lineNumber}` : ''}
                                </div>
                                {topic.recommendation && (
                                  <div className="text-[11px] text-slate-300">
                                    <strong className="text-emerald-300">Fix applied:</strong>{' '}
                                    {topic.recommendation}
                                  </div>
                                )}
                                {(() => {
                                  const fixedSuggestion = reviewDetail.suggestions?.find(
                                    (suggestion) =>
                                      suggestion.status === 'committed' &&
                                      suggestion.ruleId === topic.ruleId &&
                                      suggestion.filePath === topic.filePath
                                  );
                                  if (!fixedSuggestion) return null;
                                  return (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                                      <div className="rounded-md bg-rose-950/25 border border-rose-500/20 p-2">
                                        <div className="text-[10px] font-semibold text-rose-300 mb-1">Raised line</div>
                                        <pre className="whitespace-pre-wrap break-words font-mono text-[10px] text-slate-300">{fixedSuggestion.originalCode}</pre>
                                      </div>
                                      <div className="rounded-md bg-emerald-950/25 border border-emerald-500/20 p-2">
                                        <div className="text-[10px] font-semibold text-emerald-300 mb-1">Changed line</div>
                                        <pre className="whitespace-pre-wrap break-words font-mono text-[10px] text-emerald-100">{fixedSuggestion.suggestedCode}</pre>
                                      </div>
                                    </div>
                                  );
                                })()}
                              </div>
                            ))}

                            {selectedCheckTracker.newlyRaised.map((topic) => (
                              <div
                                key={topic.id}
                                className="p-3 rounded-lg bg-rose-950/20 border border-rose-500/30 space-y-1.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <SeverityBadge severity={topic.severity} />
                                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-200 text-[10px] font-bold uppercase">
                                      New Raised
                                    </span>
                                  </div>
                                  <span className="font-mono text-[10px] text-slate-400">
                                    {topic.firstCommitSha.slice(0, 7)}
                                  </span>
                                </div>
                                <div className="font-semibold text-slate-100">{topic.title}</div>
                                <div className="font-mono text-[11px] text-sky-300 break-all">
                                  {topic.filePath}
                                  {topic.lineNumber ? `:${topic.lineNumber}` : ''}
                                </div>
                                {topic.recommendation && (
                                  <div className="text-[11px] text-slate-300">
                                    <strong className="text-indigo-300">Required Fix:</strong>{' '}
                                    {topic.recommendation}
                                  </div>
                                )}
                              </div>
                            ))}

                            {selectedCheckTracker.stillOpen.map((topic) => (
                              <div
                                key={topic.id}
                                className="p-3 rounded-lg bg-amber-950/15 border border-amber-500/30 space-y-1.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <SeverityBadge severity={topic.severity} />
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] font-bold uppercase">
                                      Still Unfixed
                                    </span>
                                  </div>
                                  <span className="font-mono text-[10px] text-slate-400">
                                    raised at {topic.firstCommitSha.slice(0, 7)}
                                  </span>
                                </div>
                                <div className="font-semibold text-slate-100">{topic.title}</div>
                                <div className="font-mono text-[11px] text-sky-300 break-all">
                                  {topic.filePath}
                                  {topic.lineNumber ? `:${topic.lineNumber}` : ''}
                                </div>
                                <div className="text-[10px] text-amber-300/90">
                                  This will be checked again on the next commit.
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                    </div>

                    <RiskScoreBreakdownCard
                      breakdown={reviewDetail.riskBreakdown}
                      riskScore={reviewDetail.riskScore}
                    />

                    {/* Detailed Inspection Sub-Tabs (1: VS Code, 2: Code Diff, 3: Commits, 4: Major Changes, 5: Detailed Findings, Last: Slack) */}
                    <div
                      ref={vsCodePanelRef}
                      className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {hasPendingReviewFixes(reviewDetail) && (
                            <button
                              type="button"
                              onClick={() => setReportSubTab('vscode_fixes')}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                                reportSubTab === 'vscode_fixes'
                                  ? 'bg-sky-600 text-white'
                                  : 'text-sky-300 hover:text-white bg-sky-500/10 border border-sky-500/30'
                              }`}
                            >
                              <Code2 className="w-3.5 h-3.5" />
                              {reviewDetail.findings.length > (reviewDetail.suggestions?.length || 0)
                                ? `Web VS Code (${reviewDetail.suggestions?.length || 0} fixes / ${reviewDetail.findings.length} issues)`
                                : `Web VS Code Fixes (${reviewDetail.suggestions?.length || 0})`}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setReportSubTab('diff')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                              reportSubTab === 'diff'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <FileCode2 className="w-3.5 h-3.5" />
                            Code Diff / Verify Fix ({reviewDetail.diffFiles.length} files)
                          </button>
                          {reviewDetail.reviewType === 'branch_diff' && (
                            <button
                              type="button"
                              onClick={() => setReportSubTab('commits')}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                                reportSubTab === 'commits'
                                  ? 'bg-indigo-600 text-white'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              <GitCommitHorizontal className="w-3.5 h-3.5" />
                              Commits ({reviewDetail.commits.length})
                            </button>
                          )}
                          {(reviewDetail.reviewType === 'branch_diff' ||
                            reviewDetail.majorChanges.length > 0) && (
                            <button
                              type="button"
                              onClick={() => setReportSubTab('major')}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                                reportSubTab === 'major'
                                  ? 'bg-indigo-600 text-white'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              <Layers className="w-3.5 h-3.5" />
                              Major Changes ({reviewDetail.majorChanges.length})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setReportSubTab('findings')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                              reportSubTab === 'findings'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            New Diff Findings ({reviewDetail.findings.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setReportSubTab('slack')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                              reportSubTab === 'slack'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <Bell className="w-3.5 h-3.5" />
                            Slack Logs ({reviewDetail.slackLogs.length})
                          </button>
                        </div>

                        {reportSubTab === 'findings' && (
                          <div className="flex items-center gap-1">
                            {(['all', 'critical', 'high', 'medium', 'low'] as const).map(
                              (sev) => (
                                <button
                                  key={sev}
                                  type="button"
                                  onClick={() => setReportSeverityFilter(sev)}
                                  className={`px-2.5 py-1 rounded text-[11px] font-medium capitalize ${
                                    reportSeverityFilter === sev
                                      ? 'bg-indigo-600 text-white'
                                      : 'text-slate-400 hover:text-slate-200'
                                  }`}
                                >
                                  {sev}
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </div>

                      {reportSubTab === 'findings' && (
                        <FindingsList
                          findings={hasPendingReviewFixes(reviewDetail) ? filteredReportFindings : []}
                          emptyMessage={
                            reviewDetail.status === 'completed' && !hasPendingReviewFixes(reviewDetail)
                              ? 'Code review completed cleanly — no open issues and no code changes needed.'
                              : 'No findings match this filter. Checks passed cleanly.'
                          }
                          onOpenInVsCode={
                            hasPendingReviewFixes(reviewDetail)
                              ? (finding) => openVsCodeForFile(finding.filePath)
                              : undefined
                          }
                          onOpenAllInVsCode={
                            hasPendingReviewFixes(reviewDetail) ? () => openVsCodeForFile(null) : undefined
                          }
                          onOpenInNewTab={
                            hasPendingReviewFixes(reviewDetail)
                              ? (finding) => openWebVsCodeTab(reviewDetail.id, finding?.filePath || null)
                              : undefined
                          }
                        />
                      )}

                      {reportSubTab === 'vscode_fixes' && activeRepo && (
                        <WebVsCodeReviewPanel
                          review={reviewDetail}
                          repository={activeRepo}
                          focusFilePath={vsCodeFocusFile}
                          onSuggestionsUpdated={(updated) => {
                            setReviewDetail((prev) =>
                              prev ? { ...prev, suggestions: updated } : prev
                            );
                          }}
                          onCommitted={() => {
                            void loadReviewDetail(reviewDetail.id, { silent: true });
                            void loadOverview(activeRepo.id, { silent: true });
                            onRefresh();
                          }}
                        />
                      )}

                      {reportSubTab === 'diff' && (
                        <DiffFilesViewer
                          diffFiles={reviewDetail.diffFiles}
                          emptyMessage="No textual file diffs available."
                        />
                      )}

                      {reportSubTab === 'major' && (
                        <MajorChangesPanel majorChanges={reviewDetail.majorChanges} />
                      )}

                      {reportSubTab === 'commits' && (
                        <div className="space-y-2">
                          {reviewDetail.commits.length === 0 ? (
                            <div className="py-10 text-center text-sm text-slate-400">
                              No commits ahead between these branches.
                            </div>
                          ) : (
                            reviewDetail.commits.map((c) => (
                              <div
                                key={c.sha}
                                className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="font-mono text-indigo-300 shrink-0">
                                    {c.sha.slice(0, 7)}
                                  </span>
                                  <span className="text-slate-100 font-medium truncate">
                                    {c.message.split('\n')[0]}
                                  </span>
                                </div>
                                <div className="text-slate-400 shrink-0">
                                  {c.author} • {formatRelativeTime(c.committedAt)}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}

                      {reportSubTab === 'slack' && (
                        <div className="space-y-3">
                          {reviewDetail.slackLogs.length === 0 ? (
                            <div className="py-10 text-center text-sm text-slate-400">
                              No Slack notifications logged for this review yet.
                            </div>
                          ) : (
                            reviewDetail.slackLogs.map((log) => (
                              <div
                                key={log.id}
                                className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-xs"
                              >
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-2">
                                    <SlackStatusBadge status={log.status} />
                                    <span className="font-mono text-slate-300">
                                      {log.channel}
                                    </span>
                                    <span className="text-slate-500 uppercase">
                                      {log.deliveryMethod}
                                    </span>
                                  </div>
                                  <span className="text-slate-500">
                                    {new Date(log.sentAt).toLocaleString()}
                                  </span>
                                </div>
                                {log.errorMessage && (
                                  <div className="text-rose-300">{log.errorMessage}</div>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Shared filter bar for Topics Ledger & All Findings */}
          {(pastSubView === 'topics' || pastSubView === 'findings') && (
            <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search file, rule, title, SHA..."
                    className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 w-56"
                  />
                </div>

                {pastSubView === 'topics' && (
                  <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                    {(['all', 'open', 'resolved'] as const).map((status) => (
                      <button
                        key={status}
                        type="button"
                        onClick={() => setTopicStatusFilter(status)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold capitalize ${
                          topicStatusFilter === status
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {status === 'resolved' ? 'Actually Fixed' : status}
                      </button>
                    ))}
                  </div>
                )}

                <select
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value as 'all' | SeverityLevel)}
                  className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
                >
                  <option value="all">All Severities</option>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>

                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
                >
                  <option value="all">All Categories</option>
                  {availableCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {formatCategoryLabel(cat)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="text-xs text-slate-400">
                Showing{' '}
                <strong className="text-slate-200">
                  {pastSubView === 'topics' ? filteredTopics.length : filteredAllFindings.length}
                </strong>{' '}
                item(s)
              </div>
            </div>
          )}

          {/* SUB-VIEW 2: OPEN VS ACTUALLY FIXED TOPICS LEDGER */}
          {pastSubView === 'topics' && (
            <div className="space-y-3">
              {filteredTopics.length === 0 ? (
                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-12 text-center space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-400/80 mx-auto" />
                  <div className="text-sm font-semibold text-slate-100">
                    No tracked issue topics match your filter
                  </div>
                  <p className="text-xs text-slate-400">
                    Run a check or switch filters to inspect open or fixed issues for this repository.
                  </p>
                </div>
              ) : (
                filteredTopics.map((topic) => (
                  <div
                    key={topic.id}
                    className={`rounded-xl border p-4 space-y-3 transition-colors ${
                      topic.status === 'resolved'
                        ? 'bg-emerald-950/15 border-emerald-500/30'
                        : 'bg-slate-900/80 border-slate-800'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <SeverityBadge severity={topic.severity} />
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase ${
                              topic.status === 'resolved'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            }`}
                          >
                            {topic.status === 'resolved' ? 'Actually Fixed' : 'Open Issue'}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px]">
                            {formatCategoryLabel(topic.category)}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {topic.ruleId}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-slate-300">
                            Seen {topic.occurrencesCount}x
                          </span>
                        </div>

                        <h3 className="text-sm font-bold text-slate-100">{topic.title}</h3>

                        <div className="text-xs font-mono text-sky-300 break-all">
                          {topic.filePath}
                          {topic.lineNumber ? `:${topic.lineNumber}` : ''}
                        </div>
                      </div>

                      <div className="text-[11px] text-slate-400 shrink-0 space-y-1 lg:text-right">
                        <div>
                          Scope: <span className="font-mono text-slate-200">{topic.scopeKey}</span>
                        </div>
                        <div>
                          Raised at:{' '}
                          <span className="font-mono text-rose-300">
                            {topic.firstCommitSha.slice(0, 7)}
                          </span>{' '}
                          • Last seen:{' '}
                          <span className="font-mono text-slate-200">
                            {topic.lastCommitSha.slice(0, 7)}
                          </span>
                        </div>
                        {topic.resolvedCommitSha && (
                          <div className="text-emerald-300 font-semibold">
                            Fixed in commit{' '}
                            <span className="font-mono">
                              {topic.resolvedCommitSha.slice(0, 7)}
                            </span>{' '}
                            ({formatRelativeTime(topic.resolvedAt)})
                          </div>
                        )}
                        <div className="text-slate-500">
                          Updated {formatRelativeTime(topic.updatedAt)}
                        </div>
                      </div>
                    </div>

                    {topic.recommendation && (
                      <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800/90 text-xs text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-indigo-300">
                            {topic.status === 'resolved' ? 'Fix Applied: ' : 'Recommended Fix: '}
                          </span>
                          {topic.recommendation}
                        </div>
                        {topic.status === 'open' && (
                          <button
                            type="button"
                            disabled={resolvingTopicId === topic.id}
                            onClick={() => void handleResolveTopic(topic)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold shrink-0 transition-colors"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {resolvingTopicId === topic.id ? 'Solving...' : 'Mark Solved'}
                          </button>
                        )}
                      </div>
                    )}
                    {!topic.recommendation && topic.status === 'open' && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={resolvingTopicId === topic.id}
                          onClick={() => void handleResolveTopic(topic)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {resolvingTopicId === topic.id ? 'Solving...' : 'Mark Solved'}
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* SUB-VIEW 3: ALL HISTORICAL FINDINGS */}
          {pastSubView === 'findings' && (
            <div className="space-y-3">
              {filteredAllFindings.length === 0 ? (
                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-12 text-center text-sm text-slate-400">
                  No findings match the selected filters for this repository.
                </div>
              ) : (
                filteredAllFindings.map((finding) => (
                  <div
                    key={finding.id}
                    className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <SeverityBadge severity={finding.severity} />
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 text-[11px]">
                            {formatCategoryLabel(finding.category)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] uppercase text-indigo-300">
                            {finding.source === 'ai_llm' ? 'AI LLM' : 'Static Engine'}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {finding.ruleId}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-100">{finding.title}</h3>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span className="font-mono text-sky-300 break-all">
                            {finding.filePath}
                            {finding.lineNumber ? `:${finding.lineNumber}` : ''}
                          </span>
                          <span>•</span>
                          <span className="font-mono text-indigo-300">
                            {finding.commitSha.slice(0, 7)}
                          </span>
                          <span>•</span>
                          <span className="font-mono">{finding.branch}</span>
                          <span>•</span>
                          <span>{formatRelativeTime(finding.createdAt)}</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          onSelectReview(finding.reviewId);
                          setPastSubView('checks');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-indigo-600 border border-slate-700 text-xs font-medium text-slate-200 hover:text-white transition-colors shrink-0"
                      >
                        Open Review Log
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">
                      {finding.description}
                    </p>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-lg bg-rose-950/20 border border-rose-500/20 text-rose-200">
                        <span className="font-semibold block text-[11px] uppercase tracking-wider text-rose-300 mb-1">
                          Production Impact
                        </span>
                        {finding.productionImpact}
                      </div>
                      <div className="p-3 rounded-lg bg-emerald-950/20 border border-emerald-500/20 text-emerald-200">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-semibold text-[11px] uppercase tracking-wider text-emerald-300">
                            Recommended Fix
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPastSubView('checks');
                                onSelectReview(finding.reviewId);
                                openVsCodeForFile(finding.filePath);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-600/20 hover:bg-sky-600 text-sky-200 hover:text-white border border-sky-500/40 text-[10px] font-semibold"
                            >
                              <Code2 className="w-3 h-3" />
                              Inline VS Code
                            </button>
                            <button
                              type="button"
                              onClick={() => openWebVsCodeTab(finding.reviewId, finding.filePath)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold"
                            >
                              <ExternalLink className="w-3 h-3" />
                              VS Code (New Tab)
                            </button>
                          </div>
                        </div>
                        {finding.recommendation}
                      </div>
                    </div>

                    {finding.codeSnippet && (
                      <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap">
                        {finding.codeSnippet}
                      </pre>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* WORKSPACE B: CHECK OTHER BRANCHES & TWO-BRANCH COMPARE               */}
      {/* ===================================================================== */}
      {workspaceSection === 'check_branches' && activeRepo && (
        <div className="space-y-5">
          {/* 1. Check Latest Commit on Any Single Branch */}
          {!(activeRepo.provider === 'local' && !activeRepo.localHasGit) && (
            <div className="bg-slate-900/75 border border-emerald-500/30 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
                    <GitBranch className="w-4 h-4 text-emerald-400" />
                    Check Latest Commit on a Single Branch
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Pick any branch to inspect its latest commit without changing your repository&apos;s main tracked branch.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                    {loadingBranches
                      ? 'Loading branches...'
                      : `${repoBranches.length} branch(es)`}
                  </span>
                  <button
                    type="button"
                    disabled={loadingBranches}
                    onClick={() => {
                      setLoadingBranches(true);
                      api
                        .fetchBranches(activeRepo.id)
                        .then((res) => setRepoBranches(res.branches))
                        .catch(() => {})
                        .finally(() => setLoadingBranches(false));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-xs text-slate-300 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loadingBranches ? 'animate-spin' : ''}`}
                    />
                    Refresh
                  </button>
                </div>
              </div>

              {/* Clickable Branch Quick-Pick Chips */}
              {repoBranches.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-400 mr-1">
                    Quick Pick:
                  </span>
                  {repoBranches.slice(0, 14).map((b) => {
                    const isSelected = targetSingleBranch === b;
                    const isDefault = b === activeRepo.activeBranch;
                    const reviewedSha = reviewedBranchShaMap.get(b);
                    return (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setTargetSingleBranch(b)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono border transition-colors ${
                          isSelected
                            ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200 font-semibold'
                            : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        <GitBranch className="w-3 h-3 shrink-0" />
                        <span>{b}</span>
                        {isDefault && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-sans font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                            Default
                          </span>
                        )}
                        {reviewedSha && (
                          <span
                            title={`Reviewed at commit ${reviewedSha.slice(0, 7)}`}
                            className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-7 space-y-1">
                  <label className="block text-xs font-medium text-slate-300">
                    Target Branch
                  </label>
                  {repoBranches.length > 0 ? (
                    <select
                      value={targetSingleBranch}
                      onChange={(e) => setTargetSingleBranch(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-500"
                    >
                      {repoBranches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                          {reviewedBranchShaMap.has(b)
                            ? ` (reviewed @ ${reviewedBranchShaMap.get(b)!.slice(0, 7)})`
                            : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={targetSingleBranch}
                      onChange={(e) => setTargetSingleBranch(e.target.value)}
                      placeholder="Enter branch name (e.g. develop)"
                      className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  )}
                </div>

                <div className="sm:col-span-5 flex sm:justify-end">
                  <button
                    type="button"
                    disabled={analyzing || !targetSingleBranch.trim()}
                    onClick={() =>
                      handleRunBranchCheck(targetSingleBranch, repoCheckSelection)
                    }
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {analyzing ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    {analyzing
                      ? 'Running Branch Check...'
                      : `Run Check on "${targetSingleBranch || 'branch'}"`}
                  </button>
                </div>
              </div>

              {targetSingleBranch && reviewedBranchShaMap.has(targetSingleBranch) && (
                <div className="text-[11px] text-amber-300/90">
                  Last reviewed at commit{' '}
                  <span className="font-mono font-semibold">
                    {reviewedBranchShaMap.get(targetSingleBranch)!.slice(0, 7)}
                  </span>
                  . Running check scans only if there is a newer commit, or opens the existing review.
                </div>
              )}
            </div>
          )}

          {/* 2. Compare Two Branches & Check Production Impact */}
          <BranchCompareView
            repositories={repositories}
            reviews={overview?.reviews || []}
            standards={standards}
            settings={settings}
            defaultMdFolderPath={settings?.defaultMdFolderPath}
            lockedRepository={activeRepo}
            sharedCheckSelection={repoCheckSelection}
            hideCheckOptionsBar
            onOpenOnboarding={onOpenOnboarding}
            onOpenAiSettings={onOpenAiSettings}
            onNavigateStandards={onNavigateStandards}
            onRefresh={() => {
              if (effectiveRepoId) loadOverview(effectiveRepoId);
              onRefresh();
            }}
          />
        </div>
      )}
    </div>
  );
}
