import { useMemo, useRef, useState } from 'react';
import {
  BookOpenCheck,
  Code2,
  Edit3,
  FileText,
  FolderUp,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { usePopup } from '../context/PopupContext';
import { CodingStandard, SeverityLevel } from '../types';
import {
  CollectedMdBatch,
  readDroppedMarkdownItems,
  readSelectedMarkdownFiles,
} from '../utils/mdUpload';
import { SeverityBadge, formatRelativeTime } from './Badges';
import { ModalFrame } from './ModalFrame';
import { StatusBanner } from './StatusBanner';

interface StandardsViewProps {
  standards: CodingStandard[];
  languages: Array<{ value: string; label: string }>;
  onRefresh: () => void;
}

const STARTER_MD_TEMPLATE = `# Coding Standards

## Critical Security & Reliability Rules
- Never hardcode API keys, tokens, or secrets; always load via environment variables.
- Never use \`eval()\` or \`new Function()\` in production code.
- Never disable TLS verification (\`rejectUnauthorized: false\`).

## Language & Quality Rules
- Avoid \`console.log()\` in production source files; use structured logger instead.
- Never use \`var\` declarations; default to \`const\`.
- Avoid \`any\` type bypasses in TypeScript code.
- Keep line length <= 160 characters.
`;

function guessLanguageFromFile(fileName: string, content: string): string {
  const hay = `${fileName} ${content.slice(0, 600)}`.toLowerCase();
  if (/(typescript|\.ts\b|tsx|tsconfig)/.test(hay)) return 'typescript';
  if (/(node\.js|nodejs|express|bull|socket\.io)/.test(hay)) return 'nodejs';
  if (/(react|jsx|hooks|component)/.test(hay)) return 'react';
  if (/(javascript|\.js\b|es6)/.test(hay)) return 'javascript';
  if (/(python|django|fastapi|flask|pytest|\.py\b)/.test(hay)) return 'python';
  if (/(golang|\bgo\b|goroutine|go\.mod)/.test(hay)) return 'go';
  if (/(c#|csharp|unity|monobehaviour|\.cs\b)/.test(hay)) return 'csharp';
  if (/(java\b|spring|maven|gradle)/.test(hay)) return 'java';
  if (/(rust|cargo|\.rs\b)/.test(hay)) return 'rust';
  if (/(postgres|mysql|sql|prisma|migration)/.test(hay)) return 'sql';
  if (/(docker|kubernetes|helm|terraform|ci\/cd)/.test(hay)) return 'docker';
  return 'general';
}

export function StandardsView({
  standards,
  languages,
  onRefresh,
}: StandardsViewProps) {
  const [languageFilter, setLanguageFilter] = useState('all');
  const [defaultOnly, setDefaultOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [fileName, setFileName] = useState('');
  const [language, setLanguage] = useState('typescript');
  const [customLanguage, setCustomLanguage] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [saving, setSaving] = useState(false);

  // Extracted rules inspection state
  const [inspectStandard, setInspectStandard] = useState<CodingStandard | null>(null);
  const [extractedRules, setExtractedRules] = useState<
    Array<{
      id: string;
      title: string;
      description: string;
      severity: SeverityLevel;
      category: string;
      token: string;
    }>
  >([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const popup = usePopup();
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const languageLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of languages) map.set(l.value.toLowerCase(), l.label);
    return map;
  }, [languages]);

  const availableLanguages = useMemo(() => {
    const set = new Set<string>(standards.map((s) => s.language));
    return Array.from(set).sort();
  }, [standards]);

  const filtered = useMemo(() => {
    return standards.filter((s) => {
      if (
        languageFilter !== 'all' &&
        s.language.toLowerCase() !== languageFilter.toLowerCase()
      ) {
        return false;
      }
      if (defaultOnly && !s.isDefault) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          s.title.toLowerCase().includes(q) ||
          s.fileName.toLowerCase().includes(q) ||
          s.language.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [standards, languageFilter, defaultOnly, search]);

  function openCreateNew() {
    setEditingId(null);
    setTitle('TypeScript Production Standards');
    setFileName('typescript-standards.md');
    setLanguage('typescript');
    setCustomLanguage('');
    setDescription('Standard production & code-quality rules for TypeScript repositories.');
    setContent(STARTER_MD_TEMPLATE);
    setIsDefault(true);
    setEditorOpen(true);
  }

  function openEdit(std: CodingStandard) {
    const isPreset = languages.some(
      (l) => l.value.toLowerCase() === std.language.toLowerCase()
    );
    setEditingId(std.id);
    setTitle(std.title);
    setFileName(std.fileName);
    if (isPreset) {
      setLanguage(std.language.toLowerCase());
      setCustomLanguage('');
    } else {
      setLanguage('__custom__');
      setCustomLanguage(std.language);
    }
    setDescription(std.description);
    setContent(std.content);
    setIsDefault(std.isDefault);
    setEditorOpen(true);
  }

  async function uploadBatch(batch: CollectedMdBatch, forceFolderBundle = false) {
    if (batch.files.length === 0) {
      setStatusMsg({
        type: 'err',
        text: 'No valid .md, .markdown, or .txt files found in the selection.',
      });
      return;
    }

    const bundleAsFolder = forceFolderBundle || Boolean(batch.folderLabel);
    setUploading(true);
    setStatusMsg(null);
    try {
      const res = await api.uploadMarkdownFiles({
        files: batch.files,
        isDefault: true,
        folderLabel: batch.folderLabel,
        bundleAsFolder,
      });
      const totalRules = res.standards.reduce((acc, s) => acc + s.extractedRulesCount, 0);
      setStatusMsg({
        type: 'ok',
        text: bundleAsFolder
          ? `Uploaded folder "${res.standards[0]?.title || batch.folderLabel || 'folder'}" as ONE combined standard (${res.fileCountInFolder || batch.files.length} files, ${totalRules} auto-check rules extracted).`
          : `Uploaded ${res.uploadedCount} .md file(s) (${res.createdCount} added, ${res.updatedCount} updated, ${totalRules} auto-check rules extracted).`,
      });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to upload .md files.',
      });
    } finally {
      setUploading(false);
    }
  }

  async function handleFilesOrFolderSelected(
    e: React.ChangeEvent<HTMLInputElement>,
    forceFolderBundle = false
  ) {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    try {
      const batch = await readSelectedMarkdownFiles(selected);
      await uploadBatch(batch, forceFolderBundle);
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to read selected .md files.',
      });
    } finally {
      e.target.value = '';
    }
  }

  async function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    try {
      const batch = await readDroppedMarkdownItems(e.dataTransfer);
      await uploadBatch(batch);
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to upload dropped .md files/folder.',
      });
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    const resolvedLanguage =
      language === '__custom__' ? customLanguage.trim() || 'general' : language;

    try {
      if (editingId) {
        const res = await api.updateStandard(editingId, {
          title: title.trim(),
          fileName: fileName.trim(),
          language: resolvedLanguage,
          description: description.trim(),
          content,
          isDefault,
        });
        setStatusMsg({
          type: 'ok',
          text: `Updated "${res.standard.fileName}" (${res.extractedRulesCount} auto-check rules extracted).`,
        });
      } else {
        const res = await api.createStandard({
          title: title.trim(),
          fileName: fileName.trim(),
          language: resolvedLanguage,
          description: description.trim(),
          content,
          isDefault,
        });
        setStatusMsg({
          type: 'ok',
          text: `Saved "${res.standard.fileName}" (${res.extractedRulesCount} auto-check rules extracted).`,
        });
      }
      setEditorOpen(false);
      onRefresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save .md standard.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleDefault(std: CodingStandard) {
    setStatusMsg(null);
    try {
      await api.updateStandard(std.id, { isDefault: !std.isDefault });
      setStatusMsg({
        type: 'ok',
        text: !std.isDefault
          ? `"${std.fileName}" enabled in Default Mode.`
          : `"${std.fileName}" removed from Default Mode.`,
      });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to toggle default mode.',
      });
    }
  }

  async function handleDelete(std: CodingStandard) {
    const confirmed = await popup.confirmPopup({
      title: 'Delete Coding Standard?',
      tone: 'danger',
      message: `Are you sure you want to delete "${std.fileName}"?`,
      detail: `${std.language.toUpperCase()} • ${std.extractedRulesCount} rules`,
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'No',
    });
    if (!confirmed) return;

    try {
      await api.deleteStandard(std.id);
      if (inspectStandard?.id === std.id) {
        setInspectStandard(null);
      }
      setStatusMsg({
        type: 'ok',
        text: `Deleted coding standard "${std.fileName}".`,
      });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
    }
  }

  async function handleInspect(std: CodingStandard) {
    setInspectStandard(std);
    setLoadingRules(true);
    try {
      const res = await api.getStandardDetail(std.id);
      setExtractedRules(res.extractedRules);
    } catch {
      setExtractedRules([]);
    } finally {
      setLoadingRules(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            <BookOpenCheck className="w-5 h-5 text-indigo-400" />
            Language Coding Standards (.md Guidelines)
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Upload and maintain Markdown (<span className="font-mono text-slate-300">.md</span>) coding guidelines per language. Mark standards as{' '}
            <strong className="text-amber-300">Default Mode</strong> or choose any specific guideline from the dropdown during branch comparisons.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".md,.markdown,.txt"
            onChange={(e) => handleFilesOrFolderSelected(e, false)}
            className="hidden"
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={(e) => handleFilesOrFolderSelected(e, true)}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <Upload className="w-4 h-4 text-indigo-400" />
            {uploading ? 'Uploading...' : 'Upload .md Files'}
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-emerald-500/40 text-emerald-200 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <FolderUp className="w-4 h-4 text-emerald-400" />
            Upload .md Folder
          </button>
          <button
            type="button"
            onClick={openCreateNew}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            Create .md Guideline
          </button>
        </div>
      </div>

      {/* Drag & Drop Upload Zone for .md Files or Folders */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragActive(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragActive(false);
        }}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed px-4 py-3 text-center text-xs transition-colors flex flex-col sm:flex-row items-center justify-between gap-2 ${
          dragActive
            ? 'border-indigo-400 bg-indigo-950/30 text-indigo-200'
            : 'border-slate-800 bg-slate-900/40 text-slate-400 hover:border-slate-700'
        }`}
      >
        <div className="flex items-center gap-2">
          <FolderUp className="w-4 h-4 text-indigo-400 shrink-0" />
          <span>
            Drag &amp; drop one or multiple <strong className="text-slate-200">.md files</strong> or an entire <strong className="text-slate-200">.md folder</strong> here to upload &amp; extract rules automatically.
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="text-indigo-300 hover:text-indigo-200 font-medium underline underline-offset-2"
          >
            Choose Files
          </button>
          <span className="text-slate-600">or</span>
          <button
            type="button"
            disabled={uploading}
            onClick={() => folderInputRef.current?.click()}
            className="text-emerald-300 hover:text-emerald-200 font-medium underline underline-offset-2"
          >
            Choose Folder
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/50 border border-slate-800 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search .md guidelines..."
              className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
          >
            <option value="all">All Languages ({standards.length})</option>
            {availableLanguages.map((lang) => (
              <option key={lang} value={lang}>
                {languageLabelMap.get(lang.toLowerCase()) || lang}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setDefaultOnly((p) => !p)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
              defaultOnly
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Star className="w-3.5 h-3.5" />
            Default Mode Only ({standards.filter((s) => s.isDefault).length})
          </button>
        </div>

        <div className="text-xs text-slate-400">
          {standards.filter((s) => s.isDefault).length} default standard(s) active for automatic & Default Mode checks
        </div>
      </div>

      <StatusBanner
        type={statusMsg?.type || 'info'}
        message={statusMsg?.text}
        onDismiss={() => setStatusMsg(null)}
      />

      {/* Standards List */}
      {filtered.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-12 text-center space-y-3">
          <FileText className="w-10 h-10 text-indigo-400 mx-auto" />
          <p className="text-slate-200 font-semibold">
            {standards.length === 0
              ? 'No coding standard .md files uploaded yet'
              : 'No .md guidelines match the current filter'}
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Upload your language-specific Markdown rules (e.g., TypeScript, Python, Go, C#, SQL, or AGENT.md) so branch comparisons check code against your exact engineering standards.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-400" />
              Upload .md Files
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-emerald-500/40 text-xs font-semibold text-emerald-200"
            >
              <FolderUp className="w-3.5 h-3.5 text-emerald-400" />
              Upload .md Folder
            </button>
            <button
              type="button"
              onClick={openCreateNew}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              Create .md Guideline
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((std) => (
            <div
              key={std.id}
              className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-3 min-w-0">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {std.fileName.endsWith('/') && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                          <FolderUp className="w-3 h-3" />
                          Folder
                        </span>
                      )}
                      <h3 className="text-sm font-bold text-white break-words min-w-0">
                        {std.title}
                      </h3>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0">
                        <Code2 className="w-3 h-3" />
                        {languageLabelMap.get(std.language.toLowerCase()) || std.language}
                      </span>
                      {std.isDefault && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-amber-500/15 text-amber-300 border border-amber-500/40 shrink-0">
                          <Star className="w-3 h-3 fill-amber-300" />
                          Default Mode
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-mono text-slate-400 break-all">{std.fileName}</div>
                  </div>

                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-emerald-300 shrink-0">
                    <Sparkles className="w-3 h-3" />
                    {std.extractedRulesCount} auto-rules
                  </span>
                </div>

                {std.description && (
                  <p className="text-xs text-slate-300">{std.description}</p>
                )}

                <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800/80 text-[11px] font-mono text-slate-400 max-h-24 overflow-hidden whitespace-pre-wrap">
                  {std.content.slice(0, 260)}
                  {std.content.length > 260 ? '...' : ''}
                </pre>
              </div>

              <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[11px] text-slate-500">
                  Updated {formatRelativeTime(std.updatedAt)}
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleDefault(std)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium transition-colors ${
                      std.isDefault
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Star className="w-3 h-3" />
                    {std.isDefault ? 'Default: ON' : 'Set Default'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleInspect(std)}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium"
                  >
                    Preview Rules
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(std)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-indigo-600 text-slate-200 hover:text-white text-[11px] font-medium transition-colors"
                  >
                    <Edit3 className="w-3 h-3" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(std)}
                    title="Delete coding standard"
                    className="p-1.5 rounded bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Inspect Extracted Rules Modal */}
      <ModalFrame
        open={Boolean(inspectStandard)}
        onClose={() => setInspectStandard(null)}
        maxWidthClass="max-w-4xl"
        title={
          inspectStandard
            ? `${inspectStandard.title} — Extracted Auto-Check Rules`
            : ''
        }
        subtitle={
          inspectStandard
            ? `${inspectStandard.fileName} • Language: ${inspectStandard.language} • ${extractedRules.length} deterministic rule(s) extracted`
            : undefined
        }
      >
        {inspectStandard && (
          <div className="space-y-4">
            {loadingRules ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Extracting rules from Markdown...
              </div>
            ) : extractedRules.length === 0 ? (
              <div className="p-4 rounded-xl bg-amber-950/20 border border-amber-500/30 text-xs text-amber-200">
                No deterministic token rules were extracted automatically from this Markdown file. When an external AI provider (OpenAI / Gemini / Anthropic) is enabled in Settings, the full Markdown text is still enforced by AI during reviews. Tip: Use backticks around forbidden patterns on lines with "Never", "Avoid", or "Do not" (e.g., <code>Never use `console.log`</code>) to enable offline deterministic enforcement too.
              </div>
            ) : (
              <div className="space-y-2">
                {extractedRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs min-w-0"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <SeverityBadge severity={rule.severity} />
                        <span className="font-semibold text-white break-words">
                          {rule.title}
                        </span>
                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-900 text-indigo-300 border border-slate-800 break-all">
                          {rule.token}
                        </span>
                      </div>
                      <p className="text-slate-400 break-words">{rule.description}</p>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">
                      {rule.id}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-300">
                Full Markdown Content
              </div>
              <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300 whitespace-pre-wrap overflow-x-auto max-h-72">
                {inspectStandard.content}
              </pre>
            </div>
          </div>
        )}
      </ModalFrame>

      {/* Upload / Create / Edit Modal */}
      <ModalFrame
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        maxWidthClass="max-w-3xl"
        title={
          editingId
            ? 'Edit Coding Standard (.md)'
            : 'Add Language Coding Standard (.md)'
        }
      >
        <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Guideline Title
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. TypeScript Backend Standards"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Markdown File Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fileName}
                    onChange={(e) => setFileName(e.target.value)}
                    placeholder="e.g. AGENT.md or python-rules.md"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Programming Language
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
                    <option value="__custom__">Other / Custom Language...</option>
                  </select>
                </div>

                {language === '__custom__' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Custom Language Name
                    </label>
                    <input
                      type="text"
                      required
                      value={customLanguage}
                      onChange={(e) => setCustomLanguage(e.target.value)}
                      placeholder="e.g. kotlin, swift, dart"
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Short Description (Optional)
                    </label>
                    <input
                      type="text"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="What does this guideline enforce?"
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                    />
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-300">
                    Markdown Rules Content (.md)
                  </label>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-[11px] text-indigo-400 hover:underline inline-flex items-center gap-1"
                  >
                    <Upload className="w-3 h-3" /> Load from .md file
                  </button>
                </div>
                <textarea
                  required
                  rows={12}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Paste or write your Markdown coding standards here..."
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs font-mono text-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer p-3 rounded-xl bg-slate-950 border border-slate-800">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
                />
                <Star className="w-4 h-4 text-amber-300" />
                <span>
                  <strong>Include in Default Mode</strong> — automatically apply this .md file whenever branch comparisons or commit checks run in Default Mode.
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save .md Guideline'}
                </button>
              </div>
            </form>
      </ModalFrame>
    </div>
  );
}
