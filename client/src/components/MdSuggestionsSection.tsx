import { useState } from 'react';
import {
  CheckCircle2,
  Lightbulb,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import {
  CodingStandard,
  MdRecommendationItem,
  PublicSettings,
  SeverityLevel,
} from '../types';
import { SeverityBadge } from './Badges';

interface MdSuggestionsSectionProps {
  settings: PublicSettings | null;
  standards: CodingStandard[];
  languages: Array<{ value: string; label: string }>;
  onRefresh: () => void;
}

interface PresetMdTemplate {
  key: string;
  title: string;
  fileName: string;
  language: string;
  description: string;
  content: string;
}

const PRESET_MD_TEMPLATES: PresetMdTemplate[] = [
  {
    key: 'ts-node',
    title: 'TypeScript & Node.js Production Standard',
    fileName: 'ts-node-production.md',
    language: 'typescript',
    description: 'Strict typing, async safety, no var/any/eval/blocking I/O, path aliases.',
    content: `# TypeScript & Node.js Production Standards
- Never use \`var\` declarations; always default to \`const\`.
- Avoid \`any\` type bypasses and \`@ts-ignore\`; model explicit interfaces.
- Never use \`eval()\` or \`new Function()\` in runtime code.
- Avoid \`console.log()\` in production code; use structured logger.
- Never use \`process.exit()\` inside request handlers or workers.
- Avoid synchronous blocking calls like \`readFileSync\` or \`execSync\` in API paths.
- Keep line length <= 160 characters.
`,
  },
  {
    key: 'react-web',
    title: 'React & Frontend Security Standard',
    fileName: 'react-frontend.md',
    language: 'react',
    description: 'Prevents XSS injection, unsafe DOM writes, and debug leftovers.',
    content: `# React & Frontend Coding Standards
- Never use \`dangerouslySetInnerHTML\` without strict sanitization.
- Never assign directly to \`innerHTML\` or call \`document.write\`.
- Avoid \`console.log()\` and \`debugger\` statements in committed components.
- Avoid \`any\` props or untyped event handlers.
`,
  },
  {
    key: 'python-api',
    title: 'Python Backend Production Standard',
    fileName: 'python-backend.md',
    language: 'python',
    description: 'Guards against shell=True RCE, unsafe YAML, TLS bypass, and pdb traces.',
    content: `# Python Backend Standards
- Never use \`shell=True\` in subprocess calls.
- Never use \`eval()\` or \`yaml.load()\` without SafeLoader.
- Never disable SSL verification (\`verify=False\`).
- Avoid \`pdb.set_trace()\` or \`print()\` debug statements in production code.
- Never use \`sys.exit()\` inside request handlers.
`,
  },
  {
    key: 'sql-db',
    title: 'SQL & Migration Safety Standard',
    fileName: 'sql-migrations.md',
    language: 'sql',
    description: 'Protects production data from destructive DROP/TRUNCATE and unbounded queries.',
    content: `# SQL & Database Migration Standards
- Never run \`DROP TABLE\` or \`TRUNCATE TABLE\` without verified backup & expand-contract plan.
- Avoid \`SELECT *\` queries without explicit LIMIT bounds.
`,
  },
  {
    key: 'docker-infra',
    title: 'Docker & CI/CD Hardening Standard',
    fileName: 'docker-devops.md',
    language: 'docker',
    description: 'Prevents unpinned :latest images and hardcoded localhost endpoints.',
    content: `# Docker & DevOps Standards
- Avoid unpinned \`:latest\` base images in Dockerfiles; pin explicit version tags or SHA256 digests.
- Never hardcode \`localhost\` or \`127.0.0.1\` endpoints in production container configs.
`,
  },
];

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
  const [addingPresetKey, setAddingPresetKey] = useState<string | null>(null);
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
      const existing = standards.find((s) => s.id === targetId);
      if (existing) {
        const nextContent = `${existing.content.trimEnd()}\n${ruleLine}\n`;
        await api.updateStandard(existing.id, { content: nextContent });
        return existing.fileName;
      }
    }

    const recFileName = `${lang.toLowerCase()}-recommendations.md`;
    const existingAuto = standards.find(
      (s) => s.fileName.toLowerCase() === recFileName.toLowerCase()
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

  async function handleAddPresetTemplate(preset: PresetMdTemplate) {
    setAddingPresetKey(preset.key);
    setMsg(null);
    try {
      await api.createStandard({
        title: preset.title,
        fileName: preset.fileName,
        language: preset.language,
        description: preset.description,
        content: preset.content,
        isDefault: true,
      });
      setMsg({
        ok: true,
        text: `Added "${preset.fileName}" (${preset.language}) to Coding Standards in Default Mode.`,
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to add preset template.',
      });
    } finally {
      setAddingPresetKey(null);
    }
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div
          className={`p-3 rounded-xl text-xs border flex items-center gap-2 ${
            msg.ok
              ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-950/30 border-rose-500/40 text-rose-300'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {msg.text}
        </div>
      )}

      {/* Preset Suggested .md Files */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-semibold text-white">
            Suggested Language .md Files (One-Click Add)
          </h2>
        </div>
        <p className="text-xs text-slate-400">
          Recommended production coding-standard templates you can add to your active `.md` guidelines with one click.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {PRESET_MD_TEMPLATES.map((preset) => {
            const alreadyAdded = standards.some(
              (s) => s.fileName.toLowerCase() === preset.fileName.toLowerCase()
            );
            return (
              <div
                key={preset.key}
                className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">{preset.title}</span>
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] uppercase">
                      {preset.language}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {preset.fileName}
                  </div>
                  <p className="text-[11px] text-slate-400">{preset.description}</p>
                </div>

                <button
                  type="button"
                  disabled={alreadyAdded || addingPresetKey === preset.key}
                  onClick={() => handleAddPresetTemplate(preset)}
                  className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    alreadyAdded
                      ? 'bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 cursor-default'
                      : 'bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50'
                  }`}
                >
                  {alreadyAdded ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" /> Added to Standards
                    </>
                  ) : addingPresetKey === preset.key ? (
                    'Adding...'
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" /> Add Suggested .md
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Add New Custom Recommendation (Saved in Settings + Written to .md) */}
      <form
        onSubmit={handleAddCustomRecommendation}
        className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Lightbulb className="w-4 h-4 text-indigo-400" />
          <h2 className="text-sm font-semibold text-white">
            Add New Custom Recommendation (Saved in Settings & Applied to .md)
          </h2>
        </div>
        <p className="text-xs text-slate-400">
          Create a custom rule/recommendation here in Settings. It is stored in your Settings recommendations list and automatically appended into the chosen `.md` standard file so branch comparisons enforce it.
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
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-300 mb-1">
              Language
            </label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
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
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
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
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-slate-300 mb-1">
              Target .md Guideline File
            </label>
            <select
              value={targetStandardId}
              onChange={(e) => setTargetStandardId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
            >
              <option value="__auto_rec_file__">
                Create / Append to {language}-recommendations.md (Default Mode)
              </option>
              {standards.map((s) => (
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
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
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
                      <span className="font-semibold text-white">{rec.title}</span>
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
