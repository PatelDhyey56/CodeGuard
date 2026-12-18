import { Gauge } from 'lucide-react';
import { RiskScoreBreakdown } from '../types';

export function RiskScoreBreakdownCard({
  breakdown,
  riskScore,
}: {
  breakdown: RiskScoreBreakdown | null;
  riskScore: number;
}) {
  if (!breakdown) return null;

  return (
    <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
          <Gauge className="w-4 h-4 text-indigo-400" />
          Production Risk Score Breakdown
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
          <span>
            Review Cutoff:{' '}
            <strong className="text-amber-300">≥ {breakdown.reviewThreshold}</strong>
          </span>
          <span>
            Block Cutoff:{' '}
            <strong className="text-rose-400">≥ {breakdown.blockThreshold}</strong>
          </span>
          <span className="font-mono text-slate-100 font-bold">
            Final: {riskScore}/100
          </span>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="relative h-2 rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
        <div
          className={`h-full transition-all ${
            riskScore >= breakdown.blockThreshold
              ? 'bg-rose-500'
              : riskScore >= breakdown.reviewThreshold
              ? 'bg-amber-400'
              : 'bg-emerald-500'
          }`}
          style={{ width: `${Math.min(100, Math.max(0, riskScore))}%` }}
        />
      </div>

      {breakdown.factors.length === 0 ? (
        <div className="text-xs text-emerald-400/90">
          0 risk points accumulated across findings, major production areas, and blast radius.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {breakdown.factors.map((factor, idx) => (
            <div
              key={`${factor.label}-${idx}`}
              className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 text-xs"
            >
              <div className="min-w-0">
                <div className="font-medium text-slate-200">{factor.label}</div>
                <div className="text-[11px] text-slate-400 break-words">
                  {factor.detail}
                </div>
              </div>
              <span
                className={`font-mono font-bold shrink-0 ${
                  factor.points > 0
                    ? 'text-rose-300'
                    : factor.points < 0
                    ? 'text-emerald-300'
                    : 'text-slate-400'
                }`}
              >
                {factor.points > 0 ? `+${factor.points}` : factor.points}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
