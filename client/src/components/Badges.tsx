import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Info,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  GitProvider,
  ProductionVerdict,
  ReviewStatus,
  SeverityLevel,
  SlackDeliveryStatus,
} from '../types';
import { GitProviderAppIcon } from './AppIcons';

export function SeverityBadge({ severity }: { severity: SeverityLevel }) {
  const styles: Record<SeverityLevel, string> = {
    critical: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
    high: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
    medium: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    low: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide border ${styles[severity]}`}
    >
      {severity === 'critical' && <AlertOctagon className="w-3 h-3" />}
      {severity === 'high' && <AlertTriangle className="w-3 h-3" />}
      {severity === 'medium' && <ShieldAlert className="w-3 h-3" />}
      {severity === 'low' && <Info className="w-3 h-3" />}
      {severity}
    </span>
  );
}

export function VerdictBadge({ verdict }: { verdict: ProductionVerdict }) {
  if (verdict === 'BLOCK_PRODUCTION') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/40">
        <XCircle className="w-3.5 h-3.5" />
        BLOCK PRODUCTION
      </span>
    );
  }
  if (verdict === 'NEEDS_REVIEW') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40">
        <AlertTriangle className="w-3.5 h-3.5" />
        NEEDS REVIEW
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
      <CheckCircle2 className="w-3.5 h-3.5" />
      SAFE TO DEPLOY
    </span>
  );
}

export function ProviderBadge({ provider }: { provider: GitProvider }) {
  if (provider === 'local') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border bg-emerald-950/50 text-emerald-300 border-emerald-500/35">
        <GitProviderAppIcon provider="local" className="w-3 h-3" />
        Local Folder
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border ${
        provider === 'github'
          ? 'bg-slate-800 text-slate-200 border-slate-700'
          : 'bg-orange-950/50 text-orange-300 border-orange-500/35'
      }`}
    >
      <GitProviderAppIcon provider={provider} className="w-3 h-3" />
      {provider === 'github' ? 'GitHub' : 'GitLab'}
    </span>
  );
}

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  const map: Record<ReviewStatus, string> = {
    completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    running: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30 animate-pulse',
    queued: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium uppercase border ${map[status]}`}
    >
      {status}
    </span>
  );
}

export function SlackStatusBadge({ status }: { status: SlackDeliveryStatus | null }) {
  if (!status) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-800 text-slate-200 border border-slate-600">
        NOT SENT
      </span>
    );
  }
  const map: Record<SlackDeliveryStatus, string> = {
    delivered: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    pending: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    skipped: 'bg-slate-700/60 text-slate-300 border-slate-600',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium uppercase border ${map[status]}`}
    >
      Slack: {status}
    </span>
  );
}

export function formatCategoryLabel(category: string): string {
  return category
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}
