import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookOpenCheck,
  Code2,
  ExternalLink,
  FileCode2,
  GitCommitHorizontal,
  Layers,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api/client';
import { usePopup } from '../context/PopupContext';
import {
  hasPendingReviewFixes,
  hasUnfixedRaisedIssues,
  notifySlackDeliveryToast,
  showUnfixedRaisedIssuesPopup,
} from '../utils/reviewLifecycleWarning';
import {
  CodeReviewDetail,
  CodingStandard,
  PublicSettings,
  SeverityLevel,
} from '../types';
import {
  ProviderBadge,
  ReviewStatusBadge,
  SlackStatusBadge,
  VerdictBadge,
  formatRelativeTime,
} from './Badges';
import {
  CheckOptionsBar,
  CheckSelectionState,
  createInitialCheckSelection,
  guardUserAiKeyForReview,
  resolveCheckPayload,
} from './CheckOptionsBar';
import { DiffFilesViewer } from './DiffFilesViewer';
import { FindingsList } from './FindingsList';
import { MajorChangesPanel } from './MajorChangesPanel';
import { ModalFrame } from './ModalFrame';
import { RiskScoreBreakdownCard } from './RiskScoreBreakdownCard';
import { StatusBanner } from './StatusBanner';
import { WebVsCodeReviewPanel } from './WebVsCodeReviewPanel';
import {
  openWebVsCodeTab,
  subscribeReviewUpdatesAcrossTabs,
} from '../utils/vscodeLauncher';

interface ReviewDetailModalProps {
  reviewId: string | null;
  settings?: PublicSettings | null;
  standards?: CodingStandard[];
  onClose: () => void;
  onUpdated: () => void;
}

