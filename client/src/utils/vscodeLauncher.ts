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
