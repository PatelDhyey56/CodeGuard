import { useEffect, useState } from 'react';
import {
  BookOpenCheck,
  CheckCircle2,
  Cpu,
  Gauge,
  KeyRound,
  RefreshCw,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api/client';
import {
  AiProviderType,
  CodingStandard,
  PublicSettings,
  RiskScoringPolicy,
} from '../types';
import { MdSuggestionsSection } from './MdSuggestionsSection';
import { StandardsView } from './StandardsView';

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

export function SettingsView({
  settings,
  standards,
  languages,
  initialSubTab = 'general',
  onRefresh,
}: SettingsViewProps) {
  const [subTab, setSubTab] = useState<'general' | 'standards'>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const [aiProvider, setAiProvider] = useState<AiProviderType>(
    settings?.aiProvider || 'builtin'
  );
  const [aiModel, setAiModel] = useState(settings?.aiModel || 'gpt-4o-mini');
  const [aiBaseUrl, setAiBaseUrl] = useState(settings?.aiBaseUrl || '');
  const [aiApiKey, setAiApiKey] = useState('');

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
        aiModel: aiModel.trim(),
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

  return (
    <div className="space-y-6">
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">Settings, AI & Coding Standards</h1>
          <p className="text-sm text-slate-400">
            Configure the AI review engine, Risk Score weights, language .md guidelines & suggestions, OAuth apps, and polling schedule.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('general')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              subTab === 'general'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-950 border border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            AI, Risk Policy & OAuth
          </button>
          <button
            type="button"
            onClick={() => setSubTab('standards')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              subTab === 'standards'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-950 border border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <BookOpenCheck className="w-3.5 h-3.5" />
            .md Standards & Suggestions ({standards.length})
          </button>
        </div>
      </div>

      {subTab === 'standards' ? (
        <div className="space-y-6">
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
              <CheckCircle2 className="w-4 h-4" />
              {msg}
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-6">
        {/* AI Engine Config */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">AI Code Analysis Engine</h2>
          </div>
          <p className="text-xs text-slate-400">
            The built-in Production Risk Engine runs deterministic AST/diff rules on every commit with zero external keys required. Optionally connect OpenAI, Gemini, Anthropic, or an OpenAI-compatible endpoint for deep contextual AI review on top of static checks.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Analysis Engine Provider
              </label>
              <select
                value={aiProvider}
                onChange={(e) => setAiProvider(e.target.value as AiProviderType)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              >
                <option value="builtin">Built-in Production Risk Engine (Offline/Free)</option>
                <option value="openai">OpenAI (GPT-4o / GPT-4o-mini)</option>
                <option value="gemini">Google Gemini (Gemini 2.0 Flash / Pro)</option>
                <option value="anthropic">Anthropic Claude (Claude 3.5 Sonnet)</option>
                <option value="custom">Custom OpenAI-Compatible Endpoint</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Model Name
              </label>
              <input
                type="text"
                value={aiModel}
                onChange={(e) => setAiModel(e.target.value)}
                disabled={aiProvider === 'builtin'}
                placeholder="gpt-4o-mini / gemini-2.0-flash"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white disabled:opacity-40"
              />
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
                      settings?.hasAiApiKey ? 'Leave blank to keep saved key' : 'sk-... / AIza...'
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

        {/* OAuth App Configuration */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-white">
                GitHub & GitLab OAuth Apps (Read-Only Scopes)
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
                Callback URL: <code className="text-slate-300">http://localhost:4000/api/oauth/github/callback</code>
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
                Callback URL: <code className="text-slate-300">http://localhost:4000/api/oauth/gitlab/callback</code>
              </p>
            </div>
          </div>
        </div>

        {/* Production Risk Score Policy */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-rose-400" />
              <h2 className="text-sm font-semibold text-white">
                Production Risk Score Weights & Verdict Thresholds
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
            Configure how findings contribute to the 0–100 Production Risk Score (combined with Major Production Areas and Change Blast Radius) and set the cutoffs for NEEDS REVIEW and BLOCK PRODUCTION verdicts.
          </p>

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
                  setRiskPolicy((p) => ({ ...p, criticalWeight: Number(e.target.value) }))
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
                  setRiskPolicy((p) => ({ ...p, reviewThreshold: Number(e.target.value) }))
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
                  setRiskPolicy((p) => ({ ...p, blockThreshold: Number(e.target.value) }))
                }
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>
          </div>
        </div>

        {/* Auto-Review Polling Interval */}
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

        <div className="flex justify-end">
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
