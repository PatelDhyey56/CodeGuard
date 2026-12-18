import { useId } from 'react';
import {
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { GitProvider } from '../types';

export type LogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface CodeGuardLogoProps {
  size?: LogoSize;
  variant?: 'mark' | 'badge' | 'full';
  subtitle?: string;
  showStatusDot?: boolean;
  className?: string;
}

const SIZE_MAP: Record<
  LogoSize,
  { box: string; icon: number; title: string; subtitle: string; gap: string }
> = {
  xs: { box: 'w-7 h-7 rounded-lg', icon: 18, title: 'text-xs', subtitle: 'text-[10px]', gap: 'gap-2' },
  sm: { box: 'w-9 h-9 rounded-xl', icon: 22, title: 'text-sm', subtitle: 'text-[11px]', gap: 'gap-2.5' },
  md: { box: 'w-11 h-11 rounded-xl', icon: 28, title: 'text-base', subtitle: 'text-xs', gap: 'gap-3' },
  lg: { box: 'w-14 h-14 rounded-2xl', icon: 36, title: 'text-xl', subtitle: 'text-xs', gap: 'gap-3.5' },
  xl: { box: 'w-16 h-16 rounded-2xl', icon: 42, title: 'text-2xl', subtitle: 'text-sm', gap: 'gap-4' },
};

/**
 * Custom CodeGuard AI application emblem: protective shield enclosing code brackets
 * and an AI sentinel slash, styled to harmonize with the active global theme accent.
 */
export function CodeGuardMark({
  size = 24,
  className = '',
  showStatusDot = true,
}: {
  size?: number;
  className?: string;
  showStatusDot?: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const gradBg = `cg-bg-${uid}`;
  const gradShield = `cg-shield-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={gradBg} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--color-indigo-600)" />
          <stop offset="60%" stopColor="var(--color-indigo-500)" />
          <stop offset="100%" stopColor="var(--cg-accent-secondary, #06b6d4)" />
        </linearGradient>
        <linearGradient id={gradShield} x1="32" y1="12" x2="32" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
          <stop offset="100%" stopColor="#e0e7ff" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="16" fill={`url(#${gradBg})`} />
      <rect
        x="4.75"
        y="4.75"
        width="54.5"
        height="54.5"
        rx="15.25"
        stroke="#ffffff"
        strokeOpacity="0.24"
        strokeWidth="1.5"
      />
      <path
        d="M32 12.5L48 18.5V31.2C48 41.3 41.2 48.6 32 51.8C22.8 48.6 16 41.3 16 31.2V18.5L32 12.5Z"
        fill="#0f172a"
        fillOpacity="0.24"
        stroke={`url(#${gradShield})`}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="M27.5 26.5L22.5 31.5L27.5 36.5"
        stroke="#ffffff"
        strokeWidth="2.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M36.5 26.5L41.5 31.5L36.5 36.5"
        stroke="#ffffff"
        strokeWidth="2.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M33.5 24.5L30.5 38.5"
        stroke="#67e8f9"
        strokeWidth="2.7"
        strokeLinecap="round"
      />
      {showStatusDot && (
        <circle cx="47.5" cy="16.5" r="4.2" fill="#34d399" stroke="#ffffff" strokeWidth="1.6" />
      )}
    </svg>
  );
}

export function CodeGuardLogo({
  size = 'sm',
  variant = 'full',
  subtitle = 'Production Risk Guard',
  showStatusDot = true,
  className = '',
}: CodeGuardLogoProps) {
  const cfg = SIZE_MAP[size];

  if (variant === 'mark') {
    return (
      <CodeGuardMark
        size={cfg.icon}
        showStatusDot={showStatusDot}
        className={className}
      />
    );
  }

  if (variant === 'badge') {
    return (
      <div
        className={`${cfg.box} bg-indigo-500/12 border border-indigo-500/30 flex items-center justify-center shrink-0 shadow-sm ${className}`}
      >
        <CodeGuardMark size={cfg.icon} showStatusDot={showStatusDot} />
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center ${cfg.gap} min-w-0 ${className}`}>
      <div
        className={`${cfg.box} bg-indigo-500/12 border border-indigo-500/30 flex items-center justify-center shrink-0 shadow-sm`}
      >
        <CodeGuardMark size={cfg.icon} showStatusDot={showStatusDot} />
      </div>
      <div className="min-w-0">
        <div className={`font-bold ${cfg.title} text-slate-100 tracking-tight truncate flex items-center gap-1.5`}>
          <span>CodeGuard AI</span>
        </div>
        {subtitle && (
          <div className={`${cfg.subtitle} text-slate-400 truncate`}>{subtitle}</div>
        )}
      </div>
    </div>
  );
}

/**
 * Clean vector provider icon for GitHub, GitLab, and Local Folder workspaces.
 */
export function GitProviderAppIcon({
  provider,
  className = 'w-4 h-4',
}: {
  provider: GitProvider;
  className?: string;
}) {
  if (provider === 'local') {
    return <FolderOpen className={className} />;
  }
  if (provider === 'github') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
        />
      </svg>
    );
  }
  if (provider === 'gitlab') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
        <path d="M22.65 14.39L12 22.13 1.35 14.39a.84.84 0 0 1-.3-.94l1.22-3.78 2.44-7.51A.42.42 0 0 1 4.82 2a.43.43 0 0 1 .58 0 .42.42 0 0 1 .11.18l2.44 7.49h8.1l2.44-7.51A.42.42 0 0 1 18.6 2a.43.43 0 0 1 .58 0 .42.42 0 0 1 .11.18l2.44 7.51L23 13.45a.84.84 0 0 1-.35.94z" />
      </svg>
    );
  }
  return <GitBranch className={className} />;
}

export { GitCommitHorizontal, ShieldCheck, Sparkles };
