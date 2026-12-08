import { Finding } from '../types';
import { SeverityBadge, formatCategoryLabel } from './Badges';

export function FindingsList({
  findings,
  emptyMessage = 'No findings match this filter. Passed checks cleanly.',
}: {
  findings: Finding[];
  emptyMessage?: string;
}) {
  if (findings.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-emerald-400/90 bg-emerald-950/15 border border-emerald-500/20 rounded-xl">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {findings.map((f) => (
        <div
          key={f.id}
          className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={f.severity} />
              <h4 className="text-sm font-semibold text-white">{f.title}</h4>
              <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                {formatCategoryLabel(f.category)}
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              {f.ruleId} • {f.source === 'ai_llm' ? 'AI Review' : 'Static Engine'}
            </span>
          </div>

          <div className="text-xs font-mono text-indigo-300">
            {f.filePath}
            {f.lineNumber ? `:${f.lineNumber}` : ''}
          </div>

          {f.codeSnippet && (
            <pre className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-mono text-rose-200 overflow-x-auto">
              {f.codeSnippet}
            </pre>
          )}

          <p className="text-xs text-slate-300">{f.description}</p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="p-2.5 rounded-lg bg-rose-950/20 border border-rose-500/20 text-xs">
              <span className="font-semibold text-rose-300 block mb-0.5">
                Production Impact
              </span>
              <span className="text-slate-300">{f.productionImpact}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-emerald-950/20 border border-emerald-500/20 text-xs">
              <span className="font-semibold text-emerald-300 block mb-0.5">
                Recommended Fix
              </span>
              <span className="text-slate-300">{f.recommendation}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
