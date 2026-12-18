import { useState } from 'react';
import { Lightbulb, Plus, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import {
  CodingStandard,
  MdRecommendationItem,
  PublicSettings,
  SeverityLevel,
} from '../types';
import { SeverityBadge } from './Badges';
import { StatusBanner } from './StatusBanner';

interface MdSuggestionsSectionProps {
  settings: PublicSettings | null;
  standards: CodingStandard[];
  languages: Array<{ value: string; label: string }>;
  onRefresh: () => void;
}

export function MdSuggestionsSection({
  settings,
  standards,
  languages,
  onRefresh,
}: MdSuggestionsSectionProps) {
  const customRecs = settings?.customRecommendations || [];

  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState('typescript');
  const [severity, setSeverity] = useState<SeverityLevel>('high');
  const [forbiddenPattern, setForbiddenPattern] = useState('');
  const [recommendation, setRecommendation] = useState('');
  const [targetStandardId, setTargetStandardId] = useState<string>('__auto_rec_file__');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function buildMarkdownRuleLine(rec: {
    severity: SeverityLevel;
    title: string;
    forbiddenPattern: string;
    recommendation: string;
  }): string {
    const prefix =
      rec.severity === 'critical' || rec.severity === 'high' ? 'Never use' : 'Avoid';
    return `- ${prefix} \`${rec.forbiddenPattern.trim()}\` — **${rec.title.trim()}**: ${rec.recommendation.trim()}`;
  }

  async function applyRuleToMdFile(
    targetId: string,
    lang: string,
    ruleLine: string
  ): Promise<string> {
    if (targetId !== '__auto_rec_file__') {
      const existing = standards.find((s) => s.id === targetId && s.isOwner !== false);
      if (existing) {
        const nextContent = `${existing.content.trimEnd()}\n${ruleLine}\n`;
        await api.updateStandard(existing.id, { content: nextContent });
        return existing.fileName;
      }
    }

    const recFileName = `${lang.toLowerCase()}-recommendations.md`;
    const existingAuto = standards.find(
      (s) =>
        s.isOwner !== false &&
        s.fileName.toLowerCase() === recFileName.toLowerCase()
    );
    if (existingAuto) {
      const nextContent = `${existingAuto.content.trimEnd()}\n${ruleLine}\n`;
      await api.updateStandard(existingAuto.id, { content: nextContent });
      return existingAuto.fileName;
    }

    const created = await api.createStandard({
      title: `${lang.toUpperCase()} Custom Recommendations`,
      fileName: recFileName,
      language: lang,
      description: 'Custom recommendations added from Settings.',
      content: `# ${lang.toUpperCase()} Custom Recommendations\n\n${ruleLine}\n`,
      isDefault: true,
    });
    return created.standard.fileName;
  }

  async function handleAddCustomRecommendation(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !forbiddenPattern.trim() || !recommendation.trim()) return;
    setSaving(true);
    setMsg(null);

    try {
      const newRec: MdRecommendationItem = {
        id: crypto.randomUUID(),
        title: title.trim(),
        language,
        severity,
        forbiddenPattern: forbiddenPattern.trim(),
        recommendation: recommendation.trim(),
        createdAt: new Date().toISOString(),
      };

      const ruleLine = buildMarkdownRuleLine(newRec);
      const targetFile = await applyRuleToMdFile(targetStandardId, language, ruleLine);

      await api.updateSettings({
        customRecommendations: [newRec, ...customRecs],
      });

      setTitle('');
      setForbiddenPattern('');
      setRecommendation('');
      setMsg({
        ok: true,
        text: `Recommendation saved in Settings and added to "${targetFile}".`,
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to add recommendation.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCustomRec(id: string) {
    setMsg(null);
    try {
      await api.updateSettings({
        customRecommendations: customRecs.filter((r) => r.id !== id),
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to remove recommendation.',
      });
    }
  }

  return (
    <div className="space-y-4">
      <StatusBanner
        type={msg ? (msg.ok ? 'ok' : 'err') : undefined}
        message={msg?.text}
        onDismiss={() => setMsg(null)}
      />

      {/* Add New Custom Recommendation (Saved in Settings + Written to .md) */}
      <form
        onSubmit={handleAddCustomRecommendation}
        className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Lightbulb className="w-4 h-4 text-indigo-400" />
          <h2 className="text-sm font-semibold text-slate-100">
            Team Custom Recommendations (Saved in Settings &amp; Applied to .md)
          </h2>
        </div>
        <p className="text-xs text-slate-400">
          Add a single forbidden-pattern rule here. It is stored in your Settings recommendations list and automatically appended into your chosen `.md` standard file.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-300 mb-1">
              Rule Title
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Disallow direct fetch without timeout"
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-300 mb-1">
              Language
            </label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
            >
              {languages.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-300 mb-1">
              Severity
            </label>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
            >
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-300 mb-1">
              Forbidden Code / Pattern
            </label>
            <input
              type="text"
              required
              value={forbiddenPattern}
              onChange={(e) => setForbiddenPattern(e.target.value)}
              placeholder="e.g. console.log or axios.get"
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-100"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-slate-300 mb-1">
              Target .md Guideline File
            </label>
            <select
              value={targetStandardId}
              onChange={(e) => setTargetStandardId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
            >
              <option value="__auto_rec_file__">
                Create / Append to {language}-recommendations.md (Default Mode)
              </option>
              {standards
                .filter((s) => s.isOwner !== false)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    Append to [{s.language}] {s.fileName} ({s.title})
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-300 mb-1">
            Recommendation / Fix Guidance
          </label>
          <input
            type="text"
            required
            value={recommendation}
            onChange={(e) => setRecommendation(e.target.value)}
            placeholder="e.g. Use fetchWithTimeout helper with AbortController (15s max)."
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            {saving ? 'Adding Recommendation...' : 'Add Recommendation to Settings & .md'}
          </button>
        </div>

        {customRecs.length > 0 && (
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-slate-300">
              Saved Custom Recommendations ({customRecs.length})
            </div>
            <div className="space-y-2">
              {customRecs.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={rec.severity} />
                      <span className="font-semibold text-slate-100">{rec.title}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] uppercase text-indigo-300">
                        {rec.language}
                      </span>
                      <code className="text-[11px] text-rose-300 font-mono">
                        {rec.forbiddenPattern}
                      </code>
                    </div>
                    <div className="text-slate-400 truncate">{rec.recommendation}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteCustomRec(rec.id)}
                    title="Remove from saved recommendations"
                    className="p-1.5 rounded bg-slate-900 hover:bg-rose-950/60 border border-slate-800 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
