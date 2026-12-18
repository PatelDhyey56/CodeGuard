import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { ProductionVerdict, RiskScoringPolicy } from '../types';

export const DEFAULT_RISK_POLICY: RiskScoringPolicy = {
  blockCriticalCount: 1,
  blockHighCount: 4,
  blockMediumCount: 0,
  blockLowCount: 0,
  reviewCriticalCount: 1,
  reviewHighCount: 1,
  reviewMediumCount: 3,
  reviewLowCount: 0,
  blockOnCriticalAreaChanges: false,
  reviewOnMajorChanges: true,
  maxDeletedFilesBeforeBlock: 0,
  criticalWeight: 45,
  highWeight: 20,
  mediumWeight: 8,
  lowWeight: 2,
  blockThreshold: 70,
  reviewThreshold: 25,
};

interface PolicyPreset {
  id: string;
  label: string;
  optionText: string;
  description: string;
  values: Pick<
    RiskScoringPolicy,
    | 'blockCriticalCount'
    | 'blockHighCount'
    | 'blockMediumCount'
    | 'blockLowCount'
    | 'reviewCriticalCount'
    | 'reviewHighCount'
    | 'reviewMediumCount'
    | 'reviewLowCount'
    | 'blockOnCriticalAreaChanges'
    | 'reviewOnMajorChanges'
    | 'maxDeletedFilesBeforeBlock'
  >;
}

const POLICY_PRESETS: PolicyPreset[] = [
  {
    id: 'balanced',
    label: 'Balanced (Recommended)',
    optionText: 'Balanced (Recommended) — Block 1+ critical or 4+ high',
    description:
      'Blocks 1+ critical or 4+ high issues; asks for review on 1+ high, 3+ medium, or major changes.',
    values: {
      blockCriticalCount: 1,
      blockHighCount: 4,
      blockMediumCount: 0,
      blockLowCount: 0,
      reviewCriticalCount: 1,
      reviewHighCount: 1,
      reviewMediumCount: 3,
      reviewLowCount: 0,
      blockOnCriticalAreaChanges: false,
      reviewOnMajorChanges: true,
      maxDeletedFilesBeforeBlock: 0,
    },
  },
  {
    id: 'strict',
    label: 'Strict',
    optionText: 'Strict — Block 1+ critical, 2+ high, or critical area edits',
    description:
      'High-safety mode: blocks 1+ critical, 2+ high, 6+ medium, 5+ deleted files, or critical infra/auth edits.',
    values: {
      blockCriticalCount: 1,
      blockHighCount: 2,
      blockMediumCount: 6,
      blockLowCount: 0,
      reviewCriticalCount: 1,
      reviewHighCount: 1,
      reviewMediumCount: 2,
      reviewLowCount: 5,
      blockOnCriticalAreaChanges: true,
      reviewOnMajorChanges: true,
      maxDeletedFilesBeforeBlock: 5,
    },
  },
  {
    id: 'relaxed',
    label: 'Relaxed',
    optionText: 'Relaxed — Block 2+ critical or 6+ high',
    description:
      'Low-friction mode for fast iteration: blocks only on 2+ critical or 6+ high issues.',
    values: {
      blockCriticalCount: 2,
      blockHighCount: 6,
      blockMediumCount: 0,
      blockLowCount: 0,
      reviewCriticalCount: 1,
      reviewHighCount: 2,
      reviewMediumCount: 5,
      reviewLowCount: 0,
      blockOnCriticalAreaChanges: false,
      reviewOnMajorChanges: false,
      maxDeletedFilesBeforeBlock: 0,
    },
  },
  {
    id: 'advisory',
    label: 'Review Only',
    optionText: 'Review Only — Never auto-block, only flag for review',
    description:
      'Advisory mode: turns off automatic release blocking while flagging critical, high, and medium issues for review.',
    values: {
      blockCriticalCount: 0,
      blockHighCount: 0,
      blockMediumCount: 0,
      blockLowCount: 0,
      reviewCriticalCount: 1,
      reviewHighCount: 1,
      reviewMediumCount: 3,
      reviewLowCount: 0,
      blockOnCriticalAreaChanges: false,
      reviewOnMajorChanges: true,
      maxDeletedFilesBeforeBlock: 0,
    },
  },
];

