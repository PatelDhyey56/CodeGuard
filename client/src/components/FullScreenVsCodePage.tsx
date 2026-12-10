import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { CodeReviewDetail, Repository } from '../types';
import { subscribeReviewUpdatesAcrossTabs } from '../utils/vscodeLauncher';
import { WebVsCodeReviewPanel } from './WebVsCodeReviewPanel';

interface FullScreenVsCodePageProps {
  reviewId: string;
  initialFilePath?: string | null;
  repositories: Repository[];
  onExitVsCode: () => void;
  onRefresh: () => void;
}

export function FullScreenVsCodePage({
  reviewId,
  initialFilePath = null,
  repositories,
  onExitVsCode,
  onRefresh,
}: FullScreenVsCodePageProps) {
  const [review, setReview] = useState<CodeReviewDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadReview = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getReviewDetail(reviewId);
      setReview(res.review);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load code review for Web VS Code.'
      );
    } finally {
      setLoading(false);
    }
  }, [reviewId]);

  useEffect(() => {
    void loadReview();
  }, [loadReview]);

  useEffect(() => {
    return subscribeReviewUpdatesAcrossTabs((payload) => {
      if (payload.reviewId === reviewId) {
        void loadReview();
      }
    });
  }, [reviewId, loadReview]);

  const repository = review
    ? repositories.find((r) => r.id === review.repositoryId) || null
    : null;

  if (loading && !review) {
    return (
      <div className="min-h-screen bg-[#1e1e1e] text-slate-300 flex items-center justify-center text-sm">
        Loading vscode.dev workbench...
      </div>
    );
  }

  if (error || !review) {
    return (
      <div className="min-h-screen bg-[#1e1e1e] text-slate-200 flex flex-col items-center justify-center p-6 gap-4">
        <div className="max-w-lg p-4 rounded-xl bg-rose-950/60 border border-rose-500/40 text-sm text-rose-200 text-center">
          {error || 'Review not found.'}
        </div>
        <button
          type="button"
          onClick={onExitVsCode}
          className="px-4 py-2 rounded bg-[#0e639c] hover:bg-[#1177bb] text-xs font-semibold text-white"
        >
          Back to CodeGuard Dashboard
        </button>
      </div>
    );
  }

  return (
    <WebVsCodeReviewPanel
      review={review}
      repository={repository}
      focusFilePath={initialFilePath}
      fullScreen
      onExitVsCode={onExitVsCode}
      onReloadReview={loadReview}
      reloadingReview={loading}
      onSuggestionsUpdated={(updated) => {
        setReview((prev) => (prev ? { ...prev, suggestions: updated } : prev));
      }}
      onCommitted={() => {
        loadReview();
        onRefresh();
      }}
    />
  );
}
