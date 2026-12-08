import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { CommonPopupModal, PopupActionButton } from '../components/CommonPopupModal';

export interface LocalPopupOptions {
  title: string;
  message: string;
  detail?: string;
  tone?: 'danger' | 'warning' | 'info' | 'success';
  confirmLabel?: string;
  cancelLabel?: string;
  actions?: PopupActionButton[];
}

interface PopupContextValue {
  openPopup: (options: LocalPopupOptions) => Promise<string | boolean>;
  confirmPopup: (options: LocalPopupOptions) => Promise<boolean>;
  notifyPopup: (
    options: Omit<LocalPopupOptions, 'cancelLabel' | 'actions'> & { okLabel?: string }
  ) => Promise<void>;
}

const PopupContext = createContext<PopupContextValue | null>(null);

export function PopupProvider({ children }: { children: React.ReactNode }) {
  const [popupState, setPopupState] = useState<(LocalPopupOptions & { open: boolean }) | null>(
    null
  );
  const resolverRef = useRef<((value: string | boolean) => void) | null>(null);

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
      options: Omit<LocalPopupOptions, 'cancelLabel' | 'actions'> & { okLabel?: string }
    ): Promise<void> => {
      await openPopup({
        title: options.title,
        message: options.message,
        detail: options.detail,
        tone: options.tone || 'info',
        actions: [
          {
            label: options.okLabel || 'OK',
            variant: options.tone === 'danger' ? 'danger' : 'primary',
            onClick: () => closeWithResult(true),
          },
        ],
      });
    },
    [openPopup, closeWithResult]
  );

  return (
    <PopupContext.Provider value={{ openPopup, confirmPopup, notifyPopup }}>
      {children}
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
