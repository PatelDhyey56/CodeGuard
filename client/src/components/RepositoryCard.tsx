import {
  Bell,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  FolderOpen,
  GitBranch,
  GitCompare,
  GitPullRequest,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  Share2,
  ShieldCheck,
  Unlock,
  User,
  Users,
  Wrench,
} from 'lucide-react';
import { GitCredential, Repository } from '../types';
import { GitProviderAppIcon } from './AppIcons';
import { ProviderBadge, ReviewStatusBadge, formatRelativeTime } from './Badges';

interface RepositoryCardProps {
  repo: Repository;
  isRunning: boolean;
  copiedWebhookRepoId: string | null;
  gitCredentials: GitCredential[];
  onAnalyzeNow: (repo: Repository) => void;
  onPullAndReview?: (repo: Repository) => void;
  onOpenLogs: (repoId: string) => void;
  onOpenCompare: (repoId: string) => void;
  onOpenShare: (repoId: string) => void;
  onOpenEdit: (repo: Repository) => void;
  onCopyWebhook: (repo: Repository) => void;
  onToggleAutoReview: (repo: Repository) => void;
  onToggleSlack: (repo: Repository) => void;
}

/**
 * Renders a single repository / local project summary card with health stats
 * and direct actions for scanning, viewing logs & fixes, comparing branches, and editing.
 */
