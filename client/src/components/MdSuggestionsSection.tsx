import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FolderOpen,
  Lightbulb,
  Play,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import {
  CodingStandard,
  MdRecommendationItem,
  PublicSettings,
  SeverityLevel,
} from '../types';
import { CollectedMdBatch } from '../utils/mdUpload';
import { SeverityBadge } from './Badges';
import { FolderDropzone } from './FolderDropzone';
import { StatusBanner } from './StatusBanner';

interface MdSuggestionsSectionProps {
  settings: PublicSettings | null;
  standards: CodingStandard[];
  languages: Array<{ value: string; label: string }>;
  onRefresh: () => void;
}

interface SuggestedProfile {
  key: string;
  language: string;
  title: string;
  fileName: string;
  tagline: string;
  focusAreas: string[];
}

const DEFAULT_SUGGESTED_PROFILES: SuggestedProfile[] = [
  {
    key: 'ts-node',
    language: 'typescript',
    title: 'TypeScript & Node.js Production Guardrails',
    fileName: 'typescript-node-guardrails.md',
    tagline: 'Strict typing, async error boundaries, and zero unsafe dynamic execution.',
    focusAreas: ['strict type safety', 'async timeout & cancellation', 'input validation'],
  },
  {
    key: 'react-web',
    language: 'react',
    title: 'React & Hooks Production Reliability',
    fileName: 'react-production-rules.md',
    tagline: 'XSS-safe rendering, hook dependency hygiene, and bounded re-renders.',
    focusAreas: ['XSS & DOM sanitization', 'hook effect cleanup', 'state immutability'],
  },
  {
    key: 'python-api',
    language: 'python',
    title: 'Python Backend & API Hardening',
    fileName: 'python-api-standards.md',
    tagline: 'No shell injection, safe serialization, parameterized queries, and explicit timeouts.',
    focusAreas: ['command & deserialization safety', 'external HTTP timeouts', 'typed models'],
  },
  {
    key: 'sql-db',
    language: 'sql',
    title: 'SQL & Migration Zero-Downtime Rules',
    fileName: 'sql-migration-safety.md',
    tagline: 'Lock-safe schema migrations, parameterized queries, and indexed lookups.',
    focusAreas: ['zero-downtime DDL', 'parameterized bindings', 'safe WHERE predicates'],
  },
  {
    key: 'docker-infra',
    language: 'dockerfile',
    title: 'Docker & Container Supply-Chain Security',
    fileName: 'docker-container-hardening.md',
    tagline: 'Non-root runtime users, pinned base images, and secret-free layers.',
    focusAreas: ['least privilege container user', 'pinned digests/versions', 'secret hygiene'],
  },
  {
    key: 'go-service',
    language: 'go',
    title: 'Go Microservice Concurrency & Context Rules',
    fileName: 'go-service-standards.md',
    tagline: 'Context propagation, bounded goroutines, and explicit error wrapping.',
    focusAreas: ['context cancellation', 'race-free concurrency', 'error wrapping'],
  },
  {
    key: 'java-spring',
    language: 'java',
    title: 'Java & Spring Boot Production Guardrails',
    fileName: 'java-spring-guardrails.md',
    tagline: 'Null-safe APIs, JPA N+1 prevention, and safe deserialization.',
    focusAreas: ['transaction boundaries', 'deserialization safety', 'resource try-with-resources'],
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
  const [suggestedProfiles, setSuggestedProfiles] = useState<SuggestedProfile[]>(
    DEFAULT_SUGGESTED_PROFILES
  );
  const [generatingKey, setGeneratingKey] = useState<string | null>(null);
  const [customGenLang, setCustomGenLang] = useState('typescript');
  const [customGenFocus, setCustomGenFocus] = useState('');
  const [aiPreview, setAiPreview] = useState<{
    key: string;
    title: string;
    fileName: string;
    language: string;
    content: string;
    engineUsed?: string;
    revisionId?: string;
    targetStandardId?: string;
  } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Local .md folder & browser upload state
  const [mdFolderPath, setMdFolderPath] = useState(settings?.defaultMdFolderPath || '');
  const [showDiskPathInput, setShowDiskPathInput] = useState(
    Boolean(settings?.defaultMdFolderPath)
  );
  const [scannedFolderFiles, setScannedFolderFiles] = useState<CodingStandard[]>([]);
  const [scanningFolder, setScanningFolder] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [importingFolder, setImportingFolder] = useState(false);
  const [uploadingBrowserMd, setUploadingBrowserMd] = useState(false);
  const [reviewingAll, setReviewingAll] = useState(false);
  const [allRepoResults, setAllRepoResults] = useState<Array<{
    repositoryId: string;
    repositoryName: string;
    ok: boolean;
    riskScore?: number;
    productionVerdict?: string;
    error?: string;
  }> | null>(null);

  useEffect(() => {
    if (settings?.defaultMdFolderPath !== undefined && !mdFolderPath) {
      setMdFolderPath(settings.defaultMdFolderPath);
    }
  }, [settings?.defaultMdFolderPath, mdFolderPath]);

  useEffect(() => {
    api
      .listSuggestedProfiles()
      .then((res) => {
        if (res.profiles?.length) setSuggestedProfiles(res.profiles);
      })
      .catch(() => {
        // Keep built-in profile definitions as fallback.
      });
  }, []);

  async function handleScanMdFolder() {
    if (!mdFolderPath.trim()) return;
    setScanningFolder(true);
    setMsg(null);
    try {
      const res = await api.scanMarkdownFolder(mdFolderPath.trim());
      setMdFolderPath(res.resolvedPath);
      const singleFolder = res.bundledFolderStandard
        ? [res.bundledFolderStandard]
        : [];
      setScannedFolderFiles(singleFolder);
      setMsg({
        ok: true,
        text: `Folder scanned as one unit ("${res.resolvedPath}" — ${res.standards.length} .md file(s), ${res.bundledFolderStandard?.extractedRulesCount ?? 0} auto-rules).`,
      });
    } catch (err) {
      setScannedFolderFiles([]);
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to scan .md folder.',
      });
    } finally {
      setScanningFolder(false);
    }
  }

  async function handleSaveDefaultMdFolder() {
    setSavingFolder(true);
    setMsg(null);
    try {
      await api.updateSettings({ defaultMdFolderPath: mdFolderPath.trim() });
      setMsg({
        ok: true,
        text: mdFolderPath.trim()
          ? `Saved "${mdFolderPath.trim()}" as Default .md Guidelines Folder.`
          : 'Cleared Default .md Guidelines Folder.',
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save .md folder.',
      });
    } finally {
      setSavingFolder(false);
    }
  }

  async function handleImportMdFolder() {
    if (!mdFolderPath.trim()) return;
    setImportingFolder(true);
    setMsg(null);
    try {
      const res = await api.importMarkdownFolder(mdFolderPath.trim(), true);
      setScannedFolderFiles(res.standards);
      setMsg({
        ok: true,
        text: `Imported folder "${res.resolvedPath}" as ONE unified Coding Standard (${res.fileCountInFolder ?? 1} files bundled into Default Standards).`,
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to import .md folder.',
      });
    } finally {
      setImportingFolder(false);
    }
  }

  async function handleCollectedBrowserBatch(batch: CollectedMdBatch) {
    setUploadingBrowserMd(true);
    setMsg(null);
    try {
      const res = await api.uploadMarkdownFiles({
        files: batch.files,
        isDefault: true,
        folderLabel: batch.folderLabel,
        bundleAsFolder: true,
      });

      setScannedFolderFiles(res.standards);
      setMsg({
        ok: true,
        text: `Uploaded folder "${res.standards[0]?.title || batch.folderLabel || 'folder'}" as ONE Coding Standard (${res.fileCountInFolder || batch.files.length} files combined, ${res.standards[0]?.extractedRulesCount || 0} auto-rules).`,
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to upload .md folder.',
      });
    } finally {
      setUploadingBrowserMd(false);
    }
  }

  async function handleReviewAllWithFolder(singleStandardId?: string) {
    setReviewingAll(true);
    setMsg(null);
    setAllRepoResults(null);
    try {
      const res = await api.reviewAllReposWithStandards(
        singleStandardId
          ? {
              standardMode: 'selected',
              standardIds: [singleStandardId],
              mdFolderPath: mdFolderPath.trim() || undefined,
            }
          : {
              standardMode: 'folder',
              mdFolderPath: mdFolderPath.trim(),
            }
      );
      setAllRepoResults(res.results);
      setMsg({
        ok: res.failedCount === 0,
        text: `Reviewed ${res.reviewedCount}/${res.totalRepos} repositories (${res.failedCount} failed).`,
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to review all repositories.',
      });
    } finally {
      setReviewingAll(false);
    }
  }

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

  async function handleGenerateProfileMd(
    profile: SuggestedProfile,
    existingStandard?: CodingStandard
  ) {
    setGeneratingKey(profile.key);
    setMsg(null);
    try {
      const res = await api.generateAiStandard({
        language: profile.language,
        title: profile.title,
        fileName: profile.fileName,
        focus: profile.focusAreas.join(', '),
        saveImmediately: true,
        targetStandardId: existingStandard?.id,
      });

      setAiPreview({
        key: profile.key,
        title: res.standard?.title || profile.title,
        fileName: res.standard?.fileName || profile.fileName,
        language: profile.language,
        content: res.generatedContent,
        engineUsed: res.engineUsed,
        revisionId: res.revisionId,
        targetStandardId: res.standard?.id || existingStandard?.id,
      });

      setMsg({
        ok: true,
        text: `${existingStandard ? 'Recreated' : 'AI-generated'} "${profile.fileName}" (rev ${res.revisionId}, ${res.extractedRulesCount} rules extracted via ${res.engineUsed}).`,
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to generate AI coding standard.',
      });
    } finally {
      setGeneratingKey(null);
    }
  }

  async function handleGenerateCustomLanguageMd(e: React.FormEvent) {
    e.preventDefault();
    const lang = customGenLang.trim() || 'typescript';
    setGeneratingKey('__custom_ai__');
    setMsg(null);
    try {
      const res = await api.generateAiStandard({
        language: lang,
        focus: customGenFocus.trim() || undefined,
        saveImmediately: true,
      });
      setAiPreview({
        key: '__custom_ai__',
        title: res.standard?.title || `${lang.toUpperCase()} AI Coding Standard`,
        fileName: res.standard?.fileName || `${lang}-standards.md`,
        language: lang,
        content: res.generatedContent,
        engineUsed: res.engineUsed,
        revisionId: res.revisionId,
        targetStandardId: res.standard?.id,
      });
      setCustomGenFocus('');
      setMsg({
        ok: true,
        text: `Generated "${res.standard?.fileName || `${lang}-standards.md`}" (rev ${res.revisionId}, ${res.extractedRulesCount} rules via ${res.engineUsed}).`,
      });
      onRefresh();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to generate custom AI .md file.',
      });
    } finally {
      setGeneratingKey(null);
    }
  }

  return (
    <div className="space-y-6">
      <StatusBanner
        type={msg?.ok ? 'ok' : 'err'}
        message={msg?.text}
        onDismiss={() => setMsg(null)}
      />

      {/* Local .md Guidelines Folder (Drag & Drop + Folder Upload, No Path Required) */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">
              Local .md Guidelines Folder (Drag &amp; Drop or Upload)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {settings?.defaultMdFolderPath && (
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-mono text-emerald-300">
                Saved Disk Folder: {settings.defaultMdFolderPath}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowDiskPathInput((p) => !p)}
              className="text-[11px] text-indigo-300 hover:text-indigo-200 underline underline-offset-2"
            >
              {showDiskPathInput ? 'Hide Server Disk Path' : 'Or Link Server Disk Path'}
            </button>
          </div>
        </div>

        <FolderDropzone
          mode="markdown"
          loading={uploadingBrowserMd}
          title="Drag & Drop a .md Folder or Multiple .md Files Here"
          subtitle="Uploads the entire folder as ONE unified Coding Standard entry in Default Mode — never clutters with individual files."
          readyLabel={
            scannedFolderFiles.length > 0 && !mdFolderPath.trim()
              ? `Folder active as one unit: ${scannedFolderFiles[0].title} (${scannedFolderFiles[0].extractedRulesCount} rules)`
              : null
          }
          onCollected={handleCollectedBrowserBatch}
          onError={(errText) => setMsg({ ok: false, text: errText })}
        />

        {showDiskPathInput && (
          <div className="flex flex-col lg:flex-row gap-2 pt-1">
            <input
              type="text"
              value={mdFolderPath}
              onChange={(e) => setMdFolderPath(e.target.value)}
              placeholder="/home/user/company-coding-standards"
              className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleScanMdFolder}
                disabled={!mdFolderPath.trim() || scanningFolder}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${scanningFolder ? 'animate-spin' : ''}`}
                />
                Scan .md Folder
              </button>
              <button
                type="button"
                onClick={handleSaveDefaultMdFolder}
                disabled={savingFolder}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-amber-300 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                Save as Default Folder
              </button>
              <button
                type="button"
                onClick={handleImportMdFolder}
                disabled={!mdFolderPath.trim() || importingFolder}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-indigo-300 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Files
              </button>
              <button
                type="button"
                onClick={() => handleReviewAllWithFolder()}
                disabled={!mdFolderPath.trim() || reviewingAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {reviewingAll ? 'Reviewing All Repos...' : 'Review All Repos with Folder'}
              </button>
            </div>
          </div>
        )}

        {scannedFolderFiles.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-300">
                Active .md Folder Bundle (Attached as One Unit)
              </div>
              {mdFolderPath.trim() && (
                <button
                  type="button"
                  disabled={importingFolder}
                  onClick={handleImportMdFolder}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold disabled:opacity-50"
                >
                  <Upload className="w-3 h-3" />
                  {importingFolder ? 'Saving...' : 'Save Folder to Default Standards'}
                </button>
              )}
            </div>
            <div className="space-y-2">
              {scannedFolderFiles.map((f) => (
                <div
                  key={f.id}
                  className="p-3 rounded-lg bg-slate-950/80 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">{f.title}</div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">
                      {f.fileName} • {f.language} • {f.extractedRulesCount} auto-rules
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={reviewingAll}
                    onClick={() =>
                      f.id.startsWith('folder-bundle:')
                        ? handleReviewAllWithFolder()
                        : handleReviewAllWithFolder(f.id)
                    }
                    className="px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold shrink-0 disabled:opacity-50"
                  >
                    Use Folder on All Repos
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {allRepoResults && (
          <div className="space-y-1.5 pt-2 border-t border-slate-800">
            <div className="text-xs font-semibold text-slate-300">
              All-Repository Review Results
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {allRepoResults.map((r) => (
                <div
                  key={r.repositoryId}
                  className={`p-2.5 rounded-lg border text-xs ${
                    r.ok
                      ? 'bg-slate-950 border-slate-800 text-slate-200'
                      : 'bg-rose-950/20 border-rose-500/30 text-rose-300'
                  }`}
                >
                  <div className="font-semibold truncate">{r.repositoryName}</div>
                  {r.ok ? (
                    <div className="text-[11px] text-slate-400">
                      {r.productionVerdict?.replace(/_/g, ' ')} • Risk {r.riskScore}/100
                    </div>
                  ) : (
                    <div className="text-[11px] truncate">{r.error}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Dynamic AI-Generated Suggested Language .md Files (One-Line Rows + Regenerate) */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-white">
                AI-Generated Suggested Language .md Files
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Generated dynamically on every click — click <span className="text-indigo-300 font-medium">AI Generate &amp; Add</span> or <span className="text-amber-300 font-medium">Recreate by AI</span> anytime to regenerate fresh rules using your configured AI engine and team recommendations.
            </p>
          </div>
          <span className="text-[11px] px-2.5 py-1 rounded-full bg-slate-950 border border-slate-800 text-slate-300 shrink-0">
            Engine: <span className="text-indigo-300 font-medium">{settings?.aiProvider || 'builtin'}</span>
          </span>
        </div>

        {/* One-Line Custom AI Generator Bar */}
        <form
          onSubmit={handleGenerateCustomLanguageMd}
          className="flex flex-col md:flex-row items-stretch md:items-center gap-2 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800"
        >
          <select
            value={customGenLang}
            onChange={(e) => setCustomGenLang(e.target.value)}
            className="px-3 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-xs text-white md:w-44"
          >
            {languages.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={customGenFocus}
            onChange={(e) => setCustomGenFocus(e.target.value)}
            placeholder="Optional AI focus (e.g., JWT auth, N+1 queries, container hardening)..."
            className="flex-1 px-3 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-xs text-white"
          />
          <button
            type="submit"
            disabled={generatingKey !== null}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shrink-0 disabled:opacity-50"
          >
            <Wand2 className="w-3.5 h-3.5" />
            {generatingKey === '__custom_ai__' ? 'Generating AI .md...' : 'Generate Custom .md'}
          </button>
        </form>

        {/* One-Line Suggested Language Rows */}
        <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-xl bg-slate-950/50 overflow-hidden">
          {suggestedProfiles.map((profile) => {
            const existing = standards.find(
              (s) => s.fileName.toLowerCase() === profile.fileName.toLowerCase()
            );
            const isGenerating = generatingKey === profile.key;

            return (
              <div
                key={profile.key}
                className="px-3.5 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-slate-900/60 transition-colors min-w-0"
              >
                <div className="min-w-0 flex items-center gap-2.5 flex-1 overflow-hidden">
                  <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold uppercase shrink-0 w-24 text-center">
                    {profile.language}
                  </span>
                  <div className="min-w-0 flex-1 flex flex-col xl:flex-row xl:items-center xl:gap-2">
                    <span className="text-xs font-semibold text-white truncate">
                      {profile.title}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 truncate">
                      {profile.fileName}
                    </span>
                    <span className="text-[11px] text-slate-500 truncate hidden 2xl:inline">
                      — {profile.tagline}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {existing && (
                    <>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-950/40 border border-emerald-500/30 text-[10px] text-emerald-300 font-medium">
                        <CheckCircle2 className="w-3 h-3" />
                        {existing.extractedRulesCount} rules
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setAiPreview({
                            key: profile.key,
                            title: existing.title,
                            fileName: existing.fileName,
                            language: existing.language,
                            content: existing.content,
                            targetStandardId: existing.id,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 border border-slate-700 hover:border-slate-500 text-[11px] text-slate-300"
                        title="Preview current .md content"
                      >
                        <Eye className="w-3 h-3" /> Preview
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={generatingKey !== null}
                    onClick={() => handleGenerateProfileMd(profile, existing)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                      existing
                        ? 'bg-amber-600/20 hover:bg-amber-600/35 border border-amber-500/40 text-amber-200'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    }`}
                  >
                    <RefreshCw className={`w-3 h-3 ${isGenerating ? 'animate-spin' : ''}`} />
                    {isGenerating
                      ? 'Generating...'
                      : existing
                        ? 'Recreate by AI'
                        : 'AI Generate & Add'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Live AI Preview Drawer */}
        {aiPreview && (
          <div className="rounded-xl bg-slate-950 border border-indigo-500/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white flex flex-wrap items-center gap-2">
                  <span className="break-words">{aiPreview.title}</span>
                  <span className="font-mono text-[11px] text-indigo-300 break-all">{aiPreview.fileName}</span>
                  {aiPreview.revisionId && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 text-[10px]">
                      rev {aiPreview.revisionId}
                    </span>
                  )}
                </div>
                {aiPreview.engineUsed && (
                  <div className="text-[11px] text-slate-400">
                    Generated dynamically via {aiPreview.engineUsed}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={generatingKey !== null}
                  onClick={async () => {
                    const matched = suggestedProfiles.find((p) => p.key === aiPreview.key);
                    const matchedExisting = standards.find(
                      (s) =>
                        s.id === aiPreview.targetStandardId ||
                        s.fileName.toLowerCase() === aiPreview.fileName.toLowerCase()
                    );
                    if (matched) {
                      await handleGenerateProfileMd(matched, matchedExisting);
                    } else {
                      setGeneratingKey('__preview_regen__');
                      try {
                        const res = await api.generateAiStandard({
                          language: aiPreview.language,
                          title: aiPreview.title,
                          fileName: aiPreview.fileName,
                          saveImmediately: true,
                          targetStandardId: matchedExisting?.id,
                        });
                        setAiPreview({
                          ...aiPreview,
                          content: res.generatedContent,
                          engineUsed: res.engineUsed,
                          revisionId: res.revisionId,
                          targetStandardId: res.standard?.id || matchedExisting?.id,
                        });
                        onRefresh();
                      } finally {
                        setGeneratingKey(null);
                      }
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600/20 hover:bg-amber-600/35 border border-amber-500/40 text-amber-200 text-[11px] font-medium disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${generatingKey ? 'animate-spin' : ''}`}
                  />
                  Regenerate Fresh Revision
                </button>
                <button
                  type="button"
                  onClick={() => setAiPreview(null)}
                  className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
                  aria-label="Close preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <pre className="p-3 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] font-mono text-slate-200 whitespace-pre-wrap max-h-64 overflow-y-auto">
              {aiPreview.content}
            </pre>
          </div>
        )}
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
