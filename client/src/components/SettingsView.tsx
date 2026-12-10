import { useEffect, useState } from 'react';
import {
  BookOpenCheck,
  CheckCircle2,
  Cpu,
  Gauge,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api } from '../api/client';
import {
  AiProviderType,
  CodingStandard,
  GitCredential,
  PublicSettings,
  RiskScoringPolicy,
} from '../types';
import { GitCredentialsPanel } from './GitCredentialsPanel';
import { MdSuggestionsSection } from './MdSuggestionsSection';
import { StandardsView } from './StandardsView';

export type SettingsSectionTab = 'ai' | 'risk' | 'standards' | 'oauth';

interface SettingsViewProps {
  settings: PublicSettings | null;
  standards: CodingStandard[];
  gitCredentials: GitCredential[];
  languages: Array<{ value: string; label: string }>;
  initialSubTab?: 'general' | SettingsSectionTab;
  onOpenRepoIssues?: (repositoryId: string) => void;
  onRefresh: () => void;
}

const DEFAULT_POLICY: RiskScoringPolicy = {
  criticalWeight: 45,
  highWeight: 20,
  mediumWeight: 8,
  lowWeight: 2,
  blockThreshold: 70,
  reviewThreshold: 25,
};

type ExternalAiProvider = Exclude<AiProviderType, 'builtin'>;

const SELECTABLE_AI_PROVIDERS: Array<{ id: ExternalAiProvider; label: string }> = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'gemini', label: 'Google Gemini' },
  { id: 'anthropic', label: 'Anthropic Claude' },
  { id: 'custom', label: 'Custom OpenAI-Compatible' },
];

const AI_PROVIDER_LABELS: Record<AiProviderType, string> = {
  builtin: 'Not Configured (Add AI Key)',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Claude',
  custom: 'Custom OpenAI-Compatible',
};

function resolveInitialProvider(settings: PublicSettings | null): ExternalAiProvider {
  if (settings?.aiProvider && settings.aiProvider !== 'builtin') {
    return settings.aiProvider;
  }
  const firstSaved = settings?.aiCredentials?.find((c) => c.provider !== 'builtin');
  if (firstSaved && firstSaved.provider !== 'builtin') {
    return firstSaved.provider;
  }
  return 'openai';
}

function resolveInitialTab(
  initialSubTab?: 'general' | SettingsSectionTab
): SettingsSectionTab {
  if (!initialSubTab || initialSubTab === 'general') return 'ai';
  return initialSubTab;
}