export function RepositoryCard({
  repo,
  isRunning,
  copiedWebhookRepoId,
  gitCredentials,
  onAnalyzeNow,
  onPullAndReview,
  onOpenLogs,
  onOpenCompare,
  onOpenShare,
  onOpenEdit,
  onCopyWebhook,
  onToggleAutoReview,
  onToggleSlack,
}: RepositoryCardProps) {
  const openIssuesCount = repo.activeOpenIssuesCount ?? 0;
  const linkedCred =
    (repo.gitCredentialId && gitCredentials.find((c) => c.id === repo.gitCredentialId)) ||
    (repo.gitUsername
      ? gitCredentials.find(
          (c) =>
            c.provider === repo.provider &&
            c.gitUsername.toLowerCase() === repo.gitUsername!.toLowerCase()
        )
      : undefined);

  const isLocalFolder = repo.provider === 'local';
  const isNonGitLocal = isLocalFolder && !repo.localHasGit;

  return (
    <div className="bg-slate-900/75 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-colors cg-card">
      {/* Header: Icon, Name, Badges, URL & Edit/Share Controls */}
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
              isLocalFolder
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300'
            }`}
          >
            <GitProviderAppIcon provider={repo.provider} className="w-5 h-5" />
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h3 className="text-base font-bold text-slate-100 break-words">{repo.name}</h3>
              <ProviderBadge provider={repo.provider} />
              {repo.lastReviewStatus !== 'never' && (
                <ReviewStatusBadge status={repo.lastReviewStatus} />
              )}
              {repo.isOwner === false && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-500/40">
                  <Users className="w-3 h-3 text-indigo-300" />
                  Shared by {repo.ownerDisplayName || 'Owner'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400 min-w-0">
              {isLocalFolder ? (
                <span className="font-mono text-slate-300 break-all">{repo.url}</span>
              ) : (
                <a
                  href={repo.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 hover:text-indigo-400 transition-colors break-all"
                >
                  {repo.url}
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              )}
              <span>•</span>
              <span className="inline-flex items-center gap-1 font-mono text-indigo-300">
                <GitBranch className="w-3 h-3" />
                {repo.activeBranch}
              </span>
              <span>•</span>
              <span className="inline-flex items-center gap-1">
                {repo.visibility === 'private' ? (
                  <Lock className="w-3 h-3 text-amber-400" />
                ) : (
                  <Unlock className="w-3 h-3 text-emerald-400" />
                )}
                {isLocalFolder ? (repo.localHasGit ? 'Local Git' : 'Local Folder') : repo.visibility}
              </span>
              {(repo.gitUsername || linkedCred?.gitUsername) && (
                <>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1 text-indigo-300 font-mono">
                    <User className="w-3 h-3" />@{repo.gitUsername || linkedCred?.gitUsername}
                  </span>
                </>
              )}
              {linkedCred?.hasToken && linkedCred.maskedToken && (
                <>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1 text-slate-300 font-mono">
                    <KeyRound className="w-3 h-3 text-emerald-400" />
                    {linkedCred.maskedToken}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 max-w-full">
          {!isLocalFolder && repo.isOwner !== false && (
            <button
              type="button"
              onClick={() => onOpenShare(repo.id)}
              title={
                repo.visibility === 'private'
                  ? 'Private repo sharing requires access permission'
                  : 'Share repository with another user'
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-200 text-xs font-medium transition-colors"
            >
              <Share2 className="w-3.5 h-3.5 text-indigo-400" />
              Share
              {(repo.sharedWith?.length || 0) > 0 && (
                <span className="px-1.5 rounded-full text-[10px] bg-indigo-600/40 text-indigo-200">
                  {repo.sharedWith!.length}
                </span>
              )}
            </button>
          )}
          {repo.isOwner !== false && (
            <button
              type="button"
              onClick={() => onOpenEdit(repo)}
              title="Update folder/repo settings or delete this project"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5 text-indigo-300" />
              Update / Delete
            </button>
          )}
        </div>
      </div>

      {/* Scannable 3-Tile Health Summary */}
      <div className="grid grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => onOpenLogs(repo.id)}
          className={`rounded-xl border px-3 py-2 text-left transition-colors ${
            openIssuesCount > 0
              ? 'bg-amber-950/25 hover:bg-amber-950/40 border-amber-500/40'
              : repo.totalReviews > 0
                ? 'bg-emerald-950/15 hover:bg-slate-900 border-emerald-500/25'
                : 'bg-slate-950/70 hover:bg-slate-900 border-slate-800'
          }`}
        >
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Open Issues</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs font-bold">
            {openIssuesCount > 0 ? (
              <span className="text-amber-300 inline-flex items-center gap-1">
                <Wrench className="w-3.5 h-3.5" />
                {openIssuesCount} Need Fix
              </span>
            ) : repo.totalReviews > 0 ? (
              <span className="text-emerald-300 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                All Clear
              </span>
            ) : (
              <span className="text-slate-300">Ready to Scan</span>
            )}
          </div>
        </button>

        <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">
            Checks &amp; Alerts
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-200">
            <span>{repo.totalReviews} log(s)</span>
            {repo.openCriticalCount > 0 && (
              <span className="text-[11px] text-rose-400">{repo.openCriticalCount} Crit</span>
            )}
            {repo.openHighCount > 0 && (
              <span className="text-[11px] text-orange-400">{repo.openHighCount} High</span>
            )}
          </div>
        </div>

        <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">
            Latest Snapshot
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-200 truncate">
            <span className="font-mono font-semibold">
              {repo.lastCheckedCommitSha ? repo.lastCheckedCommitSha.slice(0, 7) : '—'}
            </span>
            <span className="text-slate-500">•</span>
            <span className="text-[11px] text-slate-400 truncate">
              {formatRelativeTime(repo.lastReviewAt)}
            </span>
          </div>
        </div>
      </div>

      {/* Repository Action Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onAnalyzeNow(repo)}
          disabled={isRunning}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 shadow-sm shadow-indigo-950/40"
        >
          {isRunning ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {isRunning ? 'Checking...' : isLocalFolder ? 'Scan Folder' : 'Check Latest Code'}
        </button>

        {!isLocalFolder && onPullAndReview && (
          <button
            type="button"
            onClick={() => onPullAndReview(repo)}
            disabled={isRunning}
            className="inline-flex min-w-0 items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-cyan-600/90 hover:bg-cyan-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
          >
            {isRunning ? <RefreshCw className="w-4 h-4 animate-spin shrink-0" /> : <GitPullRequest className="w-4 h-4 shrink-0" />}
            <span className="truncate">Pull &amp; Review</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onOpenLogs(repo.id)}
          className="inline-flex min-w-0 items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-950/80 hover:bg-indigo-950/40 border border-indigo-500/40 text-indigo-100 text-xs font-semibold transition-colors"
        >
          <Eye className="w-4 h-4 text-indigo-300" />
          See Logs &amp; Fix
          {openIssuesCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
              {openIssuesCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onOpenCompare(repo.id)}
          className="inline-flex min-w-0 items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-950/80 hover:bg-emerald-950/35 border border-emerald-500/40 text-emerald-100 text-xs font-semibold transition-colors"
        >
          <GitCompare className="w-4 h-4 text-emerald-300" />
          {isNonGitLocal ? 'Compare Folders' : 'Compare & Branches'}
        </button>
      </div>

      {/* Shared Access List (Owner View) */}
      {repo.isOwner !== false && !isLocalFolder && repo.sharedWith && repo.sharedWith.length > 0 && (
        <div className="p-2.5 rounded-xl bg-indigo-950/20 border border-indigo-500/25 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 font-semibold text-indigo-200 mr-1">
              <Users className="w-3.5 h-3.5 text-indigo-400" />
              Shared With ({repo.sharedWith.length}):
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
                    ? 'Pending'
                    : share.permissionMethod === 'recipient_key_verified'
                      ? 'Verified'
                      : share.permissionMethod === 'owner_granted'
                        ? 'Permitted'
                        : 'Active'}
                </span>
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onOpenShare(repo.id)}
            className="text-indigo-300 hover:text-indigo-200 underline underline-offset-2 shrink-0"
          >
            Manage
          </button>
        </div>
      )}

      {/* Quiet Footer Controls */}
      <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 text-emerald-300/85">
          <ShieldCheck className="w-3.5 h-3.5" />
          {repo.tokenScopeSummary || 'Read-Only Access'}
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {!isLocalFolder && (
            <button
              type="button"
              onClick={() => onCopyWebhook(repo)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-300"
            >
              <Copy className="w-3 h-3" />
              {copiedWebhookRepoId === repo.id ? 'Webhook Copied!' : 'Copy Webhook'}
            </button>
          )}

          <button
            type="button"
            onClick={() => onToggleAutoReview(repo)}
            disabled={repo.isOwner === false}
            title={
              repo.isOwner === false
                ? 'Only the repository owner can change Auto-Check settings'
                : undefined
            }
            className={`px-2.5 py-1 rounded-lg border font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
              repo.autoReviewEnabled
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-slate-950 border-slate-800 text-slate-500'
            }`}
          >
            Auto-Check: {repo.autoReviewEnabled ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={() => onToggleSlack(repo)}
            disabled={repo.isOwner === false}
            title={
              repo.isOwner === false
                ? 'Only the repository owner can change Slack notification settings'
                : undefined
            }
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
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
}
