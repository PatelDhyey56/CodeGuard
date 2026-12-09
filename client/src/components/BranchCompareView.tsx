import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bell,
  BookOpenCheck,
  Code2,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api/client';
import {
  CodeReviewDetail,
  CodeReviewListItem,
  CodingStandard,
  PublicSettings,
  Repository,
  SeverityLevel,
} from '../types';
import {
  ProviderBadge,
  SlackStatusBadge,
  VerdictBadge,
  formatRelativeTime,
} from './Badges';
import {
  CheckOptionsBar,
  CheckSelectionState,
  createInitialCheckSelection,
  resolveCheckPayload,
} from './CheckOptionsBar';
import { DiffFilesViewer } from './DiffFilesViewer';
import { FindingsList } from './FindingsList';
import { MajorChangesPanel } from './MajorChangesPanel';
import { RiskScoreBreakdownCard } from './RiskScoreBreakdownCard';
import { WebVsCodeReviewPanel } from './WebVsCodeReviewPanel';
import { openWebVsCodeTab } from '../utils/vscodeLauncher';

interface BranchCompareViewProps {
  repositories: Repository[];
  reviews: CodeReviewListItem[];
  standards: CodingStandard[];
  settings?: PublicSettings | null;
  defaultMdFolderPath?: string;
  initialRepoId?: string | null;
  lockedRepository?: Repository | null;
  onOpenOnboarding: () => void;
  onNavigateStandards: () => void;
  onRefresh: () => void;
}

