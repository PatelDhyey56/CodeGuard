import {
  CheckSquare,
  Database,
  FileWarning,
  GitBranch,
  KeyRound,
  Layers,
  Package,
  Server,
  ShieldAlert,
} from 'lucide-react';
import { MajorChangeArea, MajorProductionChange } from '../types';
import { SeverityBadge } from './Badges';

const AREA_META: Record<
  MajorChangeArea,
  { label: string; icon: React.ReactNode; badgeClass: string }
> = {
  database: {
    label: 'Database & Schema',
    icon: <Database className="w-3.5 h-3.5" />,
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  },
  infrastructure: {
    label: 'Infrastructure & CI/CD',
    icon: <Server className="w-3.5 h-3.5" />,
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  dependencies: {
    label: 'Dependencies & Runtime',
    icon: <Package className="w-3.5 h-3.5" />,
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  security_auth: {
    label: 'Auth & Security',
    icon: <ShieldAlert className="w-3.5 h-3.5" />,
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  configuration: {
    label: 'Config & Env Vars',
    icon: <KeyRound className="w-3.5 h-3.5" />,
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  },
  api_contracts: {
    label: 'API & Contracts',
    icon: <GitBranch className="w-3.5 h-3.5" />,
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  core_architecture: {
    label: 'Blast Radius & Deletions',
    icon: <Layers className="w-3.5 h-3.5" />,
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
};

export function MajorChangesPanel({
  majorChanges,
  emptyMessage = 'No major production-impacting areas (database, infrastructure, dependencies, auth, config, or high-blast-radius changes) were detected.',
}: {
  majorChanges: MajorProductionChange[];
  emptyMessage?: string;
}) {
  if (majorChanges.length === 0) {
    return (
      <div className="p-6 rounded-xl bg-emerald-950/15 border border-emerald-500/20 text-xs text-emerald-300 text-center">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {majorChanges.map((mc) => {
        const meta = AREA_META[mc.area] || AREA_META.core_architecture;
        return (
          <div
            key={mc.id}
            className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityBadge severity={mc.impactLevel} />
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${meta.badgeClass}`}
                >
                  {meta.icon}
                  {meta.label}
                </span>
                <h4 className="text-sm font-bold text-slate-100">{mc.title}</h4>
              </div>
              {mc.metrics && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                  {mc.metrics}
                </span>
              )}
            </div>

            <p className="text-xs text-slate-300">{mc.summary}</p>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-rose-950/20 border border-rose-500/20 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-rose-300">
                  <FileWarning className="w-3.5 h-3.5" />
                  How It Can Affect Production
                </div>
                <p className="text-slate-300 leading-relaxed">{mc.productionImpact}</p>
              </div>

              <div className="p-3 rounded-lg bg-emerald-950/20 border border-emerald-500/20 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckSquare className="w-3.5 h-3.5" />
                  Pre-Deploy Rollout Checklist
                </div>
                <ul className="space-y-1 text-slate-300">
                  {mc.rolloutChecklist.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <span className="text-emerald-400 mt-0.5">•</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {mc.affectedFiles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] text-slate-500 mr-1">Affected files:</span>
                {mc.affectedFiles.map((file) => (
                  <span
                    key={file}
                    className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] font-mono text-indigo-300"
                  >
                    {file}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
