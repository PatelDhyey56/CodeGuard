import { useState } from 'react';
import {
  Bell,
  Copy,
  ExternalLink,
  GitBranch,
  GitCompare,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { api } from '../api/client';
import { CodeReviewListItem, CodingStandard, Repository } from '../types';
import { ProviderBadge, ReviewStatusBadge, formatRelativeTime } from './Badges';
import { RepoBranchCompareModal } from './RepoBranchCompareModal';

interface RepositoriesViewProps {
  repositories: Repository[];
  reviews: CodeReviewListItem[];
  standards: CodingStandard[];
  onOpenOnboarding: () => void;
  onNavigateStandards: () => void;
  onRefresh: () => void;
  onInspectReview: (reviewId: string) => void;
}

export function RepositoriesView({
  repositories,
  reviews,
  standards,
  onOpenOnboarding,
  onNavigateStandards,
  onRefresh,
  onInspectReview,
}: RepositoriesViewProps) {
  const [analyzingRepoId, setAnalyzingRepoId] = useState<string | null>(null);
  const [compareModalRepo, setCompareModalRepo] = useState<Repository | null>(null);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function handleAnalyzeNow(repo: Repository) {
    setAnalyzingRepoId(repo.id);
    setActionMsg(null);
    try {
      const { review } = await api.analyzeRepository(repo.id);
      setActionMsg({
        type: 'ok',
        text: `Analyzed ${repo.name} commit ${review.commitSha.slice(0, 7)} — ${review.productionVerdict.replace(/_/g, ' ')}`,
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
    if (!confirm(`Disconnect "${repo.name}" and delete its review history?`)) return;
    try {
      await api.deleteRepository(repo.id);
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/70 border border-slate-800 rounded-xl p-4">
        <div>
          <h1 className="text-xl font-bold text-white">Git Repository Management</h1>
          <p className="text-sm text-slate-400">
            Manage connected GitHub & GitLab repositories, read-only permissions, branch tracking, auto-reviews, and Slack triggers.
          </p>
        </div>
        <button
          onClick={onOpenOnboarding}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shrink-0"
        >
          <Plus className="w-4 h-4" />
          Connect Repository
        </button>
      </div>

      {actionMsg && (
        <div
          className={`p-3 rounded-xl text-xs border ${
            actionMsg.type === 'ok'
              ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-950/30 border-rose-500/40 text-rose-300'
          }`}
        >
          {actionMsg.text}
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
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {repositories.map((repo) => {
            const isRunning = analyzingRepoId === repo.id || repo.lastReviewStatus === 'running';
            return (
              <div
                key={repo.id}
                className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-white">{repo.name}</h3>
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
                      {repo.lastReviewStatus !== 'never' && (
                        <ReviewStatusBadge status={repo.lastReviewStatus} />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                      <a
                        href={repo.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 hover:text-indigo-400 transition-colors"
                      >
                        {repo.url}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <span>•</span>
                      <span className="inline-flex items-center gap-1 text-emerald-300/90">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {repo.tokenScopeSummary || 'Read-Only'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setCompareModalRepo(repo)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors"
                    >
                      <GitCompare className="w-3.5 h-3.5 text-indigo-400" />
                      Compare Branches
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
                      {isRunning ? 'Analyzing...' : 'Analyze Latest Commit'}
                    </button>
                    <button
                      onClick={() => handleDelete(repo)}
                      title="Disconnect repository"
                      className="p-2 rounded-lg bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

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
                    <button
                      onClick={() => copyWebhook(repo)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-300"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedId === repo.id ? 'Webhook Copied!' : 'Copy Push Webhook'}
                    </button>

                    <button
                      onClick={() => handleToggleAutoReview(repo)}
                      className={`px-2.5 py-1 rounded border font-medium transition-colors ${
                        repo.autoReviewEnabled
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                          : 'bg-slate-950 border-slate-800 text-slate-500'
                      }`}
                    >
                      Auto-Review: {repo.autoReviewEnabled ? 'ON' : 'OFF'}
                    </button>

                    <button
                      onClick={() => handleToggleSlack(repo)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-medium transition-colors ${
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

      <RepoBranchCompareModal
        repository={compareModalRepo}
        repositories={repositories}
        reviews={reviews}
        standards={standards}
        onClose={() => setCompareModalRepo(null)}
        onOpenOnboarding={onOpenOnboarding}
        onNavigateStandards={onNavigateStandards}
        onRefresh={onRefresh}
      />
    </div>
  );
}
