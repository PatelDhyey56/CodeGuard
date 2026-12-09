import { useState } from 'react';
import { Bell, GitPullRequest } from 'lucide-react';
import {
  CodeReviewListItem,
  PublicSettings,
  Repository,
  SlackLog,
} from '../types';
import { ReviewsView } from './ReviewsView';
import { SlackView } from './SlackView';

interface ReviewsAndSlackViewProps {
  reviews: CodeReviewListItem[];
  repositories: Repository[];
  logs: SlackLog[];
  settings: PublicSettings | null;
  onInspectReview: (reviewId: string) => void;
  onRefresh: () => void;
}

export function ReviewsAndSlackView({
  reviews,
  repositories,
  logs,
  settings,
  onInspectReview,
  onRefresh,
}: ReviewsAndSlackViewProps) {
  const [subTab, setSubTab] = useState<'reviews' | 'slack'>('reviews');
  const failedSlackCount = logs.filter((l) => l.status === 'failed').length;
  const highRiskCount = reviews.filter(
    (r) => r.productionVerdict !== 'SAFE_TO_DEPLOY'
  ).length;

  return (
    <div className="space-y-5">
      {/* Unified Module Switcher */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('reviews')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              subTab === 'reviews'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
            }`}
          >
            <GitPullRequest className="w-4 h-4" />
            Code Reviews & Risk Alerts ({reviews.length})
            {highRiskCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-rose-500/20 text-rose-200 border border-rose-500/30">
                {highRiskCount} at risk
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubTab('slack')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              subTab === 'slack'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
            }`}
          >
            <Bell className="w-4 h-4" />
            Slack Alerts & Delivery Logs ({logs.length})
            {failedSlackCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-rose-500/20 text-rose-200 border border-rose-500/30">
                {failedSlackCount} failed
              </span>
            )}
          </button>
        </div>

        <div className="px-3 text-[11px] text-slate-400">
          High-risk reviews automatically route to{' '}
          <strong className="text-slate-200">
            {settings?.slackChannelName || '#prod-code-alerts'}
          </strong>
        </div>
      </div>

      {subTab === 'reviews' ? (
        <ReviewsView
          reviews={reviews}
          repositories={repositories}
          onInspectReview={onInspectReview}
          onRefresh={onRefresh}
        />
      ) : (
        <SlackView
          logs={logs}
          repositories={repositories}
          settings={settings}
          onRefresh={onRefresh}
          onInspectReview={onInspectReview}
        />
      )}
    </div>
  );
}