export function BranchCompareView({
  repositories,
  reviews,
  standards,
  settings = null,
  defaultMdFolderPath = '',
  initialRepoId,
  lockedRepository,
  onOpenOnboarding,
  onNavigateStandards,
  onRefresh,
}: BranchCompareViewProps) {
  const [selectedRepoId, setSelectedRepoId] = useState<string>(
    () => lockedRepository?.id || initialRepoId || repositories[0]?.id || ''
  );
  const [branches, setBranches] = useState<string[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [branchError, setBranchError] = useState('');
  const [customMode, setCustomMode] = useState(false);

  const [baseBranch, setBaseBranch] = useState('');
  const [targetBranch, setTargetBranch] = useState('');
  const [slackNotifyMode, setSlackNotifyMode] = useState<'high_risk' | 'always' | 'none'>(
    'high_risk'
  );
  const [checkSelection, setCheckSelection] = useState<CheckSelectionState>(() =>
    createInitialCheckSelection(defaultMdFolderPath)
  );

  useEffect(() => {
    if (defaultMdFolderPath && !checkSelection.mdFolderPath) {
      setCheckSelection((prev) => ({
        ...prev,
        mdFolderPath: defaultMdFolderPath,
      }));
    }
  }, [defaultMdFolderPath, checkSelection.mdFolderPath]);

  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState('');
  const [result, setResult] = useState<CodeReviewDetail | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<
    'major' | 'findings' | 'vscode_fixes' | 'commits' | 'diff'
  >('major');
  const [vsCodeFocusFile, setVsCodeFocusFile] = useState<string | null>(null);
  const vsCodePanelRef = useRef<HTMLDivElement | null>(null);

  const openVsCodeForFile = useCallback((filePath?: string | null) => {
    setVsCodeFocusFile(filePath || null);
    setActiveSubTab('vscode_fixes');
    setTimeout(() => {
      vsCodePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }, []);
  const [severityFilter, setSeverityFilter] = useState<'all' | SeverityLevel>('all');
  const [sendingSlack, setSendingSlack] = useState(false);
  const [toast, setToast] = useState('');

  useEffect(() => {
    if (lockedRepository) {
      setSelectedRepoId(lockedRepository.id);
    } else if (initialRepoId && repositories.some((r) => r.id === initialRepoId)) {
      setSelectedRepoId(initialRepoId);
    } else if (!selectedRepoId && repositories.length > 0) {
      setSelectedRepoId(repositories[0].id);
    }
  }, [lockedRepository, initialRepoId, repositories, selectedRepoId]);

  const selectedRepo = useMemo(
    () =>
      lockedRepository ||
      repositories.find((r) => r.id === selectedRepoId) ||
      null,
    [lockedRepository, repositories, selectedRepoId]
  );

  const branchComparisons = useMemo(
    () =>
      reviews.filter(
        (r) =>
          r.reviewType === 'branch_diff' &&
          (!lockedRepository || r.repositoryId === lockedRepository.id)
      ),
    [reviews, lockedRepository]
  );

  const loadBranchesForRepo = useCallback(
    async (repo: Repository) => {
      setLoadingBranches(true);
      setBranchError('');
      try {
        if (repo.provider === 'local' && !repo.localHasGit) {
          setBranches([]);
          setBaseBranch('previous-snapshot');
          setTargetBranch('current-folder');
          setCustomMode(true);
          return;
        }
        const res = await api.fetchBranches(repo.id);
        const list = res.branches;
        setBranches(list);

        const preferredBase =
          list.find((b) => b === repo.defaultBranch) ||
          list.find((b) => b === 'main' || b === 'master') ||
          list[0] ||
          repo.defaultBranch;

        const preferredTarget =
          (repo.selectedBranch &&
            repo.selectedBranch !== preferredBase &&
            list.includes(repo.selectedBranch) &&
            repo.selectedBranch) ||
          list.find((b) => b !== preferredBase) ||
          '';

        setBaseBranch(preferredBase);
        setTargetBranch(preferredTarget);
      } catch (err) {
        setBranches([]);
        setBaseBranch(repo.defaultBranch || 'main');
        setTargetBranch(
          repo.selectedBranch && repo.selectedBranch !== repo.defaultBranch
            ? repo.selectedBranch
            : ''
        );
        setBranchError(
          err instanceof Error
            ? `${err.message} — You can still enter branch names manually.`
            : 'Could not fetch live branches.'
        );
        setCustomMode(true);
      } finally {
        setLoadingBranches(false);
      }
    },
    []
  );

  useEffect(() => {
    if (selectedRepo) {
      loadBranchesForRepo(selectedRepo);
      if (selectedRepo.isOwner === false) {
        setSlackNotifyMode('none');
      }
    } else {
      setBranches([]);
      setBaseBranch('');
      setTargetBranch('');
    }
  }, [selectedRepo, loadBranchesForRepo]);

  async function handleCompare() {
    if (!selectedRepo) return;
    setComparing(true);
    setCompareError('');
    setToast('');
    try {
      const checkPayload = resolveCheckPayload(checkSelection);
      const canNotifySlack = selectedRepo.isOwner !== false;
      const { review } = await api.compareBranches(selectedRepo.id, {
        baseBranch: baseBranch.trim(),
        targetBranch: targetBranch.trim(),
        sendSlack: canNotifySlack && slackNotifyMode === 'always',
        sendSlackIfHighRisk: canNotifySlack && slackNotifyMode === 'high_risk',
        ...checkPayload,
      });
      setResult(review);
      setActiveSubTab(
        (review.suggestions?.length || 0) > 0 || review.findings.length > 0
          ? 'vscode_fixes'
          : 'diff'
      );
      if (review.issueLifecycle?.deduplicated || review.issueLifecycle?.status === 'resolved') {
        setToast(review.issueLifecycle.message);
      } else if (
        review.issueLifecycle?.status === 'new_issues' &&
        review.issueLifecycle.alreadyRaisedTopics.length > 0
      ) {
        setToast(review.issueLifecycle.message);
      }
      onRefresh();
    } catch (err) {
      setCompareError(
        err instanceof Error ? err.message : 'Branch comparison failed.'
      );
    } finally {
      setComparing(false);
    }
  }

  async function handleLoadPastComparison(reviewId: string) {
    setCompareError('');
    setToast('');
    setComparing(true);
    try {
      const { review } = await api.getReviewDetail(reviewId);
      setResult(review);
      setActiveSubTab(
        (review.suggestions?.length || 0) > 0 || review.findings.length > 0
          ? 'vscode_fixes'
          : 'diff'
      );
    } catch (err) {
      setCompareError(
        err instanceof Error ? err.message : 'Failed to load branch comparison.'
      );
    } finally {
      setComparing(false);
    }
  }

  async function handleSendSlack() {
    if (!result) return;
    setSendingSlack(true);
    setToast('');
    try {
      const { slackLog } = await api.sendReviewToSlack(result.id);
      setToast(
        slackLog.status === 'delivered'
          ? `Branch comparison report sent to Slack (${slackLog.channel})`
          : `Slack status: ${slackLog.status} — ${slackLog.errorMessage || ''}`
      );
      const refreshed = await api.getReviewDetail(result.id);
      setResult(refreshed.review);
      onRefresh();
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to send Slack report.');
    } finally {
      setSendingSlack(false);
    }
  }

  function handleSwapBranches() {
    const prevBase = baseBranch;
    setBaseBranch(targetBranch);
    setTargetBranch(prevBase);
  }

  const filteredFindings = (result?.findings || []).filter((f) =>
    severityFilter === 'all' ? true : f.severity === severityFilter
  );

  if (repositories.length === 0) {
    return (
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-12 text-center space-y-3">
        <GitCompare className="w-10 h-10 text-indigo-400 mx-auto" />
        <h2 className="text-lg font-bold text-white">Branch-to-Branch Comparison</h2>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Connect a GitHub or GitLab repository first to compare any two branches and detect major production-impacting changes before merging or deploying.
        </p>
        <button
          onClick={onOpenOnboarding}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
        >
          <Plus className="w-4 h-4" />
          Connect Repository
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Selector Card */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-white flex items-center gap-2">
              <GitCompare className="w-5 h-5 text-indigo-400" />
              Two-Branch Diff & Production Impact Analyzer
            </h1>
            <p className="text-sm text-slate-400 mt-0.5">
              Compare any two branches (e.g., <span className="font-mono text-slate-300">main</span> vs{' '}
              <span className="font-mono text-slate-300">staging</span> or feature branch) to surface major changes that can affect production.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCustomMode((prev) => !prev)}
            className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-xs text-slate-300 shrink-0"
          >
            {customMode ? 'Use Branch Dropdowns' : 'Enter Custom Branch / Ref'}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          {/* Repository */}
          <div className="lg:col-span-4 space-y-1.5">
            <label className="text-xs font-medium text-slate-300">Repository</label>
            <div className="flex gap-2">
              {lockedRepository ? (
                <div className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white flex items-center justify-between gap-2">
                  <span className="font-semibold truncate">{lockedRepository.name}</span>
                  <ProviderBadge provider={lockedRepository.provider} />
                </div>
              ) : (
                <select
                  value={selectedRepoId}
                  onChange={(e) => setSelectedRepoId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
                >
                  {repositories.map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {repo.name} ({repo.provider})
                    </option>
                  ))}
                </select>
              )}
              {selectedRepo && (
                <button
                  type="button"
                  onClick={() => loadBranchesForRepo(selectedRepo)}
                  disabled={loadingBranches}
                  title="Refresh branch list"
                  className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-300 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loadingBranches ? 'animate-spin' : ''}`}
                  />
                </button>
              )}
            </div>
          </div>

          {/* Base Branch */}
          <div className="lg:col-span-3 space-y-1.5">
            <label className="text-xs font-medium text-slate-300">
              Base Branch (Production / Target)
            </label>
            {!customMode && branches.length > 0 ? (
              <select
                value={baseBranch}
                onChange={(e) => setBaseBranch(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-white focus:outline-none focus:border-indigo-500"
              >
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={baseBranch}
                onChange={(e) => setBaseBranch(e.target.value)}
                placeholder="e.g. main"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            )}
          </div>

          {/* Swap */}
          <div className="lg:col-span-1 flex justify-center">
            <button
              type="button"
              onClick={handleSwapBranches}
              title="Swap base and compare branches"
              className="p-2 rounded-lg bg-slate-950 border border-slate-800 hover:border-indigo-500/50 text-slate-300 hover:text-indigo-300 transition-colors"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
          </div>

          {/* Compare Branch */}
          <div className="lg:col-span-4 space-y-1.5">
            <label className="text-xs font-medium text-slate-300">
              Compare Branch (Incoming Changes)
            </label>
            {!customMode && branches.length > 0 ? (
              <select
                value={targetBranch}
                onChange={(e) => setTargetBranch(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="">Select branch to compare...</option>
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={targetBranch}
                onChange={(e) => setTargetBranch(e.target.value)}
                placeholder="e.g. staging or feature/payments"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            )}
          </div>
        </div>

        {branchError && (
          <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/30 text-xs text-amber-200">
            {branchError}
          </div>
        )}

        {/* Coding Standards (.md) & AI Check Model Selection */}
        <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <BookOpenCheck className="w-4 h-4 text-indigo-400" />
              AI Check Model &amp; Coding Standards (.md Guidelines)
            </div>
            <button
              type="button"
              onClick={onNavigateStandards}
              className="text-[11px] text-indigo-400 hover:underline"
            >
              Manage / Upload .md Files ({standards.length})
            </button>
          </div>

          <CheckOptionsBar
            standards={standards}
            settings={settings}
            value={checkSelection}
            onChange={setCheckSelection}
            onStandardsUpdated={onRefresh}
            onError={(errMsg) => setCompareError(errMsg)}
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <Bell className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span>Slack Alert:</span>
            {selectedRepo?.isOwner === false ? (
              <span className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-400">
                Notify config &amp; alerts managed by repository creator
              </span>
            ) : (
              <select
                value={slackNotifyMode}
                onChange={(e) =>
                  setSlackNotifyMode(e.target.value as 'high_risk' | 'always' | 'none')
                }
                className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="high_risk">Auto-Send if Risk is High (Recommended)</option>
                <option value="always">Always Send Report to Slack</option>
                <option value="none">Manual Only (Do Not Auto-Send)</option>
              </select>
            )}
          </div>

          <button
            type="button"
            onClick={handleCompare}
            disabled={
              comparing ||
              !selectedRepo ||
              !baseBranch.trim() ||
              !targetBranch.trim() ||
              baseBranch.trim() === targetBranch.trim()
            }
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
          >
            {comparing ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4" />
            )}
            {comparing
              ? 'Comparing Branches & Analyzing Risks...'
              : 'Compare Branches & Check Production Impact'}
          </button>
        </div>

        {compareError && (
          <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-xs text-rose-300">
            {compareError}
          </div>
        )}

        {toast && (
          <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-500/40 text-xs text-indigo-200">
            {toast}
          </div>
        )}
      </div>

      {/* Active Comparison Result */}
      {result && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-white">{result.repositoryName}</h2>
                <ProviderBadge provider={result.provider} />
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono bg-indigo-950/60 text-indigo-300 border border-indigo-500/30">
                  <GitBranch className="w-3 h-3" />
                  {result.baseBranch} → {result.targetBranch}
                </span>
                <SlackStatusBadge status={result.slackStatus} />
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                <span>
                  <strong className="text-slate-200">{result.commitsCount}</strong> commit(s)
                </span>
                <span>•</span>
                <span>
                  <strong className="text-slate-200">{result.filesChangedCount}</strong> file(s) changed
                </span>
                <span>•</span>
                <span>
                  <span className="text-emerald-400">+{result.additions}</span> /{' '}
                  <span className="text-rose-400">-{result.deletions}</span>
                </span>
                {result.compareUrl && (
                  <>
                    <span>•</span>
                    <a
                      href={result.compareUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-indigo-400 hover:underline"
                    >
                      Open in {result.provider === 'github' ? 'GitHub' : 'GitLab'}{' '}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(result.findings.length > 0 || (result.suggestions?.length || 0) > 0) && (
                <>
                  <button
                    type="button"
                    onClick={() => openWebVsCodeTab(result.id, vsCodeFocusFile)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white"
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
              {selectedRepo?.isOwner !== false && (
                <button
                  type="button"
                  onClick={handleSendSlack}
                  disabled={sendingSlack}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5 text-indigo-400" />
                  {sendingSlack ? 'Sending...' : 'Send Report to Slack'}
                </button>
              )}
            </div>
          </div>

          {/* Verdict & Risk Banner */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 bg-slate-950/70 border border-slate-800 rounded-xl p-4">
            <div className="lg:col-span-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <VerdictBadge verdict={result.productionVerdict} />
                <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                  Major Risk Areas:{' '}
                  <strong className="text-white">{result.majorChanges.length}</strong>
                </span>
                <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                  Engine: <strong className="uppercase">{result.analyzerEngine}</strong>
                </span>
                {result.appliedStandards && result.appliedStandards.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
                    <BookOpenCheck className="w-3.5 h-3.5" />
                    Standards:{' '}
                    {result.appliedStandards.map((s) => s.fileName).join(', ')}
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold text-white">{result.commitMessage}</p>
              <p className="text-xs text-slate-300 leading-relaxed">{result.summary}</p>
            </div>

            <div className="flex flex-col items-center justify-center bg-slate-900 border border-slate-800 rounded-xl p-3">
              <span className="text-[11px] uppercase tracking-wider text-slate-400">
                Production Risk Score
              </span>
              <div
                className={`text-3xl font-extrabold mt-1 ${
                  result.riskScore >= (result.riskBreakdown?.blockThreshold ?? 70)
                    ? 'text-rose-400'
                    : result.riskScore >= (result.riskBreakdown?.reviewThreshold ?? 25)
                    ? 'text-amber-300'
                    : 'text-emerald-400'
                }`}
              >
                {result.riskScore}
                <span className="text-sm font-normal text-slate-500">/100</span>
              </div>
              <div className="flex items-center gap-2 text-[11px] mt-2 text-slate-400">
                <span className="text-rose-400">{result.criticalCount}C</span>
                <span className="text-orange-400">{result.highCount}H</span>
                <span className="text-amber-300">{result.mediumCount}M</span>
                <span className="text-sky-300">{result.lowCount}L</span>
              </div>
            </div>
          </div>

          <RiskScoreBreakdownCard
            breakdown={result.riskBreakdown}
            riskScore={result.riskScore}
          />

          {/* Sub-tabs (1: VS Code, 2: File Diffs, 3: Commits, 4: Major Changes, Last: Line-Level Findings) */}
          <div
            ref={vsCodePanelRef}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveSubTab('vscode_fixes')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  activeSubTab === 'vscode_fixes'
                    ? 'bg-sky-600 text-white'
                    : 'text-sky-300 hover:text-white bg-sky-500/10 border border-sky-500/30'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                Web VS Code Fixes ({result.suggestions?.length || result.findings.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('diff')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  activeSubTab === 'diff'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                File Diffs ({result.diffFiles.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('commits')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  activeSubTab === 'commits'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <GitCommitHorizontal className="w-3.5 h-3.5" />
                Commits ({result.commits.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('major')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  activeSubTab === 'major'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Major Production Changes ({result.majorChanges.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('findings')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  activeSubTab === 'findings'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                Line-Level Findings ({result.findings.length})
              </button>
            </div>

            {activeSubTab === 'findings' && (
              <div className="flex items-center gap-1">
                {(['all', 'critical', 'high', 'medium', 'low'] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium capitalize ${
                      severityFilter === sev
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeSubTab === 'major' && (
            <MajorChangesPanel majorChanges={result.majorChanges} />
          )}

          {activeSubTab === 'findings' && (
            <FindingsList
              findings={filteredFindings}
              emptyMessage="No line-level risk findings detected between these branches."
              onOpenInVsCode={(finding) => openVsCodeForFile(finding.filePath)}
              onOpenAllInVsCode={() => openVsCodeForFile(null)}
              onOpenInNewTab={(finding) =>
                openWebVsCodeTab(result.id, finding?.filePath || null)
              }
            />
          )}

          {activeSubTab === 'vscode_fixes' && selectedRepo && (
            <WebVsCodeReviewPanel
              review={result}
              repository={selectedRepo}
              focusFilePath={vsCodeFocusFile}
              onSuggestionsUpdated={(updated) => {
                setResult((prev) => (prev ? { ...prev, suggestions: updated } : prev));
              }}
              onCommitted={() => {
                onRefresh();
              }}
            />
          )}

          {activeSubTab === 'commits' && (
            <div className="space-y-2">
              {result.commits.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No commits ahead on "{result.targetBranch}" compared to "{result.baseBranch}".
                </div>
              ) : (
                result.commits.map((c) => (
                  <div
                    key={c.sha}
                    className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono text-indigo-300 shrink-0">
                        {c.sha.slice(0, 7)}
                      </span>
                      <span className="text-white font-medium truncate">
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

          {activeSubTab === 'diff' && (
            <DiffFilesViewer
              diffFiles={result.diffFiles}
              emptyMessage="No file differences found between these two branches."
            />
          )}
        </div>
      )}

      {/* Past Branch Comparisons */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">Recent Branch Comparisons</h3>
          <span className="text-xs text-slate-400">
            {branchComparisons.length} comparison(s)
          </span>
        </div>

        {branchComparisons.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No two-branch comparisons run yet. Select two branches above to analyze production impact.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {branchComparisons.slice(0, 12).map((rev) => (
              <button
                key={rev.id}
                type="button"
                onClick={() => handleLoadPastComparison(rev.id)}
                className="w-full px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-white">
                      {rev.repositoryName}
                    </span>
                    <ProviderBadge provider={rev.provider} />
                    <span className="font-mono text-indigo-300">
                      {rev.baseBranch} → {rev.targetBranch}
                    </span>
                    <span className="text-slate-400">
                      ({rev.commitsCount} commits • {rev.filesChangedCount} files)
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {rev.majorChangesCount} major area(s) • {rev.criticalCount}C /{' '}
                    {rev.highCount}H / {rev.mediumCount}M / {rev.lowCount}L •{' '}
                    {formatRelativeTime(rev.createdAt)}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <VerdictBadge verdict={rev.productionVerdict} />
                  <span className="text-xs font-bold text-slate-200">
                    {rev.riskScore}/100
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
