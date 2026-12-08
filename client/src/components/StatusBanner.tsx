import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type StatusBannerTone = 'ok' | 'err' | 'info' | 'warning';

interface StatusBannerProps {
  type?: StatusBannerTone;
  message: string | null | undefined;
  onDismiss?: () => void;
  className?: string;
}

export function StatusBanner({
  type = 'info',
  message,
  onDismiss,
  className = '',
}: StatusBannerProps) {
  if (!message) return null;

  const toneStyle =
    type === 'ok'
      ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-300'
      : type === 'err'
        ? 'bg-rose-950/35 border-rose-500/40 text-rose-300'
        : type === 'warning'
          ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
          : 'bg-indigo-950/40 border-indigo-500/40 text-indigo-200';

  const Icon =
    type === 'ok'
      ? CheckCircle2
      : type === 'err' || type === 'warning'
        ? AlertTriangle
        : Info;

  return (
    <div
      className={`p-3 rounded-xl text-xs border flex items-start justify-between gap-2.5 min-w-0 ${toneStyle} ${className}`}
    >
      <div className="flex items-start gap-2 min-w-0 flex-1">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" />
        <span className="break-words min-w-0 leading-relaxed">{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="p-0.5 rounded hover:bg-white/10 opacity-75 hover:opacity-100 shrink-0"
          aria-label="Dismiss notification"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
