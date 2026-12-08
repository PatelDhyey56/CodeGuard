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
  AiModelOption,
  AiProviderType,
  CodingStandard,
  PublicSettings,
  RiskScoringPolicy,
} from '../types';
import { MdSuggestionsSection } from './MdSuggestionsSection';
import { StandardsView } from './StandardsView';

type SettingsSectionTab = 'ai' | 'risk' | 'standards' | 'oauth';

interface SettingsViewProps {
  settings: PublicSettings | null;
  standards: CodingStandard[];
  languages: Array<{ value: string; label: string }>;
  initialSubTab?: 'general' | 'standards';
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

const FALLBACK_MODEL_CATALOG: Record<AiProviderType, AiModelOption[]> = {
  builtin: [
    {
      id: 'default',
      label: 'Default Model (Built-in Auto-Safe Engine)',
      isDefault: true,
    },
    { id: 'builtin-strict-production', label: 'Built-in Strict Production Shield' },
    { id: 'builtin-fast-diff', label: 'Built-in Fast Diff Scanner' },
  ],
  openai: [
    { id: 'default', label: 'Default Model (Auto: gpt-4o-mini -> gpt-4o)', isDefault: true },
    { id: 'gpt-4o-mini', label: 'gpt-4o-mini (Fast & Cost-Effective)' },
    { id: 'gpt-4o', label: 'gpt-4o (Deep Flagship Review)' },
    { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini (Latest Fast Coding Model)' },
    { id: 'gpt-4.1', label: 'gpt-4.1 (High-Precision Architecture)' },
    { id: 'o4-mini', label: 'o4-mini (Reasoning Model)' },
  ],
  gemini: [
    {
      id: 'default',
      label: 'Default Model (Auto: gemini-2.0-flash -> gemini-2.5-flash)',
      isDefault: true,
    },
    { id: 'gemini-2.0-flash', label: 'gemini-2.0-flash (Fast Production Default)' },
    { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash (Balanced Next-Gen)' },
    { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro (Deep Context Reasoning)' },
    { id: 'gemini-1.5-pro', label: 'gemini-1.5-pro (Long-Context Fallback)' },
  ],
  anthropic: [
    {
      id: 'default',
      label: 'Default Model (Auto: claude-3-5-sonnet-latest -> claude-3-5-haiku-latest)',
      isDefault: true,
    },
    { id: 'claude-3-5-sonnet-latest', label: 'claude-3-5-sonnet-latest (Balanced Default)' },
    { id: 'claude-3-7-sonnet-latest', label: 'claude-3-7-sonnet-latest (Extended Coding)' },
    { id: 'claude-3-5-haiku-latest', label: 'claude-3-5-haiku-latest (Ultra Fast)' },
    { id: 'claude-opus-4-20250514', label: 'claude-opus-4-20250514 (Deepest Reasoning)' },
  ],
  custom: [
    {
      id: 'default',
      label: 'Default Model (Auto: gpt-4o-mini / local endpoint fallback)',
      isDefault: true,
    },
    { id: 'llama3.1', label: 'llama3.1 (Ollama / OpenAI-Compatible)' },
    { id: 'qwen2.5-coder:14b', label: 'qwen2.5-coder:14b (Local Code Model)' },
    { id: 'deepseek-coder-v2', label: 'deepseek-coder-v2 (Local Diff Review)' },
    { id: 'gpt-4o-mini', label: 'gpt-4o-mini (Gateway Proxy Default)' },
  ],
};

function resolveInitialTab(initialSubTab?: 'general' | 'standards'): SettingsSectionTab {
  return initialSubTab === 'standards' ? 'standards' : 'ai';
}

export function SettingsView({
  settings,
  standards,
  languages,
  initialSubTab = 'general',
  onRefresh,
}: SettingsViewProps) {
  const [subTab, setSubTab] = useState<SettingsSectionTab>(() =>
    resolveInitialTab(initialSubTab)
  );

  useEffect(() => {
    setSubTab(resolveInitialTab(initialSubTab));
  }, [initialSubTab]);

  const [aiProvider, setAiProvider] = useState<AiProviderType>(
    settings?.aiProvider || 'builtin'
  );
  const [aiModel, setAiModel] = useState(settings?.aiModel || 'default');
  const [customModelMode, setCustomModelMode] = useState(false);
  const [aiBaseUrl, setAiBaseUrl] = useState(settings?.aiBaseUrl || '');
  const [aiApiKey, setAiApiKey] = useState('');

  const modelCatalog = settings?.modelCatalog || FALLBACK_MODEL_CATALOG;
  const providerModels = modelCatalog[aiProvider] || FALLBACK_MODEL_CATALOG[aiProvider];
  const isListedModel = providerModels.some((m) => m.id === aiModel);

  useEffect(() => {
    if (settings?.aiProvider) {
      setAiProvider(settings.aiProvider);
    }
    if (settings?.aiModel) {
      setAiModel(settings.aiModel);
      const list = (settings.modelCatalog || FALLBACK_MODEL_CATALOG)[
        settings.aiProvider || 'builtin'
      ];
      setCustomModelMode(Boolean(list && !list.some((m) => m.id === settings.aiModel)));
    }
  }, [settings]);

  function handleProviderChange(nextProvider: AiProviderType) {
    setAiProvider(nextProvider);
    const nextModels = modelCatalog[nextProvider] || FALLBACK_MODEL_CATALOG[nextProvider];
    if (!nextModels.some((m) => m.id === aiModel)) {
      setAiModel('default');
      setCustomModelMode(false);
    }
  }

  const [githubClientId, setGithubClientId] = useState(settings?.githubClientId || '');
  const [githubClientSecret, setGithubClientSecret] = useState('');
  const [gitlabClientId, setGitlabClientId] = useState(settings?.gitlabClientId || '');
  const [gitlabClientSecret, setGitlabClientSecret] = useState('');
  const [gitlabBaseUrl, setGitlabBaseUrl] = useState(
    settings?.gitlabBaseUrl || 'https://gitlab.com'
  );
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
  const [msg, setMsg] = useState('');

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    try {
      await api.updateSettings({
        aiProvider,
        aiModel: aiModel.trim() || 'default',
        aiBaseUrl: aiBaseUrl.trim(),
        ...(aiApiKey.trim() ? { aiApiKey: aiApiKey.trim() } : {}),
        githubClientId: githubClientId.trim(),
        ...(githubClientSecret.trim()
          ? { githubClientSecret: githubClientSecret.trim() }
          : {}),
        gitlabClientId: gitlabClientId.trim(),
        ...(gitlabClientSecret.trim()
          ? { gitlabClientSecret: gitlabClientSecret.trim() }
          : {}),
        gitlabBaseUrl: gitlabBaseUrl.trim() || 'https://gitlab.com',
        pollIntervalSeconds: Number(pollIntervalSeconds) || 0,
        riskScoringPolicy: riskPolicy,
      });
      setAiApiKey('');
      setGithubClientSecret('');
      setGitlabClientSecret('');
      setMsg('Settings updated and scheduler refreshed.');
      onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to save settings.');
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
        aiProvider === 'builtin'
          ? `Built-in (${aiModel === 'default' ? 'Auto-Safe' : aiModel})`
          : `${aiProvider} (${aiModel === 'default' ? 'Default Auto' : aiModel})`,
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
      label: 'Git OAuth & Polling',
      subtitle:
        pollIntervalSeconds > 0
          ? `Every ${pollIntervalSeconds}s auto-poll`
          : 'Webhook / Manual only',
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
              Organized into four clear areas so you can configure AI analysis, production risk scoring, language `.md` rules, and Git OAuth independently.
            </p>
          </div>
          <div className="text-[11px] px-2.5 py-1 rounded-full bg-slate-950 border border-slate-800 text-slate-300 self-start md:self-auto">
            Active Engine:{' '}
            <span className="text-indigo-300 font-semibold">{aiProvider}</span>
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
          {/* Workflow Orientation Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800">
              <div className="text-[11px] font-bold text-emerald-400 uppercase tracking-wide">
                Step 1 • .md Guidelines Folder
              </div>
              <p className="text-xs text-slate-300 mt-1">
                Point to a local `.md` folder so reviews load all rules in that folder or a specific `.md` file across repositories.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800">
              <div className="text-[11px] font-bold text-amber-400 uppercase tracking-wide">
                Step 2 • Dynamic AI .md Generator
              </div>
              <p className="text-xs text-slate-300 mt-1">
                Generate or recreate single-line language `.md` rulebooks freshly by AI anytime — never frozen to static templates.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800">
              <div className="text-[11px] font-bold text-indigo-400 uppercase tracking-wide">
                Step 3 • Custom Rules &amp; Library
              </div>
              <p className="text-xs text-slate-300 mt-1">
                Upload `.md` files, manage Default Mode rules per language, or append team recommendations below.
              </p>
            </div>
          </div>

          <MdSuggestionsSection
            settings={settings}
            standards={standards}
            languages={languages}
            onRefresh={onRefresh}
          />
          <StandardsView
            standards={standards}
            languages={languages}
            onRefresh={onRefresh}
          />
        </div>
      ) : (
        <>
          {msg && (
            <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {msg}
            </div>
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
                  The built-in engine works 100% offline with zero keys. Connect OpenAI, Gemini, Anthropic, or an OpenAI-compatible server for deep contextual diff reviews and external AI `.md` guideline synthesis.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Analysis Engine Provider
                    </label>
                    <select
                      value={aiProvider}
                      onChange={(e) =>
                        handleProviderChange(e.target.value as AiProviderType)
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    >
                      <option value="builtin">
                        Built-in Production Risk Engine (Offline/Free)
                      </option>
                      <option value="openai">OpenAI (GPT-4o / GPT-4.1 / o4-mini)</option>
                      <option value="gemini">Google Gemini (Gemini 2.0 / 2.5 Flash &amp; Pro)</option>
                      <option value="anthropic">Anthropic Claude (Claude 3.5 / 3.7 / Opus 4)</option>
                      <option value="custom">Custom OpenAI-Compatible (Ollama / LiteLLM / Proxy)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      AI Model Name
                    </label>
                    <select
                      value={customModelMode || !isListedModel ? '__custom__' : aiModel}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__custom__') {
                          setCustomModelMode(true);
                          if (isListedModel && aiModel === 'default') {
                            setAiModel('');
                          }
                        } else {
                          setCustomModelMode(false);
                          setAiModel(val);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    >
                      {providerModels.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                      {aiProvider !== 'builtin' && (
                        <option value="__custom__">Custom Model Name (Any Model ID)...</option>
                      )}
                    </select>
                    {(customModelMode || (!isListedModel && aiProvider !== 'builtin')) && (
                      <input
                        type="text"
                        value={aiModel}
                        onChange={(e) => setAiModel(e.target.value)}
                        placeholder="Enter any model ID or leave as 'default'"
                        className="mt-2 w-full px-3 py-2 rounded-lg bg-slate-950 border border-indigo-500/50 text-xs font-mono text-white"
                      />
                    )}
                    <p className="text-[11px] text-slate-400 mt-1">
                      Default Mode automatically picks the safest model and falls back cleanly to the Built-in Engine if any AI agent is unavailable or times out.
                    </p>
                  </div>

                  {aiProvider !== 'builtin' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1">
                          API Key {settings?.hasAiApiKey ? '(Currently Configured)' : ''}
                        </label>
                        <input
                          type="password"
                          value={aiApiKey}
                          onChange={(e) => setAiApiKey(e.target.value)}
                          placeholder={
                            settings?.hasAiApiKey
                              ? 'Leave blank to keep saved key'
                              : 'sk-... / AIza...'
                          }
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        />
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
                    </>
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
                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-emerald-400" />
                      <h2 className="text-sm font-semibold text-white">
                        GitHub &amp; GitLab OAuth Apps (Read-Only Scopes)
                      </h2>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded">
                      <ShieldCheck className="w-3.5 h-3.5" /> Read-Only Only
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-3 p-4 rounded-xl bg-slate-950/60 border border-slate-800">
                      <div className="text-xs font-semibold text-white flex items-center justify-between">
                        <span>GitHub OAuth App</span>
                        <span className="text-[11px] text-slate-400">
                          {settings?.githubOAuthConfigured ? 'Configured' : 'Optional'}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={githubClientId}
                        onChange={(e) => setGithubClientId(e.target.value)}
                        placeholder="GitHub Client ID"
                        className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <input
                        type="password"
                        value={githubClientSecret}
                        onChange={(e) => setGithubClientSecret(e.target.value)}
                        placeholder="GitHub Client Secret (leave blank to keep)"
                        className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <p className="text-[11px] text-slate-500">
                        Callback URL:{' '}
                        <code className="text-slate-300">
                          http://localhost:4000/api/oauth/github/callback
                        </code>
                      </p>
                    </div>

                    <div className="space-y-3 p-4 rounded-xl bg-slate-950/60 border border-slate-800">
                      <div className="text-xs font-semibold text-white flex items-center justify-between">
                        <span>GitLab OAuth App</span>
                        <span className="text-[11px] text-slate-400">
                          {settings?.gitlabOAuthConfigured ? 'Configured' : 'Optional'}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={gitlabBaseUrl}
                        onChange={(e) => setGitlabBaseUrl(e.target.value)}
                        placeholder="https://gitlab.com"
                        className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <input
                        type="text"
                        value={gitlabClientId}
                        onChange={(e) => setGitlabClientId(e.target.value)}
                        placeholder="GitLab Application ID"
                        className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <input
                        type="password"
                        value={gitlabClientSecret}
                        onChange={(e) => setGitlabClientSecret(e.target.value)}
                        placeholder="GitLab Secret (leave blank to keep)"
                        className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <p className="text-[11px] text-slate-500">
                        Callback URL:{' '}
                        <code className="text-slate-300">
                          http://localhost:4000/api/oauth/gitlab/callback
                        </code>
                      </p>
                    </div>
                  </div>
                </div>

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
                Changes across AI Engine, Risk Score Policy, and Git OAuth are saved together.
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
