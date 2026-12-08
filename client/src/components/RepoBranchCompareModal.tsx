import { GitCompare, X } from 'lucide-react';
import { CodeReviewListItem, CodingStandard, Repository } from '../types';
import { ProviderBadge } from './Badges';
import { BranchCompareView } from './BranchCompareView';

interface RepoBranchCompareModalProps {
  repository: Repository | null;
  repositories: Repository[];
  reviews: CodeReviewListItem[];
  standards: CodingStandard[];
  onClose: () => void;
  onOpenOnboarding: () => void;
  onNavigateStandards: () => void;
  onRefresh: () => void;
}

export function RepoBranchCompareModal({
  repository,
  repositories,
  reviews,
  standards,
  onClose,
  onOpenOnboarding,
  onNavigateStandards,
  onRefresh,
}: RepoBranchCompareModalProps) {
  if (!repository) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-6">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-6xl max-h-[92vh] flex flex-col shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <GitCompare className="w-5 h-5 text-indigo-400" />
            <h2 className="text-base font-bold text-white">
              {repository.name} — Branch Compare & Production Impact
            </h2>
            <ProviderBadge provider={repository.provider} />
            <span className="text-xs font-mono text-slate-400">
              Default: {repository.defaultBranch}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1">
          <BranchCompareView
            repositories={repositories}
            reviews={reviews}
            standards={standards}
            lockedRepository={repository}
            onOpenOnboarding={onOpenOnboarding}
            onNavigateStandards={() => {
              onClose();
              onNavigateStandards();
            }}
            onRefresh={onRefresh}
          />
        </div>
      </div>
    </div>
  );
}
