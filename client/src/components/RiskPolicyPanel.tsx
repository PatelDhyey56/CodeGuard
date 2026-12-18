import { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  FileWarning,
  Gauge,
  Info,
  Minus,
  Plus,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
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
  tag: string;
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
    id: 'strict',
    label: 'Strict Production',
    tag: 'High Safety',
    description: 'Blocks on 1 Critical, 2 High, or critical DB/Infra edits.',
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
    id: 'balanced',
    label: 'Balanced',
    tag: 'Recommended',
    description: 'Blocks on 1 Critical or 4 High; reviews on 1 High or 3 Medium.',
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
    id: 'relaxed',
    label: 'Relaxed / Advisory',
    tag: 'Low Friction',
    description: 'Blocks only on 2+ Critical or 6+ High; fewer interruptions.',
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

interface CountStepperProps {
  value: number;
  max: number;
  accent: 'rose' | 'amber' | 'slate';
  onChange: (next: number) => void;
}

function CountStepper({ value, max, accent, onChange }: CountStepperProps) {
  const isDisabled = value <= 0;
  const activeBorder =
    accent === 'rose'
      ? 'border-rose-500/40 bg-rose-950/25'
      : accent === 'amber'
        ? 'border-amber-500/40 bg-amber-950/25'
        : 'border-slate-700 bg-slate-900';
  const activeText =
    accent === 'rose'
      ? 'text-rose-200'
      : accent === 'amber'
        ? 'text-amber-200'
        : 'text-slate-100';

  return (
    <div className="flex items-center gap-1.5">
      <div
        className={`inline-flex items-center rounded-lg border overflow-hidden transition-colors ${
          isDisabled
            ? 'border-slate-800 bg-slate-950/70'
            : activeBorder
        }`}
      >
        <button
          type="button"
          onClick={() => onChange(Math.max(0, value - 1))}
          disabled={value <= 0}
          title="Decrease count"
          className="px-2 py-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 disabled:opacity-30 transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        {isDisabled ? (
          <button
            type="button"
            onClick={() => onChange(1)}
            className="px-2.5 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-200 min-w-[54px] text-center"
            title="Click to enable with 1 issue"
          >
            Off
          </button>
        ) : (
          <input
            type="number"
            min={0}
            max={max}
            value={value}
            onChange={(e) => {
              const parsed = Math.round(Number(e.target.value));
              onChange(
                Number.isFinite(parsed)
                  ? Math.max(0, Math.min(max, parsed))
                  : 0
              );
            }}
            className={`w-12 bg-transparent text-center text-xs font-bold focus:outline-none ${activeText}`}
          />
        )}

        <button
          type="button"
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          title="Increase count"
          className="px-2 py-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 disabled:opacity-30 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {!isDisabled && (
        <button
          type="button"
          onClick={() => onChange(0)}
          className="text-[10px] px-1.5 py-1 rounded text-slate-500 hover:text-slate-200 hover:bg-slate-800 transition-colors"
          title="Turn rule off"
        >
          Turn off
        </button>
      )}
    </div>
  );
}

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  color: 'rose' | 'amber';
}

