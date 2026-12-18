import { useEffect, useMemo, useState } from 'react';
import {
  BookOpenCheck,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { usePopup } from '../context/PopupContext';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  CodingStandard,
  GitCredential,
  PendingPrivateRepoInvite,
  PublicSettings,
  Repository,
} from '../types';
import { ProviderBadge } from './Badges';
import {
  CheckOptionsBar,
  CheckSelectionState,
  createInitialCheckSelection,
  formatCheckSelectionSummary,
  guardUserAiKeyForReview,
  resolveCheckPayload,
} from './CheckOptionsBar';
import { GitCredentialsPanel } from './GitCredentialsPanel';
import { RepoIssuesView, RepoWorkspaceSection } from './RepoIssuesView';
import { RepoOnboardingModal } from './RepoOnboardingModal';
import { RepositoryCard } from './RepositoryCard';
import { ShareRepoModal } from './ShareRepoModal';
import { StatusBanner, StatusBannerTone } from './StatusBanner';
import {
  hasUnfixedRaisedIssues,
  showUnfixedRaisedIssuesPopup,
} from '../utils/reviewLifecycleWarning';

interface RepositoriesViewProps {
  repositories: Repository[];
  pendingPrivateInvites?: PendingPrivateRepoInvite[];
  standards: CodingStandard[];
  settings: PublicSettings | null;
  gitCredentials?: GitCredential[];
  selectedIssuesRepoId: string | null;
  selectedReviewId: string | null;
  onOpenOnboarding: () => void;
  onOpenGitAccounts?: () => void;
  onOpenAiSettings?: () => void;
  onNavigateStandards: () => void;
  onOpenRepoIssues: (repositoryId: string, reviewId?: string | null) => void;
  onCloseRepoIssues: () => void;
  onSelectReview: (reviewId: string | null) => void;
  onRefresh: () => void;
  onInspectReview: (reviewId: string) => void;
}

