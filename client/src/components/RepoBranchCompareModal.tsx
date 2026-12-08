import { GitCompare } from 'lucide-react';
import {
  CodeReviewListItem,
  CodingStandard,
  PublicSettings,
  Repository,
} from '../types';
import { ProviderBadge } from './Badges';
import { BranchCompareView } from './BranchCompareView';
import { ModalFrame } from './ModalFrame';

interface RepoBranchCompareModalProps {
  repository: Repository | null;
  repositories: Repository[];
  reviews: CodeReviewListItem[];
  standards: CodingStandard[];
  settings?: PublicSettings | null;
  defaultMdFolderPath?: string;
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
  settings = null,
  defaultMdFolderPath,
  onClose,
  onOpenOnboarding,
  onNavigateStandards,
  onRefresh,
}: RepoBranchCompareModalProps) {
  return (
    <ModalFrame
      open={Boolean(repository)}
      onClose={onClose}
      maxWidthClass="max-w-6xl"
      icon={<GitCompare className="w-5 h-5 text-indigo-400" />}
      title={
        repository ? (
          <>
            <span className="truncate">{repository.name} — Branch Compare &amp; Production Impact</span>
            <ProviderBadge provider={repository.provider} />
            <span className="text-xs font-mono font-normal text-slate-400">
              Default: {repository.defaultBranch}
            </span>
          </>
        ) : null
      }
    >
      {repository && (
        <BranchCompareView
          repositories={repositories}
          reviews={reviews}
          standards={standards}
          settings={settings}
          defaultMdFolderPath={defaultMdFolderPath}
          lockedRepository={repository}
          onOpenOnboarding={onOpenOnboarding}
          onNavigateStandards={() => {
            onClose();
            onNavigateStandards();
          }}
          onRefresh={onRefresh}
        />
      )}
    </ModalFrame>
  );
}