function ToggleSwitch({ checked, onChange, color }: ToggleSwitchProps) {
  const onBg = color === 'rose' ? 'bg-rose-600' : 'bg-amber-500';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
        checked ? onBg : 'bg-slate-700'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function evaluatePreviewVerdict(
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
      reason: `${sample.critical} Critical issue(s) reached your block rule (≥ ${bc}).`,
    };
  }
  if (bh > 0 && sample.high >= bh) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.high} High issue(s) reached your block rule (≥ ${bh}).`,
    };
  }
  if (bm > 0 && sample.medium >= bm) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.medium} Medium issue(s) reached your block rule (≥ ${bm}).`,
    };
  }
  if (bl > 0 && sample.low >= bl) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.low} Low issue(s) reached your block rule (≥ ${bl}).`,
    };
  }
  if (policy.blockOnCriticalAreaChanges && sample.criticalArea) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: 'Critical production area change blocked by your area rule.',
    };
  }
  if (md > 0 && sample.deleted >= md) {
    return {
      verdict: 'BLOCK_PRODUCTION',
      reason: `${sample.deleted} deleted source file(s) reached your limit (≥ ${md}).`,
    };
  }

  const rc = policy.reviewCriticalCount ?? 1;
  const rh = policy.reviewHighCount ?? 1;
  const rm = policy.reviewMediumCount ?? 3;
  const rl = policy.reviewLowCount ?? 0;

  if (rc > 0 && sample.critical >= rc) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: `${sample.critical} Critical issue(s) flagged for review (≥ ${rc}).`,
    };
  }
  if (rh > 0 && sample.high >= rh) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: `${sample.high} High issue(s) flagged for review (≥ ${rh}).`,
    };
  }
  if (rm > 0 && sample.medium >= rm) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: `${sample.medium} Medium issue(s) flagged for review (≥ ${rm}).`,
    };
  }
  if (rl > 0 && sample.low >= rl) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: `${sample.low} Low issue(s) flagged for review (≥ ${rl}).`,
    };
  }
  if ((policy.reviewOnMajorChanges ?? true) && sample.criticalArea) {
    return {
      verdict: 'NEEDS_REVIEW',
      reason: 'Major production area change flagged for review.',
    };
  }

  return {
    verdict: 'SAFE_TO_DEPLOY',
    reason: 'Below all Review and Block limits — safe to deploy.',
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
  const [simCounts, setSimCounts] = useState({
    critical: 0,
    high: 1,
    medium: 2,
    low: 1,
    deleted: 0,
    criticalArea: false,
  });

  const activePreset = POLICY_PRESETS.find((preset) =>
    isPresetActive(policy, preset)
  );

  const severityRows: Array<{
    key: 'critical' | 'high' | 'medium' | 'low';
    label: string;
    badgeClass: string;
    description: string;
    blockField:
      | 'blockCriticalCount'
      | 'blockHighCount'
      | 'blockMediumCount'
      | 'blockLowCount';
    reviewField:
      | 'reviewCriticalCount'
      | 'reviewHighCount'
      | 'reviewMediumCount'
      | 'reviewLowCount';
    defaultBlock: number;
    defaultReview: number;
    max: number;
  }> = [
    {
      key: 'critical',
      label: 'Critical Issues',
      badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
      description: 'Security leaks, production crashes, data corruption, broken auth.',
      blockField: 'blockCriticalCount',
      reviewField: 'reviewCriticalCount',
      defaultBlock: 1,
      defaultReview: 1,
      max: 50,
    },
    {
      key: 'high',
      label: 'High Issues',
      badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
      description: 'Runtime exceptions, null dereferences, unsafe queries, race bugs.',
      blockField: 'blockHighCount',
      reviewField: 'reviewHighCount',
      defaultBlock: 4,
      defaultReview: 1,
      max: 100,
    },
    {
      key: 'medium',
      label: 'Medium Issues',
      badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
      description: 'Missing guards, reliability edge cases, validation gaps.',
      blockField: 'blockMediumCount',
      reviewField: 'reviewMediumCount',
      defaultBlock: 0,
      defaultReview: 3,
      max: 200,
    },
    {
      key: 'low',
      label: 'Low Issues',
      badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
      description: 'Code quality suggestions, maintainability, minor cleanup.',
      blockField: 'blockLowCount',
      reviewField: 'reviewLowCount',
      defaultBlock: 0,
      defaultReview: 0,
      max: 500,
    },
  ];

  const activeBlockChips = severityRows
    .map((row) => ({
      label: row.label.replace(' Issues', ''),
      val: policy[row.blockField] ?? row.defaultBlock,
    }))
    .filter((x) => x.val > 0);

  const activeReviewChips = severityRows
    .map((row) => ({
      label: row.label.replace(' Issues', ''),
      val: policy[row.reviewField] ?? row.defaultReview,
    }))
    .filter((x) => x.val > 0);

  const simEval = evaluatePreviewVerdict(policy, simCounts);

  return (
    <div className="space-y-5">
      {/* Header + Presets Card */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Gauge className="w-4 h-4 text-rose-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Release &amp; Risk Policy
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                {activePreset ? `${activePreset.label} Preset` : 'Custom Rules'}
              </span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Set simple issue counts for when CodeGuard should pass a commit, ask for review, or block deployment.
            </p>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-300 hover:text-slate-100 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
        </div>

        <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-indigo-950/30 border border-indigo-500/30 text-xs text-indigo-100">
          <Info className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
          <span>
            This policy applies to <strong>all projects you own</strong>. Whenever you save changes here, CodeGuard automatically updates your owned project statuses and syncs their project <code className="font-mono text-indigo-200">.md</code> context files.
          </span>
        </div>

        {/* Preset Picker */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {POLICY_PRESETS.map((preset) => {
            const active = activePreset?.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChange({ ...policy, ...preset.values })}
                className={`text-left p-3.5 rounded-xl border transition-all ${
                  active
                    ? 'bg-indigo-600/15 border-indigo-500/60 shadow-sm'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100">
                    {preset.label}
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                      active
                        ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {active ? 'Active' : preset.tag}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                  {preset.description}
                </p>
              </button>
            );
          })}
        </div>

        {/* 3 Clear Verdict Outcomes */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl bg-emerald-950/20 border border-emerald-500/30 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Safe to Deploy
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Approved automatically when issues stay under every Review and Block limit below.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-amber-950/20 border border-amber-500/30 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Needs Review When
            </div>
            <div className="flex flex-wrap gap-1.5">
              {activeReviewChips.map((chip) => (
                <span
                  key={chip.label}
                  className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-200 font-medium"
                >
                  {chip.val}+ {chip.label}
                </span>
              ))}
              {(policy.reviewOnMajorChanges ?? true) && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-200 font-medium">
                  Major Area Edit
                </span>
              )}
              {activeReviewChips.length === 0 &&
                !(policy.reviewOnMajorChanges ?? true) && (
                  <span className="text-[11px] text-slate-400">
                    All review triggers turned off
                  </span>
                )}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-rose-950/20 border border-rose-500/30 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-300">
              <Ban className="w-4 h-4 shrink-0" />
              Block Production When
            </div>
            <div className="flex flex-wrap gap-1.5">
              {activeBlockChips.map((chip) => (
                <span
                  key={chip.label}
                  className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[11px] text-rose-200 font-medium"
                >
                  {chip.val}+ {chip.label}
                </span>
              ))}
              {policy.blockOnCriticalAreaChanges && (
                <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[11px] text-rose-200 font-medium">
                  Critical Area Edit
                </span>
              )}
              {(policy.maxDeletedFilesBeforeBlock ?? 0) > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[11px] text-rose-200 font-medium">
                  {policy.maxDeletedFilesBeforeBlock}+ Deleted Files
                </span>
              )}
              {activeBlockChips.length === 0 &&
                !policy.blockOnCriticalAreaChanges &&
                (policy.maxDeletedFilesBeforeBlock ?? 0) === 0 && (
                  <span className="text-[11px] text-slate-400">
                    No automatic release blocks enabled
                  </span>
                )}
            </div>
          </div>
        </div>
      </div>

      {/* Unified Severity Count Matrix */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/50">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-semibold text-slate-100">
              Issue Count Limits by Severity
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">
            Use + / − buttons to set exact issue counts or turn any rule Off
          </span>
        </div>

        <div className="divide-y divide-slate-800/80">
          {severityRows.map((row) => {
            const blockVal = policy[row.blockField] ?? row.defaultBlock;
            const reviewVal = policy[row.reviewField] ?? row.defaultReview;
            return (
              <div
                key={row.key}
                className="px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center hover:bg-slate-950/35 transition-colors"
              >
                <div className="lg:col-span-5 space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${row.badgeClass}`}
                    >
                      {row.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{row.description}</p>
                </div>

                <div className="lg:col-span-3 space-y-1">
                  <div className="text-xs font-medium text-amber-200">
                    Ask for Review when ≥
                  </div>
                  <CountStepper
                    value={reviewVal}
                    max={row.max}
                    accent="amber"
                    onChange={(next) =>
                      onChange({ ...policy, [row.reviewField]: next })
                    }
                  />
                </div>

                <div className="lg:col-span-4 space-y-1">
                  <div className="text-xs font-medium text-rose-200">
                    Block Production when ≥
                  </div>
                  <CountStepper
                    value={blockVal}
                    max={row.max}
                    accent="rose"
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

      {/* Extra Guardrails (Area & Deleted Files) */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-3.5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-400" />
          <h3 className="text-xs font-semibold text-slate-100">
            Additional Production Blockages &amp; Guardrails
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-rose-200">
                Block Critical Area Changes
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Automatically block release when critical database migrations, auth, or infra configs change.
              </p>
            </div>
            <ToggleSwitch
              checked={Boolean(policy.blockOnCriticalAreaChanges)}
              color="rose"
              onChange={(next) =>
                onChange({ ...policy, blockOnCriticalAreaChanges: next })
              }
            />
          </div>

          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-amber-200">
                Review Major Area Changes
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Flag for manual review whenever dependencies, env configs, database, or Docker files change.
              </p>
            </div>
            <ToggleSwitch
              checked={policy.reviewOnMajorChanges ?? true}
              color="amber"
              onChange={(next) =>
                onChange({ ...policy, reviewOnMajorChanges: next })
              }
            />
          </div>

          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <FileWarning className="w-3.5 h-3.5 text-rose-300" />
              Deleted Source Files Limit
            </div>
            <p className="text-[11px] text-slate-400">
              Block release if this many non-test files are removed at once:
            </p>
            <CountStepper
              value={policy.maxDeletedFilesBeforeBlock ?? 0}
              max={500}
              accent="rose"
              onChange={(next) =>
                onChange({ ...policy, maxDeletedFilesBeforeBlock: next })
              }
            />
          </div>
        </div>
      </div>

      {/* Interactive Live Policy Tester */}
      <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-100">
              Try Your Policy (Live Test)
            </div>
            <div className="text-[11px] text-slate-400">
              Adjust sample issue counts below to verify what verdict CodeGuard will produce:
            </div>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold border ${
              simEval.verdict === 'BLOCK_PRODUCTION'
                ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                : simEval.verdict === 'NEEDS_REVIEW'
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                  : 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
            }`}
          >
            {simEval.verdict.replace(/_/g, ' ')}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-[11px]">
          {(
            [
              ['critical', 'Critical'],
              ['high', 'High'],
              ['medium', 'Medium'],
              ['low', 'Low'],
              ['deleted', 'Deleted Files'],
            ] as const
          ).map(([field, label]) => (
            <div
              key={field}
              className="p-2 rounded-lg bg-slate-900 border border-slate-800 flex flex-col gap-1"
            >
              <span className="text-slate-400 font-medium">{label}</span>
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setSimCounts((s) => ({
                      ...s,
                      [field]: Math.max(0, s[field] - 1),
                    }))
                  }
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  −
                </button>
                <span className="font-mono font-bold text-slate-100">
                  {simCounts[field]}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSimCounts((s) => ({ ...s, [field]: s[field] + 1 }))
                  }
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  +
                </button>
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={() =>
              setSimCounts((s) => ({ ...s, criticalArea: !s.criticalArea }))
            }
            className={`p-2 rounded-lg border text-left transition-colors ${
              simCounts.criticalArea
                ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <div className="font-medium">Area Change</div>
            <div className="font-semibold mt-0.5">
              {simCounts.criticalArea ? 'Critical Edit' : 'Normal'}
            </div>
          </button>
        </div>

        <div className="text-[11px] text-slate-300">
          Result: <span className="text-slate-100 font-medium">{simEval.reason}</span>
        </div>
      </div>
    </div>
  );
}
