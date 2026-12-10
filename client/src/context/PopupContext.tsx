import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { CommonPopupModal, PopupActionButton } from '../components/CommonPopupModal';
import { ToastContainer, ToastItem, ToastTone } from '../components/ToastContainer';

export interface LocalPopupOptions {
  title: string;
  message: string;
  detail?: string;
  tone?: 'danger' | 'warning' | 'info' | 'success';
  confirmLabel?: string;
  cancelLabel?: string;
  actions?: PopupActionButton[];
}

export interface ToastOptions {
  title: string;
  message: string;
  detail?: string;
  tone?: ToastTone;
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

interface PopupContextValue {
  openPopup: (options: LocalPopupOptions) => Promise<string | boolean>;
  confirmPopup: (options: LocalPopupOptions) => Promise<boolean>;
  notifyPopup: (
    options: Omit<LocalPopupOptions, 'cancelLabel' | 'actions'> & {
      okLabel?: string;
      durationMs?: number;
      actionLabel?: string;
      onAction?: () => void;
    }
  ) => Promise<void>;
  showToast: (options: ToastOptions) => string;
  dismissToast: (id: string) => void;
}

const PopupContext = createContext<PopupContextValue | null>(null);

export function PopupProvider({ children }: { children: React.ReactNode }) {
  const [popupState, setPopupState] = useState<(LocalPopupOptions & { open: boolean }) | null>(
    null
  );
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const resolverRef = useRef<((value: string | boolean) => void) | null>(null);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (options: ToastOptions): string => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const nextToast: ToastItem = {
        id,
        title: options.title,
        message: options.message,
        detail: options.detail,
        tone: options.tone || 'info',
        actionLabel: options.actionLabel,
        onAction: options.onAction,
      };
      setToasts((prev) => [nextToast, ...prev].slice(0, 4));
      const timeoutMs =
        options.durationMs ?? (options.tone === 'warning' || options.tone === 'danger' ? 6500 : 4500);
      if (timeoutMs > 0) {
        const timer = setTimeout(() => {
          toastTimersRef.current.delete(id);
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, timeoutMs);
        toastTimersRef.current.set(id, timer);
      }
      return id;
    },
    []
  );

  const closeWithResult = useCallback((result: string | boolean) => {
    setPopupState(null);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.(result);
  }, []);

  const openPopup = useCallback((options: LocalPopupOptions) => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise<string | boolean>((resolve) => {
      resolverRef.current = resolve;
      setPopupState({ ...options, open: true });
    });
  }, []);

  const confirmPopup = useCallback(
    async (options: LocalPopupOptions): Promise<boolean> => {
      const res = await openPopup(options);
      return res === true;
    },
    [openPopup]
  );

  const notifyPopup = useCallback(
    async (
      options: Omit<LocalPopupOptions, 'cancelLabel' | 'actions'> & {
        okLabel?: string;
        durationMs?: number;
        actionLabel?: string;
        onAction?: () => void;
      }
    ): Promise<void> => {
      showToast({
        title: options.title,
        message: options.message,
        detail: options.detail,
        tone: options.tone || 'info',
        durationMs: options.durationMs,
        actionLabel: options.actionLabel,
        onAction: options.onAction,
      });
    },
    [showToast]
  );

  return (
    <PopupContext.Provider
      value={{ openPopup, confirmPopup, notifyPopup, showToast, dismissToast }}
    >
      {children}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <CommonPopupModal
        open={Boolean(popupState?.open)}
        title={popupState?.title || ''}
        message={popupState?.message || ''}
        detail={popupState?.detail}
        tone={popupState?.tone || 'info'}
        confirmLabel={popupState?.confirmLabel || 'Yes'}
        cancelLabel={popupState?.cancelLabel || 'No'}
        actions={popupState?.actions}
        onConfirm={() => closeWithResult(true)}
        onClose={() => closeWithResult(false)}
      />
    </PopupContext.Provider>
  );
}

export function usePopup(): PopupContextValue {
  const ctx = useContext(PopupContext);
  if (!ctx) {
    throw new Error('usePopup must be used inside PopupProvider.');
  }
  return ctx;
}
