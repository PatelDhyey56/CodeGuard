import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BookOpenCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  FolderOpen,
  GitBranch,
  GitCompare,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlock,
  User,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { usePopup } from '../context/PopupContext';
import {
  CodingStandard,
  GitCredential,
  PendingPrivateRepoInvite,
  PublicSettings,
  Repository,
} from '../types';
import { ProviderBadge, ReviewStatusBadge, formatRelativeTime } from './Badges';
import {
  CheckOptionsBar,
  CheckSelectionState,
  createInitialCheckSelection,
  formatCheckSelectionSummary,
  resolveCheckPayload,
} from './CheckOptionsBar';
import { GitCredentialsPanel } from './GitCredentialsPanel';
import { RepoIssuesView, RepoWorkspaceSection } from './RepoIssuesView';
import { RepoOnboardingModal } from './RepoOnboardingModal';
import { ShareRepoModal } from './ShareRepoModal';
import { StatusBanner } from './StatusBanner';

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
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [globalCheckSelection, setGlobalCheckSelection] = useState<CheckSelectionState>(() =>
    createInitialCheckSelection(settings?.defaultMdFolderPath || '')
  );
  const [showAgentOptions, setShowAgentOptions] = useState(true);
  const [showAccessTokensPanel, setShowAccessTokensPanel] = useState(false);
  const [repoSearch, setRepoSearch] = useState('');
  const [repoFilter, setRepoFilter] = useState<'all' | 'github' | 'gitlab' | 'local' | 'shared'>(
    'all'
  );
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

  const sharedWithMeCount = useMemo(
    () => repositories.filter((r) => r.isOwner === false).length,
    [repositories]
  );

  async function handleReviewAllRepos() {
    setRunningBatchAll(true);
    setActionMsg(null);
    try {
      const checkPayload = resolveCheckPayload(globalCheckSelection);
      const res = await api.reviewAllReposWithStandards(checkPayload);
      setActionMsg({
        type: res.failedCount === 0 ? 'ok' : 'err',
        text: `Batch review finished: ${res.reviewedCount}/${res.totalRepos} repositories reviewed (${res.failedCount} failed).`,
      });
      onRefresh();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Batch review failed.',
      });
    } finally {
      setRunningBatchAll(false);
    }
  }

  async function handleAnalyzeNow(repo: Repository) {
    setAnalyzingRepoId(repo.id);
    setActionMsg(null);
    try {
      const checkPayload = resolveCheckPayload(globalCheckSelection);
      const { review } = await api.analyzeRepository(repo.id, checkPayload);
      setActionMsg({
        type: 'ok',
        text: review.issueLifecycle?.deduplicated
          ? `${repo.name}: ${review.issueLifecycle.message}`
          : review.issueLifecycle?.status === 'resolved'
            ? `${repo.name}: ${review.issueLifecycle.message}`
            : `Analyzed ${repo.name} commit ${review.commitSha.slice(0, 7)} — ${review.productionVerdict.replace(/_/g, ' ')}`,
      });
      onRefresh();
      onInspectReview(review.id);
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

  async function handleDelete(repo: Repository) {
    const confirmed = await popup.confirmPopup({
      title: 'Disconnect Repository?',
      tone: 'danger',
      message: `Are you sure you want to disconnect "${repo.name}" and delete its review history?`,
      detail: repo.url,
      confirmLabel: 'Yes, Disconnect',
      cancelLabel: 'No',
    });
    if (!confirmed) return;

    try {
      await api.deleteRepository(repo.id);
      setActionMsg({
        type: 'ok',
        text: `Disconnected "${repo.name}" and removed its review history.`,
      });
      onRefresh();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
    }
  }

  function copyWebhook(repo: Repository) {
    navigator.clipboard.writeText(repo.webhookUrl);
    setCopiedId(repo.id);
    setTimeout(() => setCopiedId(null), 2000);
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
        onNavigateStandards={onNavigateStandards}
        onRefresh={onRefresh}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/70 border border-slate-800 rounded-xl p-4">
        <div>
          <h1 className="text-xl font-bold text-white">Git Repository Management</h1>
          <p className="text-sm text-slate-400">
            Manage connected GitHub & GitLab repositories, read-only permissions, branch tracking, auto-reviews, and Slack triggers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowAccessTokensPanel((v) => !v)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
              showAccessTokensPanel
                ? 'bg-indigo-600/20 border-indigo-500 text-indigo-200'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 text-indigo-400" />
            Access Tokens &amp; Git Accounts ({gitCredentials.length})
            {showAccessTokensPanel ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            onClick={onOpenOnboarding}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            Connect Repository
          </button>
        </div>
      </div>

      {showAccessTokensPanel && (
        <div className="space-y-2">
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
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAgentOptions((v) => !v)}
                className="inline-flex items-center gap-2 text-xs font-semibold text-white hover:text-indigo-200"
              >
                <SlidersHorizontal className="w-4 h-4 text-indigo-400" />
                <span>Code Check Agent &amp; .md Rules</span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-normal bg-slate-950 border border-slate-800 text-slate-300">
                  {formatCheckSelectionSummary(globalCheckSelection, settings)}
                </span>
                {showAgentOptions ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>
              <span className="text-[11px] text-slate-400">
                • Applies to <strong className="text-slate-300">Review All Repos</strong> and every individual repo check below
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onNavigateStandards}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] text-indigo-300"
              >
                <BookOpenCheck className="w-3.5 h-3.5" />
                Manage .md ({standards.length})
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
                {runningBatchAll ? 'Reviewing All...' : 'Review All Repos'}
              </button>
            </div>
          </div>

          {showAgentOptions && (
            <div className="pt-3 border-t border-slate-800/80">
              <CheckOptionsBar
                compact
                standards={standards}
                settings={settings}
                value={globalCheckSelection}
                onChange={setGlobalCheckSelection}
                onStandardsUpdated={onRefresh}
                onError={(msg) => setActionMsg({ type: 'err', text: msg })}
              />
            </div>
          )}

          {/* Quick Search & Filter Row */}
          <div className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={repoSearch}
                onChange={(e) => setRepoSearch(e.target.value)}
                placeholder="Filter repositories by name, URL, branch, or @username..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5 self-start sm:self-auto">
              {(
                [
                  { id: 'all', label: `All (${repositories.length})` },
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
                  id: 'all' | 'github' | 'gitlab' | 'local' | 'shared';
                  label: string;
                }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRepoFilter(f.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    repoFilter === f.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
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
                      <span className="text-sm font-semibold text-white">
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
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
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
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 w-48"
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
        <div className="grid grid-cols-1 gap-4">
          {filteredRepositories.map((repo) => {
            const isRunning = analyzingRepoId === repo.id || repo.lastReviewStatus === 'running';
            const linkedCred =
              (repo.gitCredentialId &&
                gitCredentials.find((c) => c.id === repo.gitCredentialId)) ||
              (repo.gitUsername
                ? gitCredentials.find(
                    (c) =>
                      c.provider === repo.provider &&
                      c.gitUsername.toLowerCase() === repo.gitUsername!.toLowerCase()
                  )
                : undefined);
            return (
              <div
                key={repo.id}
                className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 min-w-0">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <h3 className="text-base font-bold text-white break-words">{repo.name}</h3>
                      <ProviderBadge provider={repo.provider} />
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-slate-800 text-slate-300 border border-slate-700">
                        {repo.visibility === 'private' ? (
                          <Lock className="w-3 h-3 text-amber-400" />
                        ) : (
                          <Unlock className="w-3 h-3 text-emerald-400" />
                        )}
                        {repo.visibility}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono bg-slate-950 text-indigo-300 border border-slate-800">
                        <GitBranch className="w-3 h-3" />
                        {repo.activeBranch}
                      </span>
                      {repo.provider === 'local' && (
                        <>
                          <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-slate-800 text-slate-200 border border-slate-700">
                            {repo.localHasGit ? 'Git-Backed' : 'Non-Git Snapshot'}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-slate-950 text-slate-300 border border-slate-700">
                            <Lock className="w-3 h-3 text-slate-400" />
                            Private (Local Only)
                          </span>
                        </>
                      )}
                      {repo.isOwner === false && (
                        <>
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-500/40">
                            <Users className="w-3 h-3 text-indigo-300" />
                            Shared With You • by {repo.ownerDisplayName || 'Owner'}
                            {repo.ownerUserCode ? ` (${repo.ownerUserCode})` : ''}
                          </span>
                          {repo.visibility === 'private' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              <ShieldCheck className="w-3 h-3" />
                              {repo.sharePermissionMethod === 'recipient_key_verified'
                                ? 'Private Access Verified'
                                : 'Private Permission Granted'}
                            </span>
                          )}
                        </>
                      )}
                      {repo.lastReviewStatus !== 'never' && (
                        <ReviewStatusBadge status={repo.lastReviewStatus} />
                      )}
                      {typeof repo.activeOpenIssuesCount === 'number' &&
                        repo.activeOpenIssuesCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setInitialRepoSection('past_logs');
                              onOpenRepoIssues(repo.id, null);
                            }}
                            title="Open Past Raised Logs & Fixed Issues"
                            className="px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors"
                          >
                            {repo.activeOpenIssuesCount} raised topic(s)
                          </button>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 min-w-0">
                      {repo.provider === 'local' ? (
                        <span className="inline-flex items-center gap-1 font-mono text-slate-300 break-all min-w-0">
                          <FolderOpen className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          {repo.url}
                        </span>
                      ) : (
                        <a
                          href={repo.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 hover:text-indigo-400 transition-colors break-all min-w-0"
                        >
                          {repo.url}
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                      <span className="hidden sm:inline">•</span>
                      <span className="inline-flex items-center gap-1 text-emerald-300/90 shrink-0">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        {repo.tokenScopeSummary || 'Read-Only'}
                      </span>
                      {(repo.gitUsername || linkedCred?.gitUsername) && (
                        <>
                          <span className="hidden sm:inline">•</span>
                          <span className="inline-flex items-center gap-1 text-indigo-300 font-mono shrink-0">
                            <User className="w-3 h-3 shrink-0" />@
                            {repo.gitUsername || linkedCred?.gitUsername}
                          </span>
                        </>
                      )}
                      {linkedCred?.hasToken && linkedCred.maskedToken && (
                        <>
                          <span className="hidden sm:inline">•</span>
                          <span className="inline-flex items-center gap-1 text-slate-300 font-mono shrink-0">
                            <KeyRound className="w-3 h-3 text-emerald-400 shrink-0" />
                            {linkedCred.maskedToken}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setInitialRepoSection('past_logs');
                        onOpenRepoIssues(repo.id, null);
                      }}
                      title="Open past raised logs, previous code review checks, and fixed issues"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 text-xs font-semibold transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5 text-indigo-400" />
                      Past Logs &amp; Fixes
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInitialRepoSection('check_branches');
                        onOpenRepoIssues(repo.id, null);
                      }}
                      title="Check code reviews on other branches or compare two branches"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-emerald-600/20 border border-emerald-500/40 text-emerald-200 text-xs font-semibold transition-colors"
                    >
                      <GitCompare className="w-3.5 h-3.5 text-emerald-400" />
                      {repo.provider === 'local' && !repo.localHasGit
                        ? 'Compare Folder'
                        : 'Check Other Branches'}
                    </button>
                    <button
                      onClick={() => handleAnalyzeNow(repo)}
                      disabled={isRunning}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      {isRunning ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      {isRunning
                        ? 'Analyzing...'
                        : repo.provider === 'local' && !repo.localHasGit
                        ? 'Scan Folder Changes'
                        : 'Analyze Latest Commit'}
                    </button>
                    {repo.provider !== 'local' && repo.isOwner !== false && (
                      <button
                        onClick={() => setShareModalRepoId(repo.id)}
                        title={
                          repo.visibility === 'private'
                            ? 'Private repo sharing requires access permission'
                            : 'Share public repository with another user via 10-character User ID'
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-200 text-xs font-medium transition-colors"
                      >
                        <Share2 className="w-3.5 h-3.5 text-indigo-400" />
                        {repo.visibility === 'private' ? 'Share (Private)' : 'Share'}
                        {(repo.sharedWith?.length || 0) > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-indigo-600/40 text-indigo-200">
                            {repo.sharedWith!.length}
                          </span>
                        )}
                      </button>
                    )}
                    {repo.isOwner !== false && (
                      <>
                        <button
                          onClick={() => setEditingRepo(repo)}
                          title={
                            repo.provider === 'local'
                              ? 'Update local folder path or settings'
                              : 'Edit repository settings'
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-slate-300" />
                          {repo.provider === 'local' ? 'Update Folder' : 'Edit'}
                        </button>
                        <button
                          onClick={() => handleDelete(repo)}
                          title="Disconnect repository"
                          className="p-2 rounded-lg bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Users With Shared Access (Visible to Sender/Owner) */}
                {repo.isOwner !== false &&
                  repo.provider !== 'local' &&
                  repo.sharedWith &&
                  repo.sharedWith.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-indigo-950/20 border border-indigo-500/25 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 font-semibold text-indigo-200 mr-1">
                          <Users className="w-3.5 h-3.5 text-indigo-400" />
                          Users With Access ({repo.sharedWith.length}):
                        </span>
                        {repo.sharedWith.map((share) => (
                          <span
                            key={share.id}
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border ${
                              share.accessStatus === 'pending_verification'
                                ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                                : 'bg-slate-900 border-slate-700 text-slate-200'
                            }`}
                          >
                            <span className="font-medium">{share.sharedWithDisplayName}</span>
                            <span className="text-slate-400 font-mono">
                              @{share.sharedWithUsername} ({share.sharedWithUserCode})
                            </span>
                            <span
                              className={`text-[10px] font-semibold ${
                                share.accessStatus === 'pending_verification'
                                  ? 'text-amber-300'
                                  : 'text-emerald-300'
                              }`}
                            >
                              •{' '}
                              {share.accessStatus === 'pending_verification'
                                ? 'Pending Verification'
                                : share.permissionMethod === 'recipient_key_verified'
                                ? 'Key Verified'
                                : share.permissionMethod === 'owner_granted'
                                ? 'Permitted'
                                : 'Active'}
                            </span>
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setShareModalRepoId(repo.id)}
                        className="text-indigo-300 hover:text-indigo-200 underline underline-offset-2 shrink-0"
                      >
                        Manage Access
                      </button>
                    </div>
                  )}

                {/* Controls & Metadata Footer */}
                <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="flex flex-wrap items-center gap-4 text-slate-400">
                    <span>
                      Reviews: <strong className="text-slate-200">{repo.totalReviews}</strong>
                    </span>
                    <span>
                      Critical:{' '}
                      <strong className={repo.openCriticalCount > 0 ? 'text-rose-400' : 'text-slate-200'}>
                        {repo.openCriticalCount}
                      </strong>
                    </span>
                    <span>
                      High:{' '}
                      <strong className={repo.openHighCount > 0 ? 'text-orange-400' : 'text-slate-200'}>
                        {repo.openHighCount}
                      </strong>
                    </span>
                    <span>
                      Last Commit:{' '}
                      <strong className="font-mono text-slate-200">
                        {repo.lastCheckedCommitSha ? repo.lastCheckedCommitSha.slice(0, 7) : '—'}
                      </strong>
                    </span>
                    <span>Last Run: {formatRelativeTime(repo.lastReviewAt)}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {repo.provider !== 'local' && (
                      <button
                        onClick={() => copyWebhook(repo)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-300"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedId === repo.id ? 'Webhook Copied!' : 'Copy Push Webhook'}
                      </button>
                    )}

                    <button
                      onClick={() => handleToggleAutoReview(repo)}
                      disabled={repo.isOwner === false}
                      title={
                        repo.isOwner === false
                          ? 'Only the repository owner can change Auto-Review settings'
                          : undefined
                      }
                      className={`px-2.5 py-1 rounded border font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                        repo.autoReviewEnabled
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                          : 'bg-slate-950 border-slate-800 text-slate-500'
                      }`}
                    >
                      Auto-Review: {repo.autoReviewEnabled ? 'ON' : 'OFF'}
                    </button>

                    <button
                      onClick={() => handleToggleSlack(repo)}
                      disabled={repo.isOwner === false}
                      title={
                        repo.isOwner === false
                          ? 'Only the repository owner can change Slack notification settings'
                          : undefined
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                        repo.slackEnabled
                          ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300'
                          : 'bg-slate-950 border-slate-800 text-slate-500'
                      }`}
                    >
                      <Bell className="w-3 h-3" />
                      Slack: {repo.slackEnabled ? repo.slackChannelOverride || 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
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
      />

      <ShareRepoModal
        repository={shareModalRepo}
        onClose={() => setShareModalRepoId(null)}
        onUpdated={onRefresh}
      />
    </div>
  );
}
