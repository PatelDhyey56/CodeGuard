import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, HelpCircle, Info, X } from 'lucide-react';

export interface PopupActionButton {
  label: string;
  variant?: 'primary' | 'danger' | 'secondary';
  onClick: () => void | Promise<void>;
}

interface CommonPopupModalProps {
  open: boolean;
  title: string;
  message: string;
  detail?: string;
  tone?: 'danger' | 'warning' | 'info' | 'success';
  confirmLabel?: string;
  cancelLabel?: string;
  actions?: PopupActionButton[];
  onConfirm?: () => void | Promise<void>;
  onClose: () => void;
}

export function CommonPopupModal({
  open,
  title,
  message,
  detail,
  tone = 'warning',
  confirmLabel = 'Yes',
  cancelLabel = 'No',
  actions,
  onConfirm,
  onClose,
}: CommonPopupModalProps) {
  const [busyIndex, setBusyIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!open) {
      setBusyIndex(null);
      return;
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busyIndex === null) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, busyIndex, onClose]);

  if (!open) return null;

  const toneBadge =
    tone === 'danger'
      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
      : tone === 'success'
        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
        : tone === 'info'
          ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
          : 'bg-amber-500/15 border-amber-500/40 text-amber-300';

  const ToneIcon =
    tone === 'danger'
      ? AlertTriangle
      : tone === 'success'
        ? CheckCircle2
        : tone === 'info'
          ? Info
          : HelpCircle;

  const buttonList: PopupActionButton[] =
    actions && actions.length > 0
      ? actions
      : [
          {
            label: cancelLabel,
            variant: 'secondary',
            onClick: onClose,
          },
          {
            label: confirmLabel,
            variant: tone === 'danger' ? 'danger' : 'primary',
            onClick: async () => {
              if (onConfirm) await onConfirm();
              onClose();
            },
          },
        ];

  function buttonClasses(variant: PopupActionButton['variant']): string {
    if (variant === 'danger') {
      return 'bg-rose-600 hover:bg-rose-500 text-white';
    }
    if (variant === 'primary') {
      return 'bg-indigo-600 hover:bg-indigo-500 text-white';
    }
    return 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200';
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center cg-modal-backdrop backdrop-blur-sm p-4"
      onClick={() => {
        if (busyIndex === null) onClose();
      }}
    >
      <div
        className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${toneBadge}`}
            >
              <ToneIcon className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-slate-100 truncate">{title}</h3>
          </div>
          <button
            type="button"
            disabled={busyIndex !== null}
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-40"
            aria-label="Close popup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-2.5">
          <p className="text-xs text-slate-200 leading-relaxed">{message}</p>
          {detail && (
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] font-mono text-slate-400 break-words">
              {detail}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-950/60 border-t border-slate-800 flex flex-wrap justify-end gap-2">
          {buttonList.map((btn, idx) => (
            <button
              key={`${btn.label}-${idx}`}
              type="button"
              disabled={busyIndex !== null}
              onClick={async () => {
                setBusyIndex(idx);
                try {
                  await btn.onClick();
                } finally {
                  setBusyIndex(null);
                }
              }}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${buttonClasses(
                btn.variant
              )}`}
            >
              {busyIndex === idx ? 'Working...' : btn.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