export function RepositoriesView({
  repositories,
  pendingPrivateInvites = [],
  standards,
  settings,
  gitCredentials = [],
  selectedIssuesRepoId,
  selectedReviewId,
  onOpenOnboarding,
  onOpenGitAccounts,
  onOpenAiSettings,
  onNavigateStandards,
  onOpenRepoIssues,
  onCloseRepoIssues,
  onSelectReview,
  onRefresh,
  onInspectReview,
}: RepositoriesViewProps) {
  const popup = usePopup();
  const [analyzingRepoId, setAnalyzingRepoId] = useState<string | null>(null);
  const [initialRepoSection, setInitialRepoSection] =
    useState<RepoWorkspaceSection>('past_logs');
  const [editingRepo, setEditingRepo] = useState<Repository | null>(null);
  const [actionMsg, setActionMsg] = useState<{ type: StatusBannerTone; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [globalCheckSelection, setGlobalCheckSelection] = useState<CheckSelectionState>(() =>
    createInitialCheckSelection(settings?.defaultMdFolderPath || '')
  );
  const [showAgentOptions, setShowAgentOptions] = useState(false);
  const [showAccessTokensPanel, setShowAccessTokensPanel] = useState(false);
  const [repoSearch, setRepoSearch] = useState('');
  const [repoFilter, setRepoFilter] = useState<
    'all' | 'needs_fix' | 'github' | 'gitlab' | 'local' | 'shared'
  >('all');
  const [runningBatchAll, setRunningBatchAll] = useState(false);
  const [shareModalRepoId, setShareModalRepoId] = useState<string | null>(null);
  const [inviteCredentialIds, setInviteCredentialIds] = useState<Record<string, string>>({});
  const [inviteTokens, setInviteTokens] = useState<Record<string, string>>({});
  const [verifyingInviteId, setVerifyingInviteId] = useState<string | null>(null);
  const shareModalRepo =
    (shareModalRepoId && repositories.find((r) => r.id === shareModalRepoId)) || null;

  useEffect(() => {
    if (settings?.defaultMdFolderPath && !globalCheckSelection.mdFolderPath) {
      setGlobalCheckSelection((prev) => ({
        ...prev,
        mdFolderPath: settings.defaultMdFolderPath || '',
      }));
    }
  }, [settings?.defaultMdFolderPath, globalCheckSelection.mdFolderPath]);

  const filteredRepositories = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    return repositories.filter((repo) => {
      if (repoFilter === 'shared' && repo.isOwner !== false) return false;
      if (repoFilter === 'needs_fix' && (repo.activeOpenIssuesCount ?? 0) === 0) return false;
      if (
        (repoFilter === 'github' || repoFilter === 'gitlab' || repoFilter === 'local') &&
        repo.provider !== repoFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        repo.name.toLowerCase().includes(q) ||
        repo.url.toLowerCase().includes(q) ||
        repo.activeBranch.toLowerCase().includes(q) ||
        (repo.gitUsername || '').toLowerCase().includes(q) ||
        (repo.ownerDisplayName || '').toLowerCase().includes(q)
      );
    });
  }, [repositories, repoFilter, repoSearch]);

  const reposWithOpenIssuesCount = useMemo(
    () => repositories.filter((r) => (r.activeOpenIssuesCount ?? 0) > 0).length,
    [repositories]
  );

  const sharedWithMeCount = useMemo(
    () => repositories.filter((r) => r.isOwner === false).length,
    [repositories]
  );

  async function handleReviewAllRepos() {
    if (!guardUserAiKeyForReview(settings, popup, onOpenAiSettings)) return;
    setRunningBatchAll(true);
    setActionMsg(null);
    try {
      const checkPayload = resolveCheckPayload(globalCheckSelection);
      const res = await api.reviewAllReposWithStandards(checkPayload);
      const unfixedRepos = res.results.filter(
        (r) =>
          r.ok &&
          (r.openIssuesCount ?? 0) > 0 &&
          (r.deduplicated || r.lifecycleStatus === 'already_raised')
      );
      setActionMsg({
        type:
          res.failedCount > 0
            ? 'err'
            : unfixedRepos.length > 0
              ? 'warning'
              : 'ok',
        text:
          unfixedRepos.length > 0
            ? `Batch check finished: ${res.reviewedCount}/${res.totalRepos} checked (${unfixedRepos.length} still have unfixed raised issues — no duplicate logs created).`
            : `Batch review finished: ${res.reviewedCount}/${res.totalRepos} repositories reviewed (${res.failedCount} failed).`,
      });
      onRefresh();
      if (unfixedRepos.length > 0) {
        const repoListText = unfixedRepos
          .map((r) => `${r.repositoryName} (${r.openIssuesCount} open)`)
          .join(', ');
        popup.showToast({
          tone: 'warning',
          title: 'Some Repositories Still Have Raised Issues',
          message: `${unfixedRepos.length} repository check(s) already have unfixed open issues: ${repoListText}.`,
          detail:
            'Please fix those logged issues before checking again. No new duplicate review logs were created.',
          durationMs: 7000,
        });
      }
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Batch review failed.',
      });
    } finally {
      setRunningBatchAll(false);
    }
  }

  async function handlePullAndReview(repo: Repository) {
    if (!guardUserAiKeyForReview(settings, popup, onOpenAiSettings)) return;
    setAnalyzingRepoId(repo.id);
    setActionMsg(null);
    try {
      const checkPayload = resolveCheckPayload(globalCheckSelection);
      const { review } = await api.pullAndReviewRepository(repo.id, checkPayload);
      if (!review) {
        setActionMsg({ type: 'warning', text: `${repo.name}: Pull completed, but no review was returned.` });
      } else {
        setActionMsg({
          type: hasUnfixedRaisedIssues(review) ? 'warning' : 'ok',
          text: review.issueLifecycle?.deduplicated
            ? `${repo.name}: ${review.issueLifecycle.message}`
            : `${repo.name}: Pulled latest code and found ${review.issueLifecycle?.newTopics.length || 0} new issue(s).`,
        });
        if (hasUnfixedRaisedIssues(review)) {
          showUnfixedRaisedIssuesPopup({ popup, review, repoName: repo.name, onInspectIssues: () => onInspectReview(review.id) });
        } else {
          onInspectReview(review.id);
        }
      }
      onRefresh();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Pull and review failed.',
      });
    } finally {
      setAnalyzingRepoId(null);
    }
  }

  async function handleAnalyzeNow(repo: Repository) {
    if (!guardUserAiKeyForReview(settings, popup, onOpenAiSettings)) return;
    setAnalyzingRepoId(repo.id);
    setActionMsg(null);
    try {
      const checkPayload = resolveCheckPayload(globalCheckSelection);
      const { review } = await api.analyzeRepository(repo.id, checkPayload);
      const unfixedRaised = hasUnfixedRaisedIssues(review);
      setActionMsg({
        type: unfixedRaised ? 'warning' : 'ok',
        text: review.issueLifecycle?.deduplicated
          ? `${repo.name}: ${review.issueLifecycle.message}`
          : review.issueLifecycle?.status === 'resolved'
            ? `${repo.name}: ${review.issueLifecycle.message}`
            : unfixedRaised && review.issueLifecycle
              ? `${repo.name}: ${review.issueLifecycle.message}`
              : `Analyzed ${repo.name} commit ${review.commitSha.slice(0, 7)} — ${review.productionVerdict.replace(/_/g, ' ')}`,
      });
      onRefresh();
      if (unfixedRaised) {
        showUnfixedRaisedIssuesPopup({
          popup,
          review,
          repoName: repo.name,
          onInspectIssues: () => onInspectReview(review.id),
        });
      } else {
        onInspectReview(review.id);
      }
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Analysis failed.',
      });
      onRefresh();
    } finally {
      setAnalyzingRepoId(null);
    }
  }

  async function handleToggleAutoReview(repo: Repository) {
    try {
      await api.updateRepository(repo.id, {
        autoReviewEnabled: !repo.autoReviewEnabled,
      });
      onRefresh();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Update failed.',
      });
    }
  }

  async function handleToggleSlack(repo: Repository) {
    try {
      await api.updateRepository(repo.id, {
        slackEnabled: !repo.slackEnabled,
      });
      onRefresh();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Update failed.',
      });
    }
  }

  async function handleDelete(repo: Repository): Promise<boolean> {
    const confirmed = await popup.confirmPopup({
      title: 'Delete Connected Repository?',
      tone: 'danger',
      message: `Are you sure you want to delete "${repo.name}" and remove all of its code review logs?`,
      detail: repo.url,
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'Cancel',
    });
    if (!confirmed) return false;

    try {
      await api.deleteRepository(repo.id);
      setEditingRepo((curr) => (curr?.id === repo.id ? null : curr));
      setActionMsg({
        type: 'ok',
        text: `Deleted "${repo.name}" and removed its review history.`,
      });
      onRefresh();
      return true;
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
      return false;
    }
  }

  async function copyWebhook(repo: Repository) {
    const copied = await copyTextToClipboard(repo.webhookUrl);
    if (copied) {
      setCopiedId(repo.id);
      popup.showToast({
        tone: 'success',
        title: 'Webhook URL Copied',
        message: `Push webhook for "${repo.name}" copied to clipboard.`,
        durationMs: 3000,
      });
      setTimeout(() => setCopiedId(null), 2000);
    } else {
      popup.showToast({
        tone: 'warning',
        title: 'Copy Manually',
        message: `Clipboard permission blocked. Copy webhook URL manually: ${repo.webhookUrl}`,
        durationMs: 5000,
      });
    }
  }

  async function handleVerifyPrivateInvite(invite: PendingPrivateRepoInvite) {
    setVerifyingInviteId(invite.repositoryId);
    setActionMsg(null);
    try {
      const selectedCredId = inviteCredentialIds[invite.repositoryId] || '';
      const rawToken = (inviteTokens[invite.repositoryId] || '').trim();
      const res = await api.verifySharedRepoAccess(invite.repositoryId, {
        ...(rawToken ? { token: rawToken, saveCredential: true } : {}),
        ...(!rawToken && selectedCredId ? { credentialId: selectedCredId } : {}),
      });
      setActionMsg({
        type: 'ok',
        text: `Access verified! Private repository "${res.repository.name}" is now unlocked in your list.`,
      });
      setInviteTokens((prev) => {
        const next = { ...prev };
        delete next[invite.repositoryId];
        return next;
      });
      onRefresh();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to verify access permission for this private repository.',
      });
    } finally {
      setVerifyingInviteId(null);
    }
  }

  async function handleDeclineInvite(invite: PendingPrivateRepoInvite) {
    try {
      await api.declineSharedRepoInvite(invite.repositoryId);
      setActionMsg({
        type: 'ok',
        text: `Declined private repository invitation for "${invite.repositoryName}".`,
      });
      onRefresh();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to decline invite.',
      });
    }
  }

  if (selectedIssuesRepoId && repositories.some((r) => r.id === selectedIssuesRepoId)) {
    return (
      <RepoIssuesView
        repositories={repositories}
        selectedRepoId={selectedIssuesRepoId}
        selectedReviewId={selectedReviewId}
        initialSection={selectedReviewId ? 'past_logs' : initialRepoSection}
        standards={standards}
        settings={settings}
        onSelectRepo={(repoId) => onOpenRepoIssues(repoId, null)}
        onSelectReview={onSelectReview}
        onBack={onCloseRepoIssues}
        onOpenOnboarding={onOpenOnboarding}
        onOpenAiSettings={onOpenAiSettings}
        onNavigateStandards={onNavigateStandards}
        onRefresh={onRefresh}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/75 border border-slate-800 rounded-2xl p-5">
        <div>
          <h1 className="text-xl font-bold text-slate-100">My Repositories &amp; Folders</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Scan projects for issues, review logs &amp; fixes, compare branches or folders, and update settings in one place.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowAccessTokensPanel((v) => !v)}
            aria-expanded={showAccessTokensPanel}
            aria-controls="repository-access-panel"
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors ${
              showAccessTokensPanel
                ? 'bg-indigo-600/20 border-indigo-500 text-indigo-200'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 text-indigo-400" />
            Git accounts &amp; access ({gitCredentials.length})
            {showAccessTokensPanel ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            onClick={onOpenOnboarding}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold transition-colors shadow-sm shadow-indigo-950/50"
          >
            <Plus className="w-4 h-4" />
            Add Repo / Folder
          </button>
        </div>
      </div>

      {showAccessTokensPanel && (
        <div id="repository-access-panel" className="space-y-2">
          <p className="text-xs text-slate-400">
            Manage the GitHub and GitLab accounts used to access your repositories.
          </p>
          <GitCredentialsPanel
            compact
            credentials={gitCredentials}
            onRefresh={onRefresh}
            onOpenRepoIssues={(repoId) => onOpenRepoIssues(repoId, null)}
          />
          {onOpenGitAccounts && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onOpenGitAccounts}
                className="text-[11px] text-indigo-400 hover:underline"
              >
                Open full Git Accounts &amp; Polling Settings →
              </button>
            </div>
          )}
        </div>
      )}

      {repositories.length > 0 && (
        <div className="bg-slate-900/75 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowAgentOptions((v) => !v)}
                aria-expanded={showAgentOptions}
                aria-controls="repository-scan-settings"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-100 transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                <span>Scan settings:</span>
                <span className="font-normal text-indigo-200">
                  {formatCheckSelectionSummary(globalCheckSelection, settings)}
                </span>
                {showAgentOptions ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>
              <span className="text-[11px] text-slate-400">
                Choose which AI and coding rules to use for checks
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onNavigateStandards}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs text-indigo-300"
              >
                <BookOpenCheck className="w-3.5 h-3.5" />
                Coding standards ({standards.length})
              </button>
              <button
                type="button"
                onClick={handleReviewAllRepos}
                disabled={runningBatchAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {runningBatchAll ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {runningBatchAll ? 'Checking all repositories...' : 'Check all repositories'}
              </button>
            </div>
          </div>

          {showAgentOptions && (
            <div id="repository-scan-settings" className="pt-3 border-t border-slate-800/80">
              <CheckOptionsBar
                compact
                standards={standards}
                settings={settings}
                value={globalCheckSelection}
                onChange={setGlobalCheckSelection}
                onStandardsUpdated={onRefresh}
                onOpenAiSettings={onOpenAiSettings}
                onError={(msg) => setActionMsg({ type: 'err', text: msg })}
              />
            </div>
          )}

          {/* Search & Quick Status Filters */}
          <div className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1">
              <label htmlFor="repository-search" className="sr-only">
                Search repositories
              </label>
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
              <input
                id="repository-search"
                type="text"
                value={repoSearch}
                onChange={(e) => setRepoSearch(e.target.value)}
                placeholder="Search by repository, folder, branch, or owner..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div
              role="group"
              aria-label="Filter repositories"
              className="flex flex-wrap items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5 self-start sm:self-auto"
            >
              {(
                [
                  { id: 'all', label: `All (${repositories.length})` },
                  ...(reposWithOpenIssuesCount > 0
                    ? [{ id: 'needs_fix', label: `Needs Fix (${reposWithOpenIssuesCount})` }]
                    : []),
                  {
                    id: 'github',
                    label: `GitHub (${repositories.filter((r) => r.provider === 'github').length})`,
                  },
                  {
                    id: 'gitlab',
                    label: `GitLab (${repositories.filter((r) => r.provider === 'gitlab').length})`,
                  },
                  {
                    id: 'local',
                    label: `Local (${repositories.filter((r) => r.provider === 'local').length})`,
                  },
                  ...(sharedWithMeCount > 0
                    ? [{ id: 'shared', label: `Shared (${sharedWithMeCount})` }]
                    : []),
                ] as Array<{
                  id: 'all' | 'needs_fix' | 'github' | 'gitlab' | 'local' | 'shared';
                  label: string;
                }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRepoFilter(f.id)}
                  aria-pressed={repoFilter === f.id}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    repoFilter === f.id
                      ? f.id === 'needs_fix'
                        ? 'bg-amber-600 text-white'
                        : 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <StatusBanner
        type={actionMsg?.type || 'info'}
        message={actionMsg?.text}
        onDismiss={() => setActionMsg(null)}
      />

      {pendingPrivateInvites.length > 0 && (
        <div className="bg-amber-950/20 border border-amber-500/40 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
              <Lock className="w-4 h-4 text-amber-400" />
              Private Repository Invites Pending Access Verification ({pendingPrivateInvites.length})
            </div>
            <span className="text-[11px] text-amber-200/80">
              Private repositories stay hidden until you verify you have read access permission.
            </span>
          </div>

          <div className="space-y-2.5">
            {pendingPrivateInvites.map((invite) => {
              const matchingCreds = gitCredentials.filter((c) => c.provider === invite.provider);
              const isVerifying = verifyingInviteId === invite.repositoryId;
              return (
                <div
                  key={invite.shareId}
                  className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100">
                        {invite.repositoryName}
                      </span>
                      <ProviderBadge provider={invite.provider} />
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-500/15 text-indigo-200 border border-indigo-500/30">
                        <Users className="w-3 h-3 text-indigo-300" />
                        Shared by {invite.ownerDisplayName} ({invite.ownerUserCode})
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Private • Verification Required
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 break-all">{invite.url}</div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {matchingCreds.length > 0 && (
                      <select
                        value={inviteCredentialIds[invite.repositoryId] || ''}
                        onChange={(e) =>
                          setInviteCredentialIds((prev) => ({
                            ...prev,
                            [invite.repositoryId]: e.target.value,
                          }))
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                      >
                        <option value="">Auto-check my saved {invite.provider} keys</option>
                        {matchingCreds.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                            {c.gitUsername ? ` (@${c.gitUsername})` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="password"
                      value={inviteTokens[invite.repositoryId] || ''}
                      onChange={(e) =>
                        setInviteTokens((prev) => ({
                          ...prev,
                          [invite.repositoryId]: e.target.value,
                        }))
                      }
                      placeholder={`Or paste ${invite.provider} read PAT`}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 w-48"
                    />
                    <button
                      type="button"
                      disabled={isVerifying}
                      onClick={() => handleVerifyPrivateInvite(invite)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {isVerifying ? 'Verifying...' : 'Verify & Unlock'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeclineInvite(invite)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700 text-xs text-rose-300"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {repositories.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-12 text-center space-y-3">
          <p className="text-slate-300 font-medium">No repositories connected yet.</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Add a GitHub or GitLab repository (public or private with read-only OAuth/PAT) to start analyzing commits against parent commits.
          </p>
          <button
            onClick={onOpenOnboarding}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            Connect Your First Repository
          </button>
        </div>
      ) : filteredRepositories.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center space-y-2">
          <p className="text-sm text-slate-300 font-medium">
            No repositories match your current filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setRepoSearch('');
              setRepoFilter('all');
            }}
            className="text-xs text-indigo-400 hover:underline"
          >
            Clear search &amp; filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {filteredRepositories.map((repo) => (
            <RepositoryCard
              key={repo.id}
              repo={repo}
              isRunning={analyzingRepoId === repo.id || repo.lastReviewStatus === 'running'}
              copiedWebhookRepoId={copiedId}
              gitCredentials={gitCredentials}
              onAnalyzeNow={handleAnalyzeNow}
              onPullAndReview={handlePullAndReview}
              onOpenLogs={(repoId) => {
                setInitialRepoSection('past_logs');
                onOpenRepoIssues(repoId, null);
              }}
              onOpenCompare={(repoId) => {
                setInitialRepoSection('check_branches');
                onOpenRepoIssues(repoId, null);
              }}
              onOpenShare={(repoId) => setShareModalRepoId(repoId)}
              onOpenEdit={(target) => setEditingRepo(target)}
              onCopyWebhook={copyWebhook}
              onToggleAutoReview={handleToggleAutoReview}
              onToggleSlack={handleToggleSlack}
            />
          ))}
        </div>
      )}

      <RepoOnboardingModal
        open={Boolean(editingRepo)}
        settings={settings}
        gitCredentials={gitCredentials}
        editRepository={editingRepo}
        onClose={() => setEditingRepo(null)}
        onCreated={(reviewId) => {
          onRefresh();
          if (reviewId) onInspectReview(reviewId);
        }}
        onDelete={handleDelete}
      />

      <ShareRepoModal
        repository={shareModalRepo}
        onClose={() => setShareModalRepoId(null)}
        onUpdated={onRefresh}
      />
    </div>
  );
}