export function ReviewDetailModal({
  reviewId,
  settings = null,
  standards = [],
  onClose,
  onUpdated,
}: ReviewDetailModalProps) {
  const popup = usePopup();
  const [review, setReview] = useState<CodeReviewDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<
    'major' | 'findings' | 'vscode_fixes' | 'commits' | 'diff' | 'slack'
  >('findings');
  const [vsCodeFocusFile, setVsCodeFocusFile] = useState<string | null>(null);
  const vsCodePanelRef = useRef<HTMLDivElement | null>(null);

  const openVsCodeForFile = (filePath?: string | null) => {
    setVsCodeFocusFile(filePath || null);
    setTab('vscode_fixes');
    setTimeout(() => {
      vsCodePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };
  const [severityFilter, setSeverityFilter] = useState<'all' | SeverityLevel>('all');
  const [sendingSlack, setSendingSlack] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [toast, setToast] = useState('');
  const [rerunCheckSelection, setRerunCheckSelection] = useState<CheckSelectionState>(() =>
    createInitialCheckSelection(settings?.defaultMdFolderPath || '')
  );

  useEffect(() => {
    if (!reviewId) {
      setReview(null);
      return;
    }
    setLoading(true);
    setError('');
    api
      .getReviewDetail(reviewId)
      .then((res) => {
        setReview(res.review);
        setTab(hasPendingReviewFixes(res.review) ? 'vscode_fixes' : 'findings');
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load review.');
      })
      .finally(() => setLoading(false));
  }, [reviewId]);

  useEffect(() => {
    if (!reviewId) return;
    return subscribeReviewUpdatesAcrossTabs((evt) => {
      if (evt.reviewId === reviewId) {
        api
          .getReviewDetail(reviewId)
          .then((res) => {
            setReview(res.review);
            if (!hasPendingReviewFixes(res.review)) {
              setTab((curr) => (curr === 'vscode_fixes' ? 'findings' : curr));
            }
            onUpdated();
          })
          .catch(() => {
            // Keep existing detail on transient fetch errors
          });
      }
    });
  }, [reviewId, onUpdated]);

  if (!reviewId) return null;

  async function handleSendSlack() {
    if (!review) return;
    setSendingSlack(true);
    setToast('');
    try {
      const { slackLog } = await api.sendReviewToSlack(review.id);
      setToast(notifySlackDeliveryToast(popup, slackLog));
      const refreshed = await api.getReviewDetail(review.id);
      setReview(refreshed.review);
      onUpdated();
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to send to Slack.');
    } finally {
      setSendingSlack(false);
    }
  }

  async function handleRerun() {
    if (!review) return;
    if (!guardUserAiKeyForReview(settings, popup)) return;
    setRerunning(true);
    setToast('');
    try {
      const checkPayload = resolveCheckPayload(rerunCheckSelection);
      const { review: newReview } = await api.rerunReview(review.id, checkPayload);
      setReview(newReview);
      onUpdated();
      setToast(
        newReview.issueLifecycle?.deduplicated
          ? newReview.issueLifecycle.message
          : newReview.issueLifecycle?.status === 'resolved'
            ? newReview.issueLifecycle.message
            : `Re-analysis completed for commit ${newReview.commitSha.slice(0, 7)}.`
      );
      if (hasUnfixedRaisedIssues(newReview)) {
        showUnfixedRaisedIssuesPopup({
          popup,
          review: newReview,
        });
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Re-run failed.');
    } finally {
      setRerunning(false);
    }
  }

  const filteredFindings = (review?.findings || []).filter((f) =>
    severityFilter === 'all' ? true : f.severity === severityFilter
  );

  return (
    <ModalFrame
      open={Boolean(reviewId)}
      onClose={onClose}
      maxWidthClass="max-w-6xl"
      icon={<GitCommitHorizontal className="w-5 h-5 text-indigo-400" />}
      title={
        review ? (
          <>
            <span className="truncate">
              {review.repositoryName} —{' '}
              {review.reviewType === 'branch_diff'
                ? 'Branch Comparison'
                : 'Commit Analysis'}
            </span>
            <ProviderBadge provider={review.provider} />
            <ReviewStatusBadge status={review.status} />
            <SlackStatusBadge status={review.slackStatus} />
          </>
        ) : (
          'Loading Review...'
        )
      }
      subtitle={
        review ? (
          review.reviewType === 'branch_diff' ? (
            <>
              <span className="font-mono text-indigo-300">{review.baseBranch}</span>
              {' → '}
              <span className="font-mono text-indigo-300">{review.targetBranch}</span>
              {' '}• {review.commitsCount} commit(s) • {review.majorChanges.length} major risk area(s)
            </>
          ) : (
            <>
              <span className="font-mono text-indigo-300">
                {review.commitSha.slice(0, 7)}
              </span>
              {' '}vs parent{' '}
              <span className="font-mono text-slate-300">
                {review.parentCommitSha ? review.parentCommitSha.slice(0, 7) : 'root'}
              </span>
              {' '}• Branch <span className="font-mono">{review.branch}</span> • Author{' '}
              {review.commitAuthor}
            </>
          )
        ) : undefined
      }
      headerExtra={
        review ? (
          <div className="flex flex-wrap items-center gap-2">
            {hasPendingReviewFixes(review) && (
              <>
                <button
                  type="button"
                  onClick={() => openWebVsCodeTab(review.id, vsCodeFocusFile)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  VS Code (New Tab)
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
            <button
              onClick={handleSendSlack}
              disabled={sendingSlack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5 text-indigo-400" />
              {sendingSlack ? 'Sending...' : 'Send to Slack'}
            </button>
            <button
              onClick={handleRerun}
              disabled={rerunning}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${rerunning ? 'animate-spin' : ''}`} />
              Re-run
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {loading && (
          <div className="py-16 text-center text-sm text-slate-400">
            Loading commit review &amp; diff...
          </div>
        )}

        <StatusBanner type="err" message={error} />
        <StatusBanner type="info" message={toast} onDismiss={() => setToast('')} />

        {review && !loading && (
            <>
              {/* Quick Re-Run .md & AI Model Controls inside Review Modal */}
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <span className="text-[11px] font-semibold text-slate-300 shrink-0">
                  Check Settings (.md &amp; AI Model):
                </span>
                <div className="flex-1 lg:flex lg:justify-end">
                  <CheckOptionsBar
                    compact
                    standards={standards}
                    settings={settings}
                    value={rerunCheckSelection}
                    onChange={setRerunCheckSelection}
                    onStandardsUpdated={onUpdated}
                    onError={(msg) => setToast(msg)}
                  />
                </div>
              </div>

              {/* Verdict & Risk Score Banner */}
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 bg-slate-950/70 border border-slate-800 rounded-xl p-4">
                <div className="lg:col-span-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <VerdictBadge verdict={review.productionVerdict} />
                    <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      Engine: <strong className="uppercase">{review.analyzerEngine}</strong>
                    </span>
                    {review.appliedStandards && review.appliedStandards.length > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
                        <BookOpenCheck className="w-3.5 h-3.5" />
                        {review.appliedStandards.map((s) => s.fileName).join(', ')}
                      </span>
                    )}
                    <span className="text-xs text-slate-400">
                      {review.filesChangedCount} files •{' '}
                      <span className="text-emerald-400">+{review.additions}</span> /{' '}
                      <span className="text-rose-400">-{review.deletions}</span>
                    </span>
                    {review.compareUrl && (
                      <a
                        href={review.compareUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:underline"
                      >
                        Git Compare <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-slate-100">
                    {review.commitMessage}
                  </p>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {review.summary}
                  </p>
                </div>

                <div className="flex flex-col items-center justify-center bg-slate-900 border border-slate-800 rounded-xl p-3">
                  <span className="text-[11px] uppercase tracking-wider text-slate-400">
                    Production Risk Score
                  </span>
                  <div
                    className={`text-3xl font-extrabold mt-1 ${
                      review.riskScore >= (review.riskBreakdown?.blockThreshold ?? 70)
                        ? 'text-rose-400'
                        : review.riskScore >= (review.riskBreakdown?.reviewThreshold ?? 25)
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                    }`}
                  >
                    {review.riskScore}
                    <span className="text-sm font-normal text-slate-500">/100</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] mt-2 text-slate-400">
                    <span className="text-rose-400">{review.criticalCount}C</span>
                    <span className="text-orange-400">{review.highCount}H</span>
                    <span className="text-amber-300">{review.mediumCount}M</span>
                    <span className="text-sky-300">{review.lowCount}L</span>
                  </div>
                </div>
              </div>

              <RiskScoreBreakdownCard
                breakdown={review.riskBreakdown}
                riskScore={review.riskScore}
              />

              {/* Tabs (1: VS Code, 2: Diff, 3: Commits, 4: Major Changes, 5: Detailed Findings, Last: Slack) */}
              <div
                ref={vsCodePanelRef}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {hasPendingReviewFixes(review) && (
                    <button
                      onClick={() => setTab('vscode_fixes')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        tab === 'vscode_fixes'
                          ? 'bg-sky-600 text-white'
                          : 'text-sky-300 hover:text-white bg-sky-500/10 border border-sky-500/30'
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      {review.findings.length > (review.suggestions?.length ?? 0)
                        ? `Web VS Code (${review.suggestions?.length ?? 0} fixes / ${review.findings.length} issues)`
                        : `Web VS Code Fixes (${review.suggestions?.length ?? 0})`}
                    </button>
                  )}
                  <button
                    onClick={() => setTab('diff')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      tab === 'diff'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    {review.reviewType === 'branch_diff' ? 'Branch Diff' : 'Commit vs Parent Diff'} (
                    {review.diffFiles.length} files)
                  </button>
                  {review.reviewType === 'branch_diff' && (
                    <button
                      onClick={() => setTab('commits')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        tab === 'commits'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <GitCommitHorizontal className="w-3.5 h-3.5" />
                      Commits ({review.commits.length})
                    </button>
                  )}
                  {(review.reviewType === 'branch_diff' || review.majorChanges.length > 0) && (
                    <button
                      onClick={() => setTab('major')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        tab === 'major'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Major Production Changes ({review.majorChanges.length})
                    </button>
                  )}
                  <button
                    onClick={() => setTab('findings')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      tab === 'findings'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    New Diff Findings ({review.findings.length})
                  </button>
                  <button
                    onClick={() => setTab('slack')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      tab === 'slack'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Bell className="w-3.5 h-3.5" />
                    Slack Delivery ({review.slackLogs.length})
                  </button>
                </div>

                {tab === 'findings' && (
                  <div className="flex items-center gap-1">
                    {(['all', 'critical', 'high', 'medium', 'low'] as const).map((sev) => (
                      <button
                        key={sev}
                        onClick={() => setSeverityFilter(sev)}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium capitalize ${
                          severityFilter === sev
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {sev}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Tab: Major Changes */}
              {tab === 'major' && (
                <MajorChangesPanel majorChanges={review.majorChanges} />
              )}

              {/* Tab 1: Findings */}
              {tab === 'findings' && (
                <FindingsList
                  findings={hasPendingReviewFixes(review) ? filteredFindings : []}
                  emptyMessage={
                    review.status === 'completed' && !hasPendingReviewFixes(review)
                      ? 'Code review completed cleanly — no open issues and no code changes needed.'
                      : 'No findings match this filter. Checks passed cleanly.'
                  }
                  onOpenInVsCode={
                    hasPendingReviewFixes(review) ? (finding) => openVsCodeForFile(finding.filePath) : undefined
                  }
                  onOpenAllInVsCode={
                    hasPendingReviewFixes(review) ? () => openVsCodeForFile(null) : undefined
                  }
                  onOpenInNewTab={
                    hasPendingReviewFixes(review)
                      ? (finding) => openWebVsCodeTab(review.id, finding?.filePath || null)
                      : undefined
                  }
                />
              )}

              {tab === 'vscode_fixes' && (
                <WebVsCodeReviewPanel
                  review={review}
                  focusFilePath={vsCodeFocusFile}
                  onSuggestionsUpdated={(updated) => {
                    setReview((prev) => (prev ? { ...prev, suggestions: updated } : prev));
                  }}
                  onCommitted={() => {
                    api
                      .getReviewDetail(review.id)
                      .then((res) => {
                        setReview(res.review);
                        if (!hasPendingReviewFixes(res.review)) {
                          setTab('findings');
                        }
                      })
                      .catch(() => {});
                    onUpdated();
                  }}
                />
              )}

              {/* Tab: Commits (for branch_diff) */}
              {tab === 'commits' && (
                <div className="space-y-2">
                  {review.commits.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-400">
                      No commits ahead between these branches.
                    </div>
                  ) : (
                    review.commits.map((c) => (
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

              {/* Tab 2: Diff */}
              {tab === 'diff' && (
                <DiffFilesViewer
                  diffFiles={review.diffFiles}
                  emptyMessage="No textual file diffs available."
                />
              )}

              {/* Tab 3: Slack Delivery Logs */}
              {tab === 'slack' && (
                <div className="space-y-3">
                  {review.slackLogs.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-400">
                      No Slack notifications logged for this review yet. Click "Send to Slack" above to deliver this report now.
                    </div>
                  ) : (
                    review.slackLogs.map((log) => (
                      <div
                        key={log.id}
                        className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <SlackStatusBadge status={log.status} />
                            <span className="font-mono text-slate-300">{log.channel}</span>
                            <span className="text-slate-500 uppercase">{log.deliveryMethod}</span>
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
            </>
          )}
      </div>
    </ModalFrame>
  );
}
