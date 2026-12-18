import { useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Gauge,
  GitCompare,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import { api } from '../api/client';
import { CodeReviewListItem, Repository } from '../types';
import {
  ProviderBadge,
  ReviewStatusBadge,
  SlackStatusBadge,
  VerdictBadge,
  formatRelativeTime,
} from './Badges';
import { StatusBanner } from './StatusBanner';

interface ReviewsViewProps {
  reviews: CodeReviewListItem[];
  repositories: Repository[];
  onInspectReview: (reviewId: string) => void;
  onRefresh: () => void;
}

export function ReviewsView({
  reviews,
  repositories,
  onInspectReview,
  onRefresh,
}: ReviewsViewProps) {
  const [repoFilter, setRepoFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'commit' | 'branch_diff'>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [recalculating, setRecalculating] = useState(false);
  const [sendingReviewId, setSendingReviewId] = useState<string | null>(null);
  const [sendingBulk, setSendingBulk] = useState(false);
  const [recalcMsg, setRecalcMsg] = useState('');

  const ownedRepoIds = new Set(
    repositories.filter((repo) => repo.isOwner !== false).map((repo) => repo.id)
  );

  const unsentHighRiskReviews = reviews.filter(
    (r) =>
      ownedRepoIds.has(r.repositoryId) &&
      r.status === 'completed' &&
      (r.productionVerdict !== 'SAFE_TO_DEPLOY' ||
        r.criticalCount > 0 ||
        r.highCount > 0) &&
      r.slackStatus !== 'delivered'
  );

  async function handleRecalculate() {
    setRecalculating(true);
    setRecalcMsg('');
    try {
      const res = await api.recalculateRiskScores();
      setRecalcMsg(`Recalculated production risk scores for ${res.updatedCount} review(s).`);
      onRefresh();
    } catch (err) {
      setRecalcMsg(
        err instanceof Error ? err.message : 'Failed to recalculate risk scores.'
      );
    } finally {
      setRecalculating(false);
    }
  }

  async function handleSendOneToSlack(reviewId: string) {
    setSendingReviewId(reviewId);
    setRecalcMsg('');
    try {
      const { slackLog } = await api.sendReviewToSlack(reviewId);
      setRecalcMsg(
        slackLog.status === 'delivered'
          ? `Sent review report to Slack (${slackLog.channel}).`
          : `Slack status: ${slackLog.status} — ${slackLog.errorMessage || ''}`
      );
      onRefresh();
    } catch (err) {
      setRecalcMsg(
        err instanceof Error ? err.message : 'Failed to send review to Slack.'
      );
    } finally {
      setSendingReviewId(null);
    }
  }

  async function handleSendBulkHighRisk() {
    if (unsentHighRiskReviews.length === 0) return;
    setSendingBulk(true);
    setRecalcMsg('');
    let delivered = 0;
    let failed = 0;
    for (const r of unsentHighRiskReviews) {
      try {
        const { slackLog } = await api.sendReviewToSlack(r.id);
        if (slackLog.status === 'delivered') delivered += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
    setRecalcMsg(
      `High-risk Slack dispatch complete: ${delivered} delivered${
        failed > 0 ? `, ${failed} failed (check Slack Delivery Logs)` : ''
      }.`
    );
    setSendingBulk(false);
    onRefresh();
  }

  const filtered = reviews.filter((r) => {
    if (repoFilter !== 'all' && r.repositoryId !== repoFilter) return false;
    if (typeFilter !== 'all' && r.reviewType !== typeFilter) return false;
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (severityFilter === 'critical' && r.criticalCount === 0) return false;
    if (severityFilter === 'high' && r.highCount === 0) return false;
    if (severityFilter === 'at_risk' && r.productionVerdict === 'SAFE_TO_DEPLOY') {
      return false;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        r.repositoryName.toLowerCase().includes(q) ||
        r.commitSha.toLowerCase().includes(q) ||
        r.commitMessage.toLowerCase().includes(q) ||
        r.commitAuthor.toLowerCase().includes(q) ||
        (r.baseBranch || '').toLowerCase().includes(q) ||
        (r.targetBranch || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Code Reviews & Findings History</h1>
          <p className="text-sm text-slate-400">
            Browse all automated and manual commit analyses, parent commit diffs, and Slack report delivery statuses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search commit, repo, author..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
          >
            <option value="all">All Repositories</option>
            {repositories.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) =>
              setTypeFilter(e.target.value as 'all' | 'commit' | 'branch_diff')
            }
            className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
          >
            <option value="all">All Types</option>
            <option value="commit">Commit Reviews</option>
            <option value="branch_diff">Branch Diffs</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
          >
            <option value="all">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="running">Running</option>
          </select>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
          >
            <option value="all">All Severities</option>
            <option value="at_risk">At Risk (Block / Review)</option>
            <option value="critical">Has Critical</option>
            <option value="high">Has High</option>
          </select>

          <button
            type="button"
            onClick={handleRecalculate}
            disabled={recalculating || reviews.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-50"
          >
            {recalculating ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-400" />
            ) : (
              <Gauge className="w-3.5 h-3.5 text-indigo-400" />
            )}
            {recalculating ? 'Updating Scores...' : 'Recalculate Risk Scores'}
          </button>
        </div>
      </div>

      {unsentHighRiskReviews.length > 0 && (
        <div className="p-3.5 rounded-xl bg-rose-950/25 border border-rose-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              <strong>{unsentHighRiskReviews.length}</strong> high-risk / flagged review(s) have not been delivered to Slack yet.
            </span>
          </div>
          <button
            type="button"
            onClick={handleSendBulkHighRisk}
            disabled={sendingBulk}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {sendingBulk ? 'Sending High-Risk Alerts...' : 'Send High-Risk Alerts to Slack'}
          </button>
        </div>
      )}

      <StatusBanner
        type="info"
        message={recalcMsg}
        onDismiss={() => setRecalcMsg('')}
      />

      <div className="bg-slate-900/70 border border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-700 text-[11px] uppercase tracking-wider text-slate-200 bg-slate-950/80">
                <th className="py-3 px-4">Repository & Commit</th>
                <th className="py-3 px-4">Verdict & Risk</th>
                <th className="py-3 px-4">Issues (C/H/M/L)</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Slack</th>
                <th className="py-3 px-4">When</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No code reviews match the current filters.
                  </td>
                </tr>
              ) : (
                filtered.map((rev) => (
                  <tr
                    key={rev.id}
                    onClick={() => onInspectReview(rev.id)}
                    className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-100">
                          {rev.repositoryName}
                        </span>
                        <ProviderBadge provider={rev.provider} />
                        {rev.reviewType === 'branch_diff' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-mono text-indigo-300">
                            <GitCompare className="w-3 h-3" />
                            {rev.baseBranch} → {rev.targetBranch}
                          </span>
                        ) : (
                          <span className="font-mono text-indigo-300">
                            {rev.commitSha.slice(0, 7)}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-100 font-medium truncate max-w-md mt-1">
                        {rev.commitMessage.split('\n')[0]}
                      </div>
                      <div className="text-[11px] text-slate-300 mt-0.5">
                        {rev.reviewType === 'branch_diff'
                          ? `${rev.commitsCount} commits • ${rev.majorChangesCount} major area(s) • ${rev.filesChangedCount} files`
                          : `${rev.branch} • by ${rev.commitAuthor} • ${rev.triggerType}`}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 space-y-1">
                      <VerdictBadge verdict={rev.productionVerdict} />
                      <div className="text-[11px] text-slate-200">
                        Risk Score: <strong className="text-slate-100">{rev.riskScore}/100</strong>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono">
                      <span className="text-rose-400 font-bold">{rev.criticalCount}</span> /{' '}
                      <span className="text-orange-400 font-bold">{rev.highCount}</span> /{' '}
                      <span className="text-amber-300">{rev.mediumCount}</span> /{' '}
                      <span className="text-sky-300">{rev.lowCount}</span>
                    </td>
                    <td className="py-3.5 px-4">
                      <ReviewStatusBadge status={rev.status} />
                    </td>
                    <td className="py-3.5 px-4">
                      <SlackStatusBadge status={rev.slackStatus} />
                    </td>
                    <td className="py-3.5 px-4 text-slate-200">
                      {formatRelativeTime(rev.createdAt)}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {ownedRepoIds.has(rev.repositoryId) && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSendOneToSlack(rev.id);
                            }}
                            disabled={sendingReviewId === rev.id}
                            title="Send review report to Slack"
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium transition-colors disabled:opacity-50 ${
                              rev.productionVerdict !== 'SAFE_TO_DEPLOY' &&
                              rev.slackStatus !== 'delivered'
                                ? 'bg-rose-600/20 border-rose-500/40 text-rose-200 hover:bg-rose-600 hover:text-white'
                                : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            <Send className="w-3 h-3" />
                            {sendingReviewId === rev.id
                              ? 'Sending...'
                              : rev.slackStatus === 'delivered'
                              ? 'Resend'
                              : 'Slack'}
                          </button>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectReview(rev.id);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-indigo-600 text-slate-200 hover:text-white transition-colors"
                        >
                          Inspect <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
