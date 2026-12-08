import { AlertTriangle, CheckCircle2, Info, Sparkles } from 'lucide-react';
import { IssueLifecycleSummary } from '../types';
import { SeverityBadge } from './Badges';

interface IssueLifecycleBannerProps {
  lifecycle?: IssueLifecycleSummary | null;
}

export function IssueLifecycleBanner({ lifecycle }: IssueLifecycleBannerProps) {
  if (!lifecycle) return null;

  const isDedup = lifecycle.deduplicated;
  const isResolved = lifecycle.status === 'resolved';
  const hasNewOnlyWithPrior =
    lifecycle.newTopics.length > 0 && lifecycle.alreadyRaisedTopics.length > 0;

  if (
    !isDedup &&
    !isResolved &&
    lifecycle.resolvedTopics.length === 0 &&
    lifecycle.alreadyRaisedTopics.length === 0 &&
    lifecycle.status === 'clean'
  ) {
    return null;
  }

  const containerStyle = isDedup
    ? 'bg-amber-950/30 border-amber-500/40 text-amber-200'
    : isResolved
      ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
      : 'bg-indigo-950/30 border-indigo-500/40 text-indigo-200';

  const Icon = isDedup
    ? AlertTriangle
    : isResolved
      ? CheckCircle2
      : hasNewOnlyWithPrior
        ? Info
        : Sparkles;

  return (
    <div className={`rounded-xl border p-4 space-y-3 text-xs ${containerStyle}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold">
          <Icon className="w-4 h-4 shrink-0" />
          <span>
            {isDedup
              ? 'Already Raised Earlier — Code Not Fixed Yet (No Duplicate Issues Created)'
              : isResolved
                ? 'Previously Raised Issues Fixed & Removed'
                : lifecycle.status === 'new_issues'
                  ? hasNewOnlyWithPrior
                    ? 'New Commit Issues Only (Earlier Issues Kept Separate)'
                    : 'New Issue Topic(s) Raised'
                  : 'Existing Unfixed Issues Carried Over'}
          </span>
        </div>

        <span className="px-2 py-0.5 rounded-full bg-slate-950/70 border border-slate-700/80 text-[11px] text-slate-200">
          {lifecycle.activeOpenCount} active open topic(s)
        </span>
      </div>

      <p className="text-[11px] opacity-95">{lifecycle.message}</p>

      {lifecycle.resolvedTopics.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-white/10">
          <div className="text-[11px] font-semibold text-emerald-300">
            Fixed &amp; Removed ({lifecycle.resolvedTopics.length}):
          </div>
          <div className="flex flex-wrap gap-1.5">
            {lifecycle.resolvedTopics.map((topic) => (
              <span
                key={topic.id}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-emerald-950/60 border border-emerald-500/30 text-[11px] text-emerald-200 line-through"
              >
                <span className="font-mono text-emerald-300">{topic.filePath}</span>
                <span>• {topic.title}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {lifecycle.alreadyRaisedTopics.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-white/10">
          <div className="text-[11px] font-semibold text-amber-300">
            {isDedup
              ? `Created on Last Check (${lifecycle.alreadyRaisedTopics.length} unresolved):`
              : `Previously Raised & Still Unfixed (${lifecycle.alreadyRaisedTopics.length} not duplicated below):`}
          </div>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {lifecycle.alreadyRaisedTopics.map((topic) => (
              <div
                key={topic.id}
                className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-800"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <SeverityBadge severity={topic.severity} />
                  <span className="font-semibold text-white truncate">{topic.title}</span>
                  <span className="font-mono text-[11px] text-slate-400 truncate">
                    {topic.filePath}
                    {topic.lineNumber ? `:${topic.lineNumber}` : ''}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                  raised at {topic.firstCommitSha.slice(0, 7)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