function isPresetActive(policy: RiskScoringPolicy, preset: PolicyPreset): boolean {
  const v = preset.values;
  return (
    (policy.blockCriticalCount ?? 1) === v.blockCriticalCount &&
    (policy.blockHighCount ?? 4) === v.blockHighCount &&
    (policy.blockMediumCount ?? 0) === v.blockMediumCount &&
    (policy.blockLowCount ?? 0) === v.blockLowCount &&
    (policy.reviewCriticalCount ?? 1) === v.reviewCriticalCount &&
    (policy.reviewHighCount ?? 1) === v.reviewHighCount &&
    (policy.reviewMediumCount ?? 3) === v.reviewMediumCount &&
    (policy.reviewLowCount ?? 0) === v.reviewLowCount &&
    Boolean(policy.blockOnCriticalAreaChanges) === v.blockOnCriticalAreaChanges &&
    (policy.reviewOnMajorChanges ?? true) === v.reviewOnMajorChanges &&
    (policy.maxDeletedFilesBeforeBlock ?? 0) === v.maxDeletedFilesBeforeBlock
  );
}

const STANDARD_LIMIT_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 10, 15, 20];

interface LimitSelectProps {
  value: number;
  max: number;
  unitLabel?: string;
  onChange: (next: number) => void;
}

function LimitSelect({
  value,
  max,
  unitLabel = 'issue',
  onChange,
}: LimitSelectProps) {
  const [customMode, setCustomMode] = useState(
    () => value > 0 && !STANDARD_LIMIT_OPTIONS.includes(value)
  );
  const showCustomInput =
    customMode || (value > 0 && !STANDARD_LIMIT_OPTIONS.includes(value));

  return (
    <div className="flex items-center gap-2">
      <select
        value={showCustomInput ? 'custom' : String(value)}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === 'custom') {
            setCustomMode(true);
            if (value <= 0) onChange(1);
          } else {
            setCustomMode(false);
            onChange(Number(raw));
          }
        }}
        className={`w-full sm:w-44 px-3 py-1.5 rounded-lg border text-xs transition-colors focus:outline-none ${
          value === 0
            ? 'bg-slate-950/60 border-slate-800 text-slate-400'
            : 'bg-slate-950 border-slate-700 text-slate-100'
        }`}
      >
        <option value="0">Off</option>
        {STANDARD_LIMIT_OPTIONS.filter((n) => n > 0 && n <= max).map((n) => (
          <option key={n} value={String(n)}>
            {n}+ {unitLabel}
            {n === 1 ? '' : 's'}
          </option>
        ))}
        <option value="custom">Custom...</option>
      </select>

      {showCustomInput && (
        <input
          type="number"
          min={1}
          max={max}
          value={value || 1}
          onChange={(e) => {
            const parsed = Math.round(Number(e.target.value));
            if (!Number.isFinite(parsed)) return;
            onChange(Math.max(1, Math.min(max, parsed)));
          }}
          className="w-20 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 focus:outline-none"
        />
      )}
    </div>
  );
}

function PolicySwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 ${
        checked ? 'bg-indigo-600' : 'bg-slate-700'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-150 ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function evaluateSampleVerdict(
  policy: RiskScoringPolicy,
  sample: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    deleted: number;
    criticalArea: boolean;
  }
): { verdict: ProductionVerdict; reason: string } {
  const bc = policy.blockCriticalCount ?? 1;
  const bh = policy.blockHighCount ?? 4;
  const bm = policy.blockMediumCount ?? 0;
  const bl = policy.blockLowCount ?? 0;
  const md = policy.maxDeletedFilesBeforeBlock ?? 0;

  if (bc > 0 && sample.critical >= bc) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.critical} critical issue(s) reached the block limit (${bc}+).`,
    };
  }
  if (bh > 0 && sample.high >= bh) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.high} high issue(s) reached the block limit (${bh}+).`,
    };
  }
  if (bm > 0 && sample.medium >= bm) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.medium} medium issue(s) reached the block limit (${bm}+).`,
    };
  }
  if (bl > 0 && sample.low >= bl) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.low} low issue(s) reached the block limit (${bl}+).`,
    };
  }
  if (policy.blockOnCriticalAreaChanges && sample.criticalArea) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: 'Critical infrastructure/auth changes are set to block release.',
    };
  }
  if (md > 0 && sample.deleted >= md) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.deleted} deleted file(s) reached the block limit (${md}+).`,
    };
  }

  const rc = policy.reviewCriticalCount ?? 1;
  const rh = policy.reviewHighCount ?? 1;
  const rm = policy.reviewMediumCount ?? 3;
  const rl = policy.reviewLowCount ?? 0;

  if (rc > 0 && sample.critical >= rc) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: `${sample.critical} critical issue(s) require review (${rc}+).`,
    };
  }
  if (rh > 0 && sample.high >= rh) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: `${sample.high} high issue(s) require review (${rh}+).`,
    };
  }
  if (rm > 0 && sample.medium >= rm) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: `${sample.medium} medium issue(s) require review (${rm}+).`,
    };
  }
  if (rl > 0 && sample.low >= rl) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: `${sample.low} low issue(s) require review (${rl}+).`,
    };
  }
  if ((policy.reviewOnMajorChanges ?? true) && sample.criticalArea) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: 'Major area edits are set to require review.',
    };
  }

  return {
    verdict: 'SAFE_TO_DEPLOY',
    reason: 'Within all limits — ready to deploy.',
  };
}

export function RiskPolicyPanel({
  policy,
  onChange,
  onReset,
}: {
  policy: RiskScoringPolicy;
  onChange: (next: RiskScoringPolicy) => void;
  onReset: () => void;
}) {
  const [showTester, setShowTester] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sample, setSample] = useState({
    critical: 0,
    high: 1,
    medium: 2,
    low: 0,
    deleted: 0,
    criticalArea: false,
  });

  const activePreset = POLICY_PRESETS.find((preset) =>
    isPresetActive(policy, preset)
  );

  const severityRows = [
    {
      key: 'critical',
      label: 'Critical',
      dotClass: 'bg-rose-400',
      hint: 'Secrets, auth bypass, crashes, data loss',
      reviewField: 'reviewCriticalCount' as const,
      blockField: 'blockCriticalCount' as const,
      defaultReview: 1,
      defaultBlock: 1,
      max: 50,
    },
    {
      key: 'high',
      label: 'High',
      dotClass: 'bg-orange-400',
      hint: 'Runtime errors, unsafe queries, XSS',
      reviewField: 'reviewHighCount' as const,
      blockField: 'blockHighCount' as const,
      defaultReview: 1,
      defaultBlock: 4,
      max: 100,
    },
    {
      key: 'medium',
      label: 'Medium',
      dotClass: 'bg-amber-400',
      hint: 'Validation gaps, edge-case bugs, type bypasses',
      reviewField: 'reviewMediumCount' as const,
      blockField: 'blockMediumCount' as const,
      defaultReview: 3,
      defaultBlock: 0,
      max: 200,
    },
    {
      key: 'low',
      label: 'Low',
      dotClass: 'bg-sky-400',
      hint: 'Code style, lint cleanup, minor refactors',
      reviewField: 'reviewLowCount' as const,
      blockField: 'blockLowCount' as const,
      defaultReview: 0,
      defaultBlock: 0,
      max: 500,
    },
  ];

  const conflicts = severityRows.filter((row) => {
    const rev = policy[row.reviewField] ?? row.defaultReview;
    const blk = policy[row.blockField] ?? row.defaultBlock;
    return rev > 0 && blk > 0 && blk < rev;
  });

  const alignConflicts = () => {
    const next = { ...policy };
    for (const row of conflicts) {
      const blk = next[row.blockField] ?? row.defaultBlock;
      if (blk > 0) next[row.reviewField] = blk;
    }
    onChange(next);
  };

  const simEval = evaluateSampleVerdict(policy, sample);

  return (
    <div className="space-y-4">
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl divide-y divide-slate-800/80 cg-card">
        {/* Card Header */}
        <div className="p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Release &amp; Risk Policy
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Define when reviews pass, require manual approval, or block deployment across your owned repositories.
            </p>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-slate-950/60 hover:bg-slate-800 text-xs font-medium text-slate-300 hover:text-slate-100 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
        </div>

        {/* Issue Thresholds Section (includes Policy Preset Dropdown) */}
        <div className="p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold text-slate-100">
                Issue Thresholds
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Pick a preset or fine-tune each severity limit below. Changing a preset updates all thresholds and guardrails below.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
              <label
                htmlFor="risk-policy-preset"
                className="text-xs font-medium text-slate-300 whitespace-nowrap"
              >
                Policy Preset:
              </label>
              <select
                id="risk-policy-preset"
                value={activePreset ? activePreset.id : 'custom'}
                onChange={(e) => {
                  const chosen = POLICY_PRESETS.find((p) => p.id === e.target.value);
                  if (chosen) {
                    onChange({ ...policy, ...chosen.values });
                  }
                }}
                className="w-full sm:w-80 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-medium text-slate-100 focus:outline-none"
              >
                {POLICY_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.optionText}
                  </option>
                ))}
                {!activePreset && (
                  <option value="custom">
                    Custom — Manually edited rules
                  </option>
                )}
              </select>
            </div>
          </div>

          <div className="px-3.5 py-2.5 rounded-lg bg-slate-950/60 border border-slate-800/90 text-[11px] text-slate-300">
            <span className="font-semibold text-indigo-300">
              {activePreset ? activePreset.label : 'Custom Policy'}:
            </span>{' '}
            {activePreset
              ? activePreset.description
              : 'You are using custom issue counts or guardrails. Select any preset above to revert to a standard template.'}
          </div>

          {conflicts.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-500/40 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  For {conflicts.map((c) => c.label).join(', ')}, Block is lower than Review, so commits will jump straight to Blocked.
                </span>
              </div>
              <button
                type="button"
                onClick={alignConflicts}
                className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-[11px] font-medium text-amber-100"
              >
                Align limits
              </button>
            </div>
          )}

          <div className="rounded-lg border border-slate-800 overflow-hidden">
            <div className="hidden sm:grid sm:grid-cols-12 gap-4 px-4 py-2.5 bg-slate-950/60 border-b border-slate-800 text-[11px] font-medium text-slate-400">
              <div className="col-span-5">Issue Severity</div>
              <div className="col-span-3">Ask for Review</div>
              <div className="col-span-4">Block Release</div>
            </div>

            <div className="divide-y divide-slate-800/80">
              {severityRows.map((row) => {
                const reviewVal = policy[row.reviewField] ?? row.defaultReview;
                const blockVal = policy[row.blockField] ?? row.defaultBlock;
                return (
                  <div
                    key={row.key}
                    className="px-4 py-3 grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-4 items-center"
                  >
                    <div className="sm:col-span-5">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${row.dotClass}`} />
                        <span className="text-xs font-semibold text-slate-100">
                          {row.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 pl-4">
                        {row.hint}
                      </p>
                    </div>

                    <div className="sm:col-span-3 flex sm:block items-center justify-between gap-2">
                      <span className="sm:hidden text-[11px] text-slate-400">
                        Ask for Review:
                      </span>
                      <LimitSelect
                        value={reviewVal}
                        max={row.max}
                        onChange={(next) =>
                          onChange({ ...policy, [row.reviewField]: next })
                        }
                      />
                    </div>

                    <div className="sm:col-span-4 flex sm:block items-center justify-between gap-2">
                      <span className="sm:hidden text-[11px] text-slate-400">
                        Block Release:
                      </span>
                      <LimitSelect
                        value={blockVal}
                        max={row.max}
                        onChange={(next) =>
                          onChange({ ...policy, [row.blockField]: next })
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Section: Guardrails & File Rules (clean switches) */}
        <div className="p-5 space-y-3">
          <div>
            <h3 className="text-xs font-semibold text-slate-100">
              Release Guardrails
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Toggle extra protections for sensitive production areas and bulk file deletions.
            </p>
          </div>

          <div className="rounded-lg border border-slate-800 divide-y divide-slate-800/80">
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-100">
                  Block critical area changes
                </div>
                <div className="text-[11px] text-slate-400">
                  Automatically block releases that modify critical database, auth, or container files.
                </div>
              </div>
              <PolicySwitch
                checked={Boolean(policy.blockOnCriticalAreaChanges)}
                ariaLabel="Block critical area changes"
                onChange={(next) =>
                  onChange({
                    ...policy,
                    blockOnCriticalAreaChanges: next,
                  })
                }
              />
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-100">
                  Flag major changes for review
                </div>
                <div className="text-[11px] text-slate-400">
                  Ask for manual review when dependencies, environment configs, or API contracts change.
                </div>
              </div>
              <PolicySwitch
                checked={policy.reviewOnMajorChanges ?? true}
                ariaLabel="Flag major changes for review"
                onChange={(next) =>
                  onChange({
                    ...policy,
                    reviewOnMajorChanges: next,
                  })
                }
              />
            </div>

            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-100">
                  Block bulk source file deletions
                </div>
                <div className="text-[11px] text-slate-400">
                  Stop release when too many non-test source files are deleted in one commit.
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {(policy.maxDeletedFilesBeforeBlock ?? 0) > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                    <span>Limit:</span>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={policy.maxDeletedFilesBeforeBlock ?? 5}
                      onChange={(e) => {
                        const parsed = Math.round(Number(e.target.value));
                        if (!Number.isFinite(parsed)) return;
                        onChange({
                          ...policy,
                          maxDeletedFilesBeforeBlock: Math.max(
                            1,
                            Math.min(500, parsed)
                          ),
                        });
                      }}
                      className="w-16 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-center text-slate-100 focus:outline-none"
                    />
                    <span className="text-slate-400">files</span>
                  </label>
                )}
                <PolicySwitch
                  checked={(policy.maxDeletedFilesBeforeBlock ?? 0) > 0}
                  ariaLabel="Block bulk source file deletions"
                  onChange={(next) =>
                    onChange({
                      ...policy,
                      maxDeletedFilesBeforeBlock: next ? 5 : 0,
                    })
                  }
                />
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Section: Quick Policy Test & Advanced Score Weights */}
        <div className="divide-y divide-slate-800/80">
          <div>
            <button
              type="button"
              onClick={() => setShowTester((v) => !v)}
              className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-950/35 transition-colors"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                {showTester ? (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                )}
                <span>Test Policy Behavior</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  simEval.verdict === 'BLOCK_PRODUCTION'
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                    : simEval.verdict === 'NEEDS_REVIEW'
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                      : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                }`}
              >
                Sample: {simEval.verdict.replace(/_/g, ' ')}
              </span>
            </button>

            {showTester && (
              <div className="px-5 pb-5 pt-3 space-y-3 bg-slate-950/30 border-t border-slate-800/60">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs items-end">
                  {(
                    [
                      ['critical', 'Critical Issues'],
                      ['high', 'High Issues'],
                      ['medium', 'Medium Issues'],
                      ['low', 'Low Issues'],
                      ['deleted', 'Deleted Files'],
                    ] as const
                  ).map(([field, label]) => (
                    <label key={field} className="block space-y-1">
                      <span className="text-[11px] text-slate-400">{label}</span>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={sample[field]}
                        onChange={(e) => {
                          const val = Math.max(
                            0,
                            Math.round(Number(e.target.value) || 0)
                          );
                          setSample((s) => ({ ...s, [field]: val }));
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                      />
                    </label>
                  ))}

                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 h-[34px]">
                    <span className="text-[11px] text-slate-300">
                      Critical Area
                    </span>
                    <PolicySwitch
                      checked={sample.criticalArea}
                      ariaLabel="Simulate critical area edit"
                      onChange={(next) =>
                        setSample((s) => ({ ...s, criticalArea: next }))
                      }
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs">
                  <div className="flex items-center gap-2 text-slate-300">
                    {simEval.verdict === 'SAFE_TO_DEPLOY' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : simEval.verdict === 'NEEDS_REVIEW' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <span>{simEval.reason}</span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                      simEval.verdict === 'BLOCK_PRODUCTION'
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                        : simEval.verdict === 'NEEDS_REVIEW'
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                          : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    }`}
                  >
                    {simEval.verdict.replace(/_/g, ' ')}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-950/35 transition-colors"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                {showAdvanced ? (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                )}
                <span>Score Weights &amp; Thresholds (Advanced)</span>
              </div>
              <span className="text-[11px] text-slate-400">
                Weights {policy.criticalWeight}/{policy.highWeight}/{policy.mediumWeight}/{policy.lowWeight} • Floors {policy.reviewThreshold}/{policy.blockThreshold}
              </span>
            </button>

            {showAdvanced && (
              <div className="px-5 pb-5 pt-3 space-y-3 bg-slate-950/30 border-t border-slate-800/60">
                <p className="text-[11px] text-slate-400">
                  Points added per issue to calculate the 0–100 Risk Score and minimum score floors.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {(
                    [
                      ['criticalWeight', 'Critical Weight', 0, 100],
                      ['highWeight', 'High Weight', 0, 100],
                      ['mediumWeight', 'Medium Weight', 0, 50],
                      ['lowWeight', 'Low Weight', 0, 25],
                      ['reviewThreshold', 'Review Floor', 1, 99],
                      ['blockThreshold', 'Block Floor', 1, 100],
                    ] as const
                  ).map(([field, label, min, max]) => (
                    <label key={field} className="block space-y-1">
                      <span className="text-[11px] text-slate-400">{label}</span>
                      <input
                        type="number"
                        min={min}
                        max={max}
                        value={policy[field]}
                        onChange={(e) => {
                          const parsed = Math.round(Number(e.target.value));
                          if (!Number.isFinite(parsed)) return;
                          onChange({
                            ...policy,
                            [field]: Math.max(min, Math.min(max, parsed)),
                          });
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
