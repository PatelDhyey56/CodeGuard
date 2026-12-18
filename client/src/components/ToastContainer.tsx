import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastItem {
  id: string;
  title: string;
  message: string;
  detail?: string;
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

/**
 * Renders non-blocking floating toast notifications for informational updates,
 * warnings, and status alerts that do not require a confirmation dialog.
 */
export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-4 right-4 z-[80] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
    >
      {toasts.map((toast) => {
        const tone = toast.tone || 'info';
        const borderClass =
          tone === 'danger'
            ? 'border-rose-500/50 bg-slate-900/95'
            : tone === 'warning'
              ? 'border-amber-500/50 bg-slate-900/95'
              : tone === 'success'
                ? 'border-emerald-500/50 bg-slate-900/95'
                : 'border-indigo-500/50 bg-slate-900/95';

        const iconWrapClass =
          tone === 'danger'
            ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
            : tone === 'warning'
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              : tone === 'success'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40';

        const Icon =
          tone === 'success'
            ? CheckCircle2
            : tone === 'warning' || tone === 'danger'
              ? AlertTriangle
              : Info;

        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto rounded-xl border ${borderClass} backdrop-blur-md shadow-2xl p-3.5 text-xs transition-all`}
          >
            <div className="flex items-start gap-2.5">
              <div
                className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${iconWrapClass}`}
              >
                <Icon className="w-4 h-4" />
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-slate-100 leading-snug">{toast.title}</div>
                  <button
                    type="button"
                    onClick={() => onDismiss(toast.id)}
                    aria-label="Dismiss notification"
                    className="p-0.5 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="text-slate-200 leading-relaxed break-words">{toast.message}</p>

                {toast.detail && (
                  <p className="text-[11px] text-slate-400 leading-relaxed break-words">
                    {toast.detail}
                  </p>
                )}

                {toast.actionLabel && toast.onAction && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        toast.onAction?.();
                        onDismiss(toast.id);
                      }}
                      className={`inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                        tone === 'warning'
                          ? 'bg-amber-600 hover:bg-amber-500 text-white'
                          : tone === 'danger'
                            ? 'bg-rose-600 hover:bg-rose-500 text-white'
                            : tone === 'success'
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      }`}
                    >
                      {toast.actionLabel}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