export function SettingsView({
  settings,
  standards,
  gitCredentials,
  languages,
  initialSubTab = 'general',
  onOpenRepoIssues,
  onRefresh,
}: SettingsViewProps) {
  const [subTab, setSubTab] = useState<SettingsSectionTab>(() =>
    resolveInitialTab(initialSubTab)
  );

  useEffect(() => {
    setSubTab(resolveInitialTab(initialSubTab));
  }, [initialSubTab]);

  const [aiProvider, setAiProvider] = useState<ExternalAiProvider>(() =>
    resolveInitialProvider(settings)
  );
  const [aiBaseUrl, setAiBaseUrl] = useState(settings?.aiBaseUrl || '');
  const [aiApiKey, setAiApiKey] = useState('');
  const savedAiCredential = settings?.aiCredentials?.find(
    (credential) => credential.provider === aiProvider
  );

  useEffect(() => {
    setAiProvider(resolveInitialProvider(settings));
    if (settings?.aiBaseUrl !== undefined) {
      setAiBaseUrl(settings.aiBaseUrl);
    }
    if (settings?.pollIntervalSeconds !== undefined) {
      setPollIntervalSeconds(settings.pollIntervalSeconds);
    }
  }, [settings]);

  const [pollIntervalSeconds, setPollIntervalSeconds] = useState(
    settings?.pollIntervalSeconds ?? 120
  );
  const [riskPolicy, setRiskPolicy] = useState<RiskScoringPolicy>(
    settings?.riskScoringPolicy || DEFAULT_POLICY
  );

  useEffect(() => {
    if (settings?.riskScoringPolicy) {
      setRiskPolicy(settings.riskScoringPolicy);
    }
  }, [settings]);

  const [saving, setSaving] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  async function handleTestAiKey() {
    setMsg('');
    setErrorMsg('');
    if (!savedAiCredential && !aiApiKey.trim()) {
      setErrorMsg(
        `Enter your ${AI_PROVIDER_LABELS[aiProvider]} API key before testing.`
      );
      return;
    }
    setTestingAi(true);
    try {
      const res = await api.testAiConnection({
        aiProvider,
        ...(aiApiKey.trim() ? { aiApiKey: aiApiKey.trim() } : {}),
        ...(aiBaseUrl.trim() ? { aiBaseUrl: aiBaseUrl.trim() } : {}),
      });
      setMsg(res.message);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'AI key verification failed.'
      );
    } finally {
      setTestingAi(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErrorMsg('');

    if (subTab === 'ai' && !savedAiCredential && !aiApiKey.trim()) {
      setErrorMsg(
        `Please enter your ${AI_PROVIDER_LABELS[aiProvider]} API key before saving.`
      );
      return;
    }
    if (subTab === 'ai' && aiProvider === 'custom' && !aiBaseUrl.trim()) {
      setErrorMsg('Please enter the Custom OpenAI-Compatible Base URL.');
      return;
    }

    setSaving(true);
    try {
      await api.updateSettings({
        aiProvider,
        aiModel: 'default',
        aiBaseUrl: aiBaseUrl.trim(),
        ...(aiApiKey.trim() ? { aiApiKey: aiApiKey.trim() } : {}),
        pollIntervalSeconds: Number(pollIntervalSeconds) || 0,
        riskScoringPolicy: riskPolicy,
      });
      setAiApiKey('');
      setMsg('Settings updated and scheduler refreshed.');
      onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  }

  const navTabs: Array<{
    id: SettingsSectionTab;
    label: string;
    subtitle: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'ai',
      label: 'AI Engine',
      subtitle:
        (settings?.aiCredentials?.length || 0) > 0
          ? `${AI_PROVIDER_LABELS[aiProvider]} • Key Saved`
          : 'Required • Add your AI key',
      icon: <Cpu className="w-4 h-4" />,
    },
    {
      id: 'risk',
      label: 'Risk Score Policy',
      subtitle: `Review ≥${riskPolicy.reviewThreshold} • Block ≥${riskPolicy.blockThreshold}`,
      icon: <Gauge className="w-4 h-4" />,
    },
    {
      id: 'standards',
      label: 'Coding Standards (.md)',
      subtitle: `${standards.length} files • AI generator & folder`,
      icon: <BookOpenCheck className="w-4 h-4" />,
    },
    {
      id: 'oauth',
      label: 'Git Accounts & Polling',
      subtitle: `${gitCredentials.length} saved account${gitCredentials.length === 1 ? '' : 's'} • ${
        pollIntervalSeconds > 0
          ? `${pollIntervalSeconds}s poll`
          : 'Webhook only'
      }`,
      icon: <KeyRound className="w-4 h-4" />,
    },
  ];

  const reviewPct = Math.max(0, Math.min(100, riskPolicy.reviewThreshold));
  const blockPct = Math.max(reviewPct, Math.min(100, riskPolicy.blockThreshold));

  return (
    <div className="space-y-6">
      {/* Header + 4-Section Sub-Navigation */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-white">Settings, AI &amp; Coding Standards</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Organized into four clear areas so you can configure AI analysis, production risk scoring, language `.md` rules, and Git accounts &amp; polling independently.
            </p>
          </div>
          <div className="text-[11px] px-2.5 py-1 rounded-full bg-slate-950 border border-slate-800 text-slate-300 self-start md:self-auto">
            Active Engine:{' '}
            <span className="text-indigo-300 font-semibold">
              {(settings?.aiCredentials?.length || 0) > 0 || settings?.hasAiApiKey
                ? aiProvider
                : 'key required'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {navTabs.map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`text-left px-3.5 py-3 rounded-xl border transition-all flex items-start gap-2.5 ${
                  active
                    ? 'bg-indigo-600/20 border-indigo-500/60 text-white shadow-sm'
                    : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                <span
                  className={`mt-0.5 shrink-0 ${
                    active ? 'text-indigo-300' : 'text-slate-400'
                  }`}
                >
                  {tab.icon}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{tab.label}</div>
                  <div className="text-[11px] text-slate-400 truncate mt-0.5">
                    {tab.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {subTab === 'standards' ? (
        <div className="space-y-6">
          <StandardsView
            settings={settings}
            standards={standards}
            languages={languages}
            onRefresh={onRefresh}
          />
          <MdSuggestionsSection
            settings={settings}
            standards={standards}
            languages={languages}
            onRefresh={onRefresh}
          />
        </div>
      ) : (
        <>
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/35 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-rose-400 shrink-0" />
              {errorMsg}
            </div>
          )}
          {msg && (
            <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {msg}
            </div>
          )}

          {subTab === 'oauth' && (
            <GitCredentialsPanel
              credentials={gitCredentials}
              onRefresh={onRefresh}
              onOpenRepoIssues={onOpenRepoIssues}
            />
          )}

          <form onSubmit={handleSave} className="space-y-6">
            {subTab === 'ai' && (
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-indigo-400" />
                    <h2 className="text-sm font-semibold text-white">
                      AI Code Analysis &amp; `.md` Generation Engine
                    </h2>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                    <Sparkles className="w-3 h-3" /> Powers Reviews &amp; AI `.md` Creator
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Add your own OpenAI, Google Gemini, Anthropic Claude, or Custom OpenAI-compatible API key below. Code reviews require your personal AI agent key — built-in/local review agents and server tokens are disabled.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      AI Agent Provider
                    </label>
                    <select
                      value={aiProvider}
                      onChange={(e) => setAiProvider(e.target.value as ExternalAiProvider)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    >
                      {SELECTABLE_AI_PROVIDERS.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      API Key {savedAiCredential ? '(Saved)' : '(Required)'}
                    </label>
                    <input
                      type="password"
                      value={aiApiKey}
                      onChange={(e) => setAiApiKey(e.target.value)}
                      placeholder={
                        savedAiCredential
                          ? 'Leave blank to keep saved key'
                          : 'Paste your sk-... / AIza... API key'
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">
                        Paste only the raw API key (no Bearer prefix or quotes).
                      </span>
                      <button
                        type="button"
                        disabled={testingAi || saving}
                        onClick={handleTestAiKey}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-indigo-300 disabled:opacity-50 shrink-0"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {testingAi ? 'Testing...' : 'Test AI Key'}
                      </button>
                    </div>
                  </div>

                  {aiProvider === 'custom' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        Custom Base URL
                      </label>
                      <input
                        type="text"
                        value={aiBaseUrl}
                        onChange={(e) => setAiBaseUrl(e.target.value)}
                        placeholder="https://api.your-llm.com/v1"
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                      />
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-semibold text-white">
                        Saved AI Provider Keys
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-1">
                        Keys are encrypted at rest and scoped to your user account.
                      </p>
                    </div>
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  </div>
                  {(settings?.aiCredentials || []).length === 0 ? (
                    <p className="text-xs text-amber-300">
                      No AI agent key saved yet. Add an API key above to enable repository code reviews.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {settings?.aiCredentials.map((credential) => (
                        <div
                          key={credential.provider}
                          className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2"
                        >
                          <span className="text-xs font-medium text-slate-200">
                            {AI_PROVIDER_LABELS[credential.provider]}
                            {credential.provider === aiProvider && (
                              <span className="ml-2 text-[10px] text-emerald-300">
                                Active
                              </span>
                            )}
                          </span>
                          <code className="text-[11px] text-slate-400 font-mono">
                            {credential.maskedKey}
                          </code>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {subTab === 'risk' && (
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Gauge className="w-4 h-4 text-rose-400" />
                    <h2 className="text-sm font-semibold text-white">
                      Production Risk Score Weights &amp; Verdict Thresholds
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRiskPolicy(DEFAULT_POLICY)}
                    className="px-2.5 py-1 rounded bg-slate-950 border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300"
                  >
                    Reset Defaults
                  </button>
                </div>

                <p className="text-xs text-slate-400">
                  Tune how finding severities add points toward the 0–100 Production Risk Score and set score cutoffs for <span className="text-amber-300">NEEDS REVIEW</span> and <span className="text-rose-300">BLOCK PRODUCTION</span>.
                </p>

                {/* Live Visual Threshold Scale */}
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Verdict Zones (0 – 100 Risk Score)</span>
                    <span>
                      Safe: 0–{Math.max(0, reviewPct - 1)} • Needs Review: {reviewPct}–
                      {Math.max(reviewPct, blockPct - 1)} • Block: {blockPct}–100
                    </span>
                  </div>
                  <div className="h-3 w-full rounded-full overflow-hidden flex bg-slate-900 border border-slate-800">
                    <div
                      style={{ width: `${reviewPct}%` }}
                      className="bg-emerald-500/80 transition-all"
                      title={`Safe to Deploy (0 - ${Math.max(0, reviewPct - 1)})`}
                    />
                    <div
                      style={{ width: `${Math.max(0, blockPct - reviewPct)}%` }}
                      className="bg-amber-500/80 transition-all"
                      title={`Needs Review (${reviewPct} - ${Math.max(reviewPct, blockPct - 1)})`}
                    />
                    <div
                      style={{ width: `${Math.max(0, 100 - blockPct)}%` }}
                      className="bg-rose-500/80 transition-all"
                      title={`Block Production (${blockPct} - 100)`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-rose-300 mb-1">
                      Critical Weight
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={riskPolicy.criticalWeight}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({
                          ...p,
                          criticalWeight: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-orange-300 mb-1">
                      High Weight
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={60}
                      value={riskPolicy.highWeight}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({ ...p, highWeight: Number(e.target.value) }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-amber-300 mb-1">
                      Medium Weight
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={riskPolicy.mediumWeight}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({ ...p, mediumWeight: Number(e.target.value) }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-sky-300 mb-1">
                      Low Weight
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      value={riskPolicy.lowWeight}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({ ...p, lowWeight: Number(e.target.value) }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-amber-200 mb-1">
                      Needs Review ≥
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={90}
                      value={riskPolicy.reviewThreshold}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({
                          ...p,
                          reviewThreshold: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-rose-200 mb-1">
                      Block Prod ≥
                    </label>
                    <input
                      type="number"
                      min={15}
                      max={100}
                      value={riskPolicy.blockThreshold}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({
                          ...p,
                          blockThreshold: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {subTab === 'oauth' && (
              <div className="space-y-6">
                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 text-cyan-400" />
                      <h2 className="text-sm font-semibold text-white">
                        Automatic Commit Polling Interval
                      </h2>
                    </div>
                    <p className="text-xs text-slate-400">
                      How often the background worker checks auto-review-enabled repositories for new commits (0 disables polling; push webhooks still work instantly).
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="number"
                      min={0}
                      max={86400}
                      value={pollIntervalSeconds}
                      onChange={(e) => setPollIntervalSeconds(Number(e.target.value))}
                      className="w-28 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                    <span className="text-xs text-slate-400">seconds</span>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
              <span className="text-xs text-slate-400">
                Changes across AI Engine, Risk Score Policy, and Polling Interval are saved together.
              </span>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white disabled:opacity-50"
              >
                {saving ? 'Saving Settings...' : 'Save Settings'}
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}
