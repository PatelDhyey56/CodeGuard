export function openWebVsCodeTab(reviewId: string, filePath?: string | null): void {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('vscodeReviewId', reviewId);
  if (filePath && filePath.trim()) {
    url.searchParams.set('file', filePath.trim());
  }
  window.open(url.toString(), '_blank', 'noopener');
}

export function getVsCodeTabParams(): {
  reviewId: string | null;
  filePath: string | null;
} {
  try {
    const params = new URLSearchParams(window.location.search);
    const reviewId = params.get('vscodeReviewId');
    const filePath = params.get('file');
    return {
      reviewId: reviewId && reviewId.trim() ? reviewId.trim() : null,
      filePath: filePath && filePath.trim() ? filePath.trim() : null,
    };
  } catch {
    return { reviewId: null, filePath: null };
  }
}

export function clearVsCodeTabParams(): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('vscodeReviewId');
    url.searchParams.delete('file');
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore history API failures
  }
}

export interface CrossTabReviewUpdate {
  reviewId: string;
  repositoryId?: string | null;
  senderTabId?: string;
  ts: number;
}

const SYNC_CHANNEL = 'codeguard-review-sync';
const SYNC_STORAGE_KEY = 'codeguard:last-review-update';
const CURRENT_TAB_ID = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function notifyReviewUpdatedAcrossTabs(
  reviewId: string,
  repositoryId?: string | null
): void {
  const payload: CrossTabReviewUpdate = {
    reviewId,
    repositoryId: repositoryId ?? null,
    senderTabId: CURRENT_TAB_ID,
    ts: Date.now(),
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(SYNC_CHANNEL);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // Ignore BroadcastChannel errors
  }

  try {
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

export function subscribeReviewUpdatesAcrossTabs(
  handler: (payload: CrossTabReviewUpdate) => void
): () => void {
  let lastSeenTs = (() => {
    try {
      const raw = localStorage.getItem(SYNC_STORAGE_KEY);
      if (!raw) return Date.now();
      const parsed = JSON.parse(raw) as Partial<CrossTabReviewUpdate>;
      return typeof parsed.ts === 'number' ? parsed.ts : Date.now();
    } catch {
      return Date.now();
    }
  })();

  const emitIfNew = (payload: CrossTabReviewUpdate | null | undefined) => {
    if (!payload || !payload.reviewId) return;
    if (payload.senderTabId === CURRENT_TAB_ID) {
      if (typeof payload.ts === 'number' && payload.ts > lastSeenTs) {
        lastSeenTs = payload.ts;
      }
      return;
    }
    const ts = typeof payload.ts === 'number' ? payload.ts : Date.now();
    if (ts <= lastSeenTs) return;
    lastSeenTs = ts;
    handler(payload);
  };

  let ch: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel(SYNC_CHANNEL);
      ch.onmessage = (ev) => emitIfNew(ev.data as CrossTabReviewUpdate);
    }
  } catch {
    ch = null;
  }

  const checkStorageSnapshot = () => {
    try {
      const raw = localStorage.getItem(SYNC_STORAGE_KEY);
      if (!raw) return;
      emitIfNew(JSON.parse(raw) as CrossTabReviewUpdate);
    } catch {
      // Ignore invalid payload
    }
  };

  const onStorage = (e: StorageEvent) => {
    if (e.key === SYNC_STORAGE_KEY && e.newValue) {
      try {
        emitIfNew(JSON.parse(e.newValue) as CrossTabReviewUpdate);
      } catch {
        // Ignore invalid payload
      }
    }
  };

  const onVisibilityOrFocus = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      checkStorageSnapshot();
    }
  };

  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', onVisibilityOrFocus);
  document.addEventListener('visibilitychange', onVisibilityOrFocus);

  return () => {
    try {
      ch?.close();
    } catch {
      // Ignore close failures
    }
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onVisibilityOrFocus);
    document.removeEventListener('visibilitychange', onVisibilityOrFocus);
  };
}
