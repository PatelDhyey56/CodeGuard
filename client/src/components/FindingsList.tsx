import { Code2, ExternalLink } from 'lucide-react';
import { Finding } from '../types';
import { SeverityBadge, formatCategoryLabel } from './Badges';

export function FindingsList({
  findings,
  emptyMessage = 'No findings match this filter. Passed checks cleanly.',
  onOpenInVsCode,
  onOpenAllInVsCode,
  onOpenInNewTab,
}: {
  findings: Finding[];
  emptyMessage?: string;
  onOpenInVsCode?: (finding: Finding) => void;
  onOpenAllInVsCode?: () => void;
  onOpenInNewTab?: (finding?: Finding) => void;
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
      {(onOpenAllInVsCode || onOpenInNewTab) && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-sky-950/30 border border-sky-500/35">
          <div className="text-xs text-sky-200">
            Inspect side-by-side suggested diffs with upper &amp; lower code lines, approve or reject changes, and create 1 commit or download updated code.
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenAllInVsCode && (
              <button
                type="button"
                onClick={onOpenAllInVsCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-sky-500/40 text-xs font-semibold text-sky-200"
              >
                <Code2 className="w-3.5 h-3.5" />
                Inline VS Code Diff
              </button>
            )}
            {onOpenInNewTab && (
              <button
                type="button"
                onClick={() => onOpenInNewTab()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Web VS Code (New Tab)
              </button>
            )}
          </div>
        </div>
      )}
      {findings.map((f) => (
        <div
          key={f.id}
          className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={f.severity} />
              <h4 className="text-sm font-semibold text-slate-100">{f.title}</h4>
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
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className="font-semibold text-emerald-300">
                  Recommended Fix
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {onOpenInVsCode && (
                    <button
                      type="button"
                      onClick={() => onOpenInVsCode(f)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-600/20 hover:bg-sky-600 text-sky-200 hover:text-white border border-sky-500/40 text-[10px] font-semibold transition-colors"
                    >
                      <Code2 className="w-3 h-3" />
                      Inline VS Code
                    </button>
                  )}
                  {onOpenInNewTab && (
                    <button
                      type="button"
                      onClick={() => onOpenInNewTab(f)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold transition-colors"
                    >
                      <ExternalLink className="w-3 h-3" />
                      VS Code (New Tab)
                    </button>
                  )}
                </div>
              </div>
              <span className="text-slate-300">{f.recommendation}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
