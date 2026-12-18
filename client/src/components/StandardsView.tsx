import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenCheck,
  CheckCircle2,
  Code2,
  Edit3,
  FileText,
  FolderOpen,
  FolderUp,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Users,
  Wand2,
} from 'lucide-react';
import { api } from '../api/client';
import { usePopup } from '../context/PopupContext';
import { CodingStandard, PublicSettings, SeverityLevel } from '../types';
import {
  CollectedMdBatch,
  readDroppedMarkdownItems,
  readSelectedMarkdownFiles,
} from '../utils/mdUpload';
import { SeverityBadge, formatRelativeTime } from './Badges';
import { guardUserAiKeyForReview, hasConfiguredUserAiKey } from './CheckOptionsBar';
import { ModalFrame } from './ModalFrame';
import { ShareStandardModal } from './ShareStandardModal';
import { StatusBanner } from './StatusBanner';

interface StandardsViewProps {
  settings?: PublicSettings | null;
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

export function StandardsView({
  settings = null,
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

  // Unified Add / Upload .md Files & Folder state (top of section only)
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadDefaultMode, setUploadDefaultMode] = useState(true);
  const [showDiskPathInput, setShowDiskPathInput] = useState(
    Boolean(settings?.defaultMdFolderPath)
  );
  const [mdFolderPath, setMdFolderPath] = useState(settings?.defaultMdFolderPath || '');
  const [scanningFolder, setScanningFolder] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [importingFolder, setImportingFolder] = useState(false);
  const [reviewingAll, setReviewingAll] = useState(false);
  const [allRepoResults, setAllRepoResults] = useState<Array<{
    repositoryId: string;
    repositoryName: string;
    ok: boolean;
    riskScore?: number;
    productionVerdict?: string;
    error?: string;
  }> | null>(null);

  // Editor / Create New .md modal state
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

  // AI-Generated Suggested Language .md Files state (inside Create New .md popup)
  const [suggestedProfiles, setSuggestedProfiles] = useState<SuggestedProfile[]>(
    DEFAULT_SUGGESTED_PROFILES
  );
  const [generatingKey, setGeneratingKey] = useState<string | null>(null);
  const [customGenLang, setCustomGenLang] = useState('typescript');
  const [customGenFocus, setCustomGenFocus] = useState('');
  const [modalNotice, setModalNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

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

  const [shareModalStandardId, setShareModalStandardId] = useState<string | null>(null);
  const shareModalStandard =
    (shareModalStandardId && standards.find((s) => s.id === shareModalStandardId)) || null;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const modalFileInputRef = useRef<HTMLInputElement | null>(null);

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
        // Keep built-in fallback profiles
      });
  }, []);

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

  function applyLanguageToForm(nextLang: string) {
    const normalized = nextLang.trim().toLowerCase() || 'general';
    const isPreset = languages.some((l) => l.value.toLowerCase() === normalized);
    if (isPreset) {
      setLanguage(normalized);
      setCustomLanguage('');
    } else {
      setLanguage('__custom__');
      setCustomLanguage(nextLang);
    }
  }

  function openCreateNew() {
    setEditingId(null);
    setTitle('TypeScript Production Standards');
    setFileName('typescript-standards.md');
    setLanguage('typescript');
    setCustomLanguage('');
    setDescription('Standard production & code-quality rules for TypeScript repositories.');
    setContent(STARTER_MD_TEMPLATE);
    setIsDefault(true);
    setModalNotice(null);
    setEditorOpen(true);
  }

  function openEdit(std: CodingStandard) {
    setEditingId(std.id);
    setTitle(std.title);
    setFileName(std.fileName);
    applyLanguageToForm(std.language);
    setDescription(std.description);
    setContent(std.content);
    setIsDefault(std.isDefault);
    setModalNotice(null);
    setEditorOpen(true);
  }

  async function handleGenerateAiIntoModal(params: {
    key: string;
    language: string;
    title?: string;
    fileName?: string;
    focus?: string;
    tagline?: string;
  }) {
    setGeneratingKey(params.key);
    setModalNotice(null);
    try {
      const res = await api.generateAiStandard({
        language: params.language,
        title: params.title,
        fileName: params.fileName,
        focus: params.focus,
        saveImmediately: false,
      });

      const resolvedTitle =
        params.title || `${params.language.toUpperCase()} Production Coding Standards`;
      const resolvedFileName =
        params.fileName ||
        `${params.language.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-standards.md`;

      setTitle(resolvedTitle);
      setFileName(resolvedFileName);
      applyLanguageToForm(params.language);
      setDescription(
        `${params.tagline || `AI-generated ${params.language} coding standards`} (rev ${res.revisionId} via ${res.engineUsed})`
      );
      setContent(res.generatedContent);
      setModalNotice({
        type: 'ok',
        text: `AI generated "${resolvedFileName}" (rev ${res.revisionId}, ${res.extractedRulesCount} auto-rules via ${res.engineUsed}). Review below and click Save.`,
      });
    } catch (err) {
      setModalNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to generate AI coding standard.',
      });
    } finally {
      setGeneratingKey(null);
    }
  }

  async function handleLoadSingleModalFile(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    try {
      const batch = await readSelectedMarkdownFiles(selected);
      const first = batch.files[0];
      if (!first) {
        setModalNotice({
          type: 'err',
          text: 'Please choose a valid non-empty .md, .markdown, or .txt file.',
        });
        return;
      }
      const cleanName = first.relativePath.split('/').pop() || first.fileName;
      const heading = first.content.match(/^#\s+(.+)$/m)?.[1]?.trim();
      setFileName(cleanName);
      setTitle(heading || cleanName.replace(/\.(md|markdown|txt)$/i, ''));
      setContent(first.content);
      setModalNotice({
        type: 'ok',
        text: `Loaded "${cleanName}" into the editor.`,
      });
    } catch (err) {
      setModalNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to read selected file.',
      });
    } finally {
      e.target.value = '';
    }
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
        isDefault: uploadDefaultMode,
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

  async function handleScanMdFolder() {
    if (!mdFolderPath.trim()) return;
    setScanningFolder(true);
    setStatusMsg(null);
    try {
      const res = await api.scanMarkdownFolder(mdFolderPath.trim());
      setMdFolderPath(res.resolvedPath);
      setStatusMsg({
        type: 'ok',
        text: `Folder scanned ("${res.resolvedPath}" — ${res.standards.length} .md file(s), ${res.bundledFolderStandard?.extractedRulesCount ?? 0} auto-rules). Click Import Folder to add it to your library.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to scan .md folder.',
      });
    } finally {
      setScanningFolder(false);
    }
  }

  async function handleSaveDefaultMdFolder() {
    setSavingFolder(true);
    setStatusMsg(null);
    try {
      await api.updateSettings({ defaultMdFolderPath: mdFolderPath.trim() });
      setStatusMsg({
        type: 'ok',
        text: mdFolderPath.trim()
          ? `Saved "${mdFolderPath.trim()}" as Default .md Guidelines Folder.`
          : 'Cleared Default .md Guidelines Folder.',
      });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save .md folder.',
      });
    } finally {
      setSavingFolder(false);
    }
  }

  async function handleImportMdFolder() {
    if (!mdFolderPath.trim()) return;
    setImportingFolder(true);
    setStatusMsg(null);
    try {
      const res = await api.importMarkdownFolder(mdFolderPath.trim(), uploadDefaultMode);
      setStatusMsg({
        type: 'ok',
        text: `Imported folder "${res.resolvedPath}" as ONE unified Coding Standard (${res.fileCountInFolder ?? 1} files bundled).`,
      });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to import .md folder.',
      });
    } finally {
      setImportingFolder(false);
    }
  }

  async function handleReviewAllWithFolder() {
    if (!mdFolderPath.trim()) return;
    if (!guardUserAiKeyForReview(settings, popup)) return;
    setReviewingAll(true);
    setStatusMsg(null);
    setAllRepoResults(null);
    try {
      const res = await api.reviewAllReposWithStandards({
        standardMode: 'folder',
        mdFolderPath: mdFolderPath.trim(),
      });
      setAllRepoResults(res.results);
      setStatusMsg({
        type: res.failedCount === 0 ? 'ok' : 'err',
        text: `Reviewed ${res.reviewedCount}/${res.totalRepos} repositories (${res.failedCount} failed).`,
      });
      onRefresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to review all repositories.',
      });
    } finally {
      setReviewingAll(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setModalNotice(null);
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
      setModalNotice({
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
      {/* Top Unified Add New .md Files & Folders Section */}
      <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              <BookOpenCheck className="w-5 h-5 text-indigo-400" />
              Add &amp; Manage .md Coding Standards
            </h1>
            <p className="text-sm text-slate-400 mt-0.5">
              Upload <span className="font-mono text-slate-300">.md</span> files or entire folders, or create new guidelines with AI-generated language templates. Share with teammates via their 10-character User ID.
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
              onClick={openCreateNew}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              Create New .md File (Manual / AI)
            </button>
          </div>
        </div>

        {/* Single Unified File & Folder Upload Section (Top of .md Section Only) */}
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
          className={`rounded-xl border-2 border-dashed p-4 transition-colors space-y-3 ${
            dragActive
              ? 'border-indigo-400 bg-indigo-950/30 text-indigo-200'
              : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600'
          }`}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shrink-0 mt-0.5">
                <FolderUp className="w-4 h-4 text-indigo-400" />
              </div>
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-100">
                  Add New .md Files or .md Folder
                </div>
                <p className="text-[11px] text-slate-400">
                  Drag &amp; drop one or multiple <strong className="text-slate-200">.md files</strong> or an entire{' '}
                  <strong className="text-slate-200">.md folder</strong> here — folders bundle cleanly as one standard unit.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-indigo-400" />
                {uploading ? 'Uploading...' : 'Upload .md Files'}
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-emerald-500/40 text-emerald-200 text-xs font-semibold transition-colors disabled:opacity-50"
              >
                <FolderUp className="w-3.5 h-3.5 text-emerald-400" />
                Upload .md Folder
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={uploadDefaultMode}
                onChange={(e) => setUploadDefaultMode(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-indigo-600"
              />
              <Star className="w-3.5 h-3.5 text-amber-300" />
              Auto-enable uploaded files/folders in Default Mode
            </label>

            <div className="flex items-center gap-3">
              {settings?.defaultMdFolderPath && (
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-emerald-300">
                  Disk Folder: {settings.defaultMdFolderPath}
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowDiskPathInput((p) => !p)}
                className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 underline underline-offset-2"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                {showDiskPathInput ? 'Hide Server Disk Path' : 'Link Server Disk Path'}
              </button>
            </div>
          </div>

          {showDiskPathInput && (
            <div className="flex flex-col lg:flex-row gap-2 pt-2 border-t border-slate-800/80">
              <input
                type="text"
                value={mdFolderPath}
                onChange={(e) => setMdFolderPath(e.target.value)}
                placeholder="/home/user/company-coding-standards"
                className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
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
                  Scan
                </button>
                <button
                  type="button"
                  onClick={handleSaveDefaultMdFolder}
                  disabled={savingFolder}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-amber-300 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Default
                </button>
                <button
                  type="button"
                  onClick={handleImportMdFolder}
                  disabled={!mdFolderPath.trim() || importingFolder}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-indigo-300 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import Folder
                </button>
                <button
                  type="button"
                  onClick={handleReviewAllWithFolder}
                  disabled={!mdFolderPath.trim() || reviewingAll}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  {reviewingAll ? 'Reviewing...' : 'Review All Repos'}
                </button>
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
                        ? 'bg-slate-900 border-slate-800 text-slate-200'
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
              className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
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
          {standards.filter((s) => s.isDefault).length} default standard(s) active for automatic &amp; Default Mode checks
        </div>
      </div>

      <StatusBanner
        type={statusMsg?.type}
        message={statusMsg?.text}
        onDismiss={() => setStatusMsg(null)}
      />

      {/* Standards Library */}
      {filtered.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-12 text-center space-y-3">
          <FileText className="w-10 h-10 text-indigo-400 mx-auto" />
          <p className="text-slate-200 font-semibold">
            {standards.length === 0
              ? 'No coding standard .md files uploaded yet'
              : 'No .md guidelines match the current filter'}
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Upload your language-specific Markdown rules above or click &ldquo;Create New .md File&rdquo; to generate one with AI.
          </p>
          <button
            type="button"
            onClick={openCreateNew}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="w-3.5 h-3.5" />
            Create New .md File (Manual / AI)
          </button>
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
                      <h3 className="text-sm font-bold text-slate-100 break-words min-w-0">
                        {std.title}
                      </h3>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0">
                        <Code2 className="w-3 h-3" />
                        {languageLabelMap.get(std.language.toLowerCase()) || std.language}
                      </span>
                      {std.standardKind === 'review_memory' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-sky-500/20 text-sky-300 border border-sky-500/40 shrink-0">
                          <Sparkles className="w-3 h-3" />
                          Auto-Updated Review Memory
                        </span>
                      )}
                      {std.isDefault && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-amber-500/15 text-amber-300 border border-amber-500/40 shrink-0">
                          <Star className="w-3 h-3 fill-amber-300" />
                          Default Mode
                        </span>
                      )}
                      {std.isOwner === false && std.ownerUserCode && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-indigo-500/15 text-indigo-200 border border-indigo-500/30 shrink-0">
                          <Users className="w-3 h-3 text-indigo-300" />
                          Shared by {std.ownerDisplayName || 'Owner'} ({std.ownerUserCode})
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
                  {std.isOwner !== false ? (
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
                  ) : (
                    <span
                      title="Only the creator can modify Default Mode or update this .md file/folder"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-800 bg-slate-950 text-[11px] text-slate-400"
                    >
                      <Lock className="w-3 h-3 text-slate-500" />
                      Read-Only
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleInspect(std)}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium"
                  >
                    Preview Rules
                  </button>
                  {std.isOwner !== false && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShareModalStandardId(std.id)}
                        title="Share .md file or folder with another user via 10-character User ID"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-200 text-[11px] font-medium transition-colors"
                      >
                        <Share2 className="w-3 h-3 text-indigo-400" />
                        Share
                        {(std.sharedWith?.length || 0) > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-indigo-600/40 text-indigo-200">
                            {std.sharedWith!.length}
                          </span>
                        )}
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
                    </>
                  )}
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
                No deterministic token rules were extracted automatically from this Markdown file. When an external AI provider (OpenAI / Gemini / Anthropic) is enabled in Settings, the full Markdown text is still enforced by AI during reviews. Tip: Use backticks around forbidden patterns on lines with &ldquo;Never&rdquo;, &ldquo;Avoid&rdquo;, or &ldquo;Do not&rdquo; (e.g., <code>Never use `console.log`</code>) to enable offline deterministic enforcement too.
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
                        <span className="font-semibold text-slate-100 break-words">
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

      {/* Create New / Edit Coding Standard (.md) Modal — includes AI-Generated Suggested Language .md Files section */}
      <ModalFrame
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        maxWidthClass="max-w-4xl"
        title={
          editingId
            ? 'Edit Coding Standard (.md)'
            : 'Create New .md Guideline (Manual or AI-Generated)'
        }
        subtitle={
          editingId
            ? 'Update rules and Markdown content for your guideline'
            : 'Generate fresh language rules using AI-Generated Suggested Language .md Files or write your own below'
        }
      >
        <div className="space-y-5">
          <StatusBanner
            type={modalNotice?.type}
            message={modalNotice?.text}
            onDismiss={() => setModalNotice(null)}
          />

          {/* One Clean Section in Create New .md Popup: AI-Generated Suggested Language .md Files */}
          {!editingId && (
            <div className="rounded-xl bg-slate-950/75 border border-indigo-500/30 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <h3 className="text-xs font-bold text-slate-100">
                      AI-Generated Suggested Language .md Files
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Click any suggested language or enter a custom focus to generate fresh `.md` rules directly into the editor below.
                    </p>
                  </div>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-300 shrink-0 self-start sm:self-auto">
                  Engine:{' '}
                  <span className="text-indigo-300 font-medium">
                    {hasConfiguredUserAiKey(settings)
                      ? settings?.aiProvider
                      : 'AI Key Required'}
                  </span>
                </span>
              </div>

              {/* Custom Language AI Generator Bar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <select
                  value={customGenLang}
                  onChange={(e) => setCustomGenLang(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 sm:w-40"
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
                  placeholder="Optional AI focus (e.g., JWT auth, N+1 queries, container security)..."
                  className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                />
                <button
                  type="button"
                  disabled={generatingKey !== null}
                  onClick={() =>
                    handleGenerateAiIntoModal({
                      key: '__custom_ai__',
                      language: customGenLang.trim() || 'typescript',
                      focus: customGenFocus.trim() || undefined,
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shrink-0 disabled:opacity-50"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  {generatingKey === '__custom_ai__' ? 'Generating...' : 'AI Generate Custom'}
                </button>
              </div>

              {/* Suggested Language Preset Rows */}
              <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-slate-900/50 max-h-52 overflow-y-auto">
                {suggestedProfiles.map((profile) => {
                  const isGenerating = generatingKey === profile.key;
                  const alreadyOwned = standards.some(
                    (s) =>
                      s.isOwner !== false &&
                      s.fileName.toLowerCase() === profile.fileName.toLowerCase()
                  );

                  return (
                    <div
                      key={profile.key}
                      className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-900/80 transition-colors"
                    >
                      <div className="min-w-0 flex items-center gap-2 flex-1">
                        <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold uppercase shrink-0 w-24 text-center">
                          {profile.language}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-100 truncate">
                            {profile.title}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 truncate">
                            {profile.fileName}
                            {alreadyOwned && (
                              <span className="ml-2 text-emerald-400 font-sans">
                                (in your library)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={generatingKey !== null}
                        onClick={() =>
                          handleGenerateAiIntoModal({
                            key: profile.key,
                            language: profile.language,
                            title: profile.title,
                            fileName: profile.fileName,
                            focus: profile.focusAreas.join(', '),
                            tagline: profile.tagline,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-indigo-600/20 hover:bg-indigo-600 border border-indigo-500/40 text-indigo-200 hover:text-white text-[11px] font-semibold transition-colors disabled:opacity-50 shrink-0"
                      >
                        <RefreshCw className={`w-3 h-3 ${isGenerating ? 'animate-spin' : ''}`} />
                        {isGenerating ? 'Generating...' : 'AI Generate'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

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
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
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
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Programming Language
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
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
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
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                  />
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-300">
                  Markdown Rules Content (.md)
                </label>
                <div>
                  <input
                    ref={modalFileInputRef}
                    type="file"
                    accept=".md,.markdown,.txt"
                    onChange={handleLoadSingleModalFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => modalFileInputRef.current?.click()}
                    className="text-[11px] text-indigo-400 hover:underline inline-flex items-center gap-1"
                  >
                    <Upload className="w-3 h-3" /> Load from .md file
                  </button>
                </div>
              </div>
              <textarea
                required
                rows={10}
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
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save .md Guideline'}
              </button>
            </div>
          </form>
        </div>
      </ModalFrame>

      <ShareStandardModal
        standard={shareModalStandard}
        onClose={() => setShareModalStandardId(null)}
        onUpdated={onRefresh}
      />
    </div>
  );
}
