import {
  KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  ExternalLink,
  FileCode2,
  Files,
  GitBranch,
  GitCommitHorizontal,
  KeyRound,
  Keyboard,
  Lock,
  Maximize2,
  PanelBottom,
  PanelLeft,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import {
  CodeReviewDetail,
  CodeSuggestion,
  GitCredential,
  GitCredentialProvider,
  Repository,
  SuggestionStatus,
} from '../types';
import {
  notifyReviewUpdatedAcrossTabs,
  openWebVsCodeTab,
} from '../utils/vscodeLauncher';
import { SeverityBadge } from './Badges';

interface WebVsCodeReviewPanelProps {
  review: CodeReviewDetail;
  repository?: Repository | null;
  focusFilePath?: string | null;
  fullScreen?: boolean;
  onExitVsCode?: () => void;
  onReloadReview?: () => void;
  reloadingReview?: boolean;
  onSuggestionsUpdated?: (suggestions: CodeSuggestion[]) => void;
  onCommitted?: (commitSha: string) => void;
}

type ActivityTab = 'explorer' | 'scm' | 'problems';
type EditorViewMode = 'split_suggestions' | 'live_editor' | 'inline_diff';
type BottomTab = 'problems' | 'output';
type PaletteMode = 'closed' | 'files' | 'commands';
type OpenMenu = 'file' | 'edit' | 'view' | 'go' | null;

interface CommandItem {
  id: string;
  label: string;
  shortcut?: string;
  action: () => void;
}

const KEYBOARD_SHORTCUTS_LIST: Array<{ keys: string; desc: string }> = [
  { keys: 'Ctrl+P / Cmd+P', desc: 'Quick Open — Go to File' },
  { keys: 'Ctrl+Shift+P / F1', desc: 'Open Command Palette' },
  { keys: 'Ctrl+S / Cmd+S', desc: 'Save Current File Edits for Commit / .zip' },
  { keys: 'Ctrl+F / Cmd+F', desc: 'Find Inside Open File / Code' },
  { keys: 'Ctrl+B / Cmd+B', desc: 'Toggle Primary Side Bar' },
  { keys: 'Ctrl+J / Cmd+J', desc: 'Toggle Bottom Panel (Problems / Output)' },
  { keys: 'Ctrl+Shift+E', desc: 'Focus File Explorer' },
  { keys: 'Ctrl+Shift+G', desc: 'Focus Source Control (Git Commit)' },
  { keys: 'Ctrl+Shift+M', desc: 'Focus Problems Panel' },
  { keys: 'Ctrl+/ / Cmd+/', desc: 'Toggle Line Comment (Inside Code Editor)' },
  { keys: 'Tab / Shift+Tab', desc: 'Indent / Outdent 2 Spaces (Inside Code Editor)' },
  { keys: 'Alt+Left / Alt+Right', desc: 'Switch Between Open File Tabs' },
];

function detectLanguageLabel(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'TypeScript JSX';
  if (lower.endsWith('.ts')) return 'TypeScript';
  if (lower.endsWith('.jsx')) return 'JavaScript JSX';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return 'JavaScript';
  }
  if (lower.endsWith('.py')) return 'Python';
  if (lower.endsWith('.go')) return 'Go';
  if (lower.endsWith('.rs')) return 'Rust';
  if (lower.endsWith('.java')) return 'Java';
  if (lower.endsWith('.cs')) return 'C#';
  if (lower.endsWith('.json')) return 'JSON';
  if (lower.endsWith('.md')) return 'Markdown';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'YAML';
  if (lower.endsWith('.sql')) return 'SQL';
  if (lower.endsWith('.css')) return 'CSS';
  if (lower.endsWith('.html')) return 'HTML';
  return 'Plain Text';
}

function getLineCommentPrefix(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (
    lower.endsWith('.py') ||
    lower.endsWith('.sh') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.yaml') ||
    lower.endsWith('.rb')
  ) {
    return '# ';
  }
  if (lower.endsWith('.sql')) return '-- ';
  return '// ';
}

function StatusPill({ status }: { status: SuggestionStatus }) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold uppercase">
        <Check className="w-2.5 h-2.5" />
        Approved
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[10px] font-bold uppercase">
        <X className="w-2.5 h-2.5" />
        Rejected
      </span>
    );
  }
  if (status === 'committed') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[10px] font-bold uppercase">
        <GitCommitHorizontal className="w-2.5 h-2.5" />
        Committed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35 text-[10px] font-bold uppercase">
      Pending
    </span>
  );
}

function downloadBase64File(base64: string, fileName: string, mimeType: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function WebVsCodeReviewPanel({
  review,
  repository = null,
  focusFilePath = null,
  fullScreen = false,
  onExitVsCode,
  onReloadReview,
  reloadingReview = false,
  onSuggestionsUpdated,
  onCommitted,
}: WebVsCodeReviewPanelProps) {
  const [suggestions, setSuggestions] = useState<CodeSuggestion[]>(review.suggestions || []);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [ownerFlag, setOwnerFlag] = useState<boolean>(repository?.isOwner !== false);

  // Authentic vscode.dev chrome & navigation state
  const [activityTab, setActivityTab] = useState<ActivityTab>('explorer');
  const [showSidebar, setShowSidebar] = useState<boolean>(true);
  const [showBottomPanel, setShowBottomPanel] = useState<boolean>(false);
  const [bottomTab, setBottomTab] = useState<BottomTab>('problems');
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [paletteMode, setPaletteMode] = useState<PaletteMode>('closed');
  const [paletteQuery, setPaletteQuery] = useState<string>('');
  const [paletteActiveIdx, setPaletteActiveIdx] = useState<number>(0);
  const [showFindBar, setShowFindBar] = useState<boolean>(false);
  const [findQuery, setFindQuery] = useState<string>('');
  const [findMatchIdx, setFindMatchIdx] = useState<number>(0);
  const [showShortcutsModal, setShowShortcutsModal] = useState<boolean>(false);
  const [explorerExpanded, setExplorerExpanded] = useState<boolean>(true);

  const [selectedFile, setSelectedFile] = useState<string>(focusFilePath || '');
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [editorMode, setEditorMode] = useState<EditorViewMode>('split_suggestions');
  const [contextRadius, setContextRadius] = useState<number>(12);

  // Full file preview & live editable file overrides
  const [filePreview, setFilePreview] = useState<{
    filePath: string;
    originalContent: string;
    updatedContent: string;
    fromDiffFallback: boolean;
    suggestionLineMap: Record<string, number>;
  } | null>(null);
  const [loadingFilePreview, setLoadingFilePreview] = useState(false);
  const [customFileContents, setCustomFileContents] = useState<Record<string, string>>({});
  const [savedToast, setSavedToast] = useState<string>('');
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [outputLogs, setOutputLogs] = useState<string[]>([]);

  // Per-suggestion inline snippet editor
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftCode, setDraftCode] = useState<string>('');

  const defaultBranch =
    review.targetBranch || review.branch || repository?.defaultBranch || 'main';
  const [commitBranch, setCommitBranch] = useState<string>(defaultBranch);
  const [commitMessage, setCommitMessage] = useState<string>('');
  const [overrideToken, setOverrideToken] = useState<string>('');
  const [selectedCredentialId, setSelectedCredentialId] = useState<string>('');
  const [saveWriteKey, setSaveWriteKey] = useState<boolean>(true);
  const [savedGitCreds, setSavedGitCreds] = useState<GitCredential[]>([]);
  const [showTokenInput, setShowTokenInput] = useState(false);
  const [finalApprovalModal, setFinalApprovalModal] = useState<'zip' | 'commit' | null>(null);
  const [includePendingOnFinalApproval, setIncludePendingOnFinalApproval] =
    useState<boolean>(true);

  const [banner, setBanner] = useState<{
    type: 'ok' | 'err';
    text: string;
    url?: string | null;
  } | null>(null);

  const workbenchRootRef = useRef<HTMLDivElement | null>(null);
  const suggestionsScrollRef = useRef<HTMLDivElement | null>(null);
  const origPaneRef = useRef<HTMLDivElement | null>(null);
  const liveTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const liveGutterRef = useRef<HTMLDivElement | null>(null);
  const isSyncingScrollRef = useRef<boolean>(false);
  const paletteInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const lastAppliedFocusRef = useRef<string | null>(null);
  const pendingScrollLineRef = useRef<{ filePath: string; line: number } | null>(null);

  const captureScrollPositions = useCallback(() => {
    const innerTop = suggestionsScrollRef.current?.scrollTop ?? null;
    const winX = typeof window !== 'undefined' ? window.scrollX : 0;
    const winY = typeof window !== 'undefined' ? window.scrollY : 0;
    const ancestorScrolls: Array<{ el: HTMLElement; top: number }> = [];
    let curr = workbenchRootRef.current?.parentElement || null;
    while (curr) {
      if (curr.scrollHeight > curr.clientHeight) {
        ancestorScrolls.push({ el: curr, top: curr.scrollTop });
      }
      curr = curr.parentElement;
    }

    return () => {
      const apply = () => {
        if (suggestionsScrollRef.current !== null && innerTop !== null) {
          suggestionsScrollRef.current.scrollTop = innerTop;
        }
        for (const item of ancestorScrolls) {
          item.el.scrollTop = item.top;
        }
        if (typeof window !== 'undefined' && (window.scrollX !== winX || window.scrollY !== winY)) {
          window.scrollTo(winX, winY);
        }
      };
      requestAnimationFrame(() => {
        apply();
        requestAnimationFrame(apply);
      });
    };
  }, []);

  const isOwner = ownerFlag;
  const repoLabel = repository?.name || review.repositoryName || 'Workspace';
  const repoProvider = repository?.provider || review.provider;

  const appendLog = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString();
    setOutputLogs((prev) => [`[${ts}] ${msg}`, ...prev.slice(0, 49)]);
  }, []);

  useEffect(() => {
    if (repoProvider === 'local') {
      setSavedGitCreds([]);
      return;
    }
    api
      .listGitCredentials(repoProvider as GitCredentialProvider)
      .then((res) => setSavedGitCreds(res.credentials))
      .catch(() => setSavedGitCreds([]));
  }, [repoProvider]);

  useEffect(() => {
    setSuggestions(review.suggestions || []);
    setCommitBranch(
      review.targetBranch || review.branch || repository?.defaultBranch || 'main'
    );
    if (repository) {
      setOwnerFlag(repository.isOwner !== false);
    }
    setBanner(null);
    setEditingId(null);
    setCustomFileContents({});
    lastAppliedFocusRef.current = null;
    setOpenTabs([]);
    setSelectedFile(focusFilePath || '');

    let cancelled = false;
    setLoading(true);
    api
      .listReviewSuggestions(review.id)
      .then((res) => {
        if (cancelled) return;
        setSuggestions(res.suggestions);
        setOwnerFlag(res.isOwner);
        onSuggestionsUpdated?.(res.suggestions);
        appendLog(
          `Loaded ${res.suggestions.length} code suggestion(s) for ${repoLabel} (${defaultBranch}).`
        );
      })
      .catch(() => {
        // Fallback to embedded review.suggestions
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [review.id]);

  useEffect(() => {
    setSuggestions((prev) =>
      prev === review.suggestions ? prev : review.suggestions || []
    );
  }, [review.suggestions]);

  // Review findings that do not yet have an automated line-level suggestion
  const unmatchedFindings = useMemo(() => {
    const coveredFindingIds = new Set(
      suggestions.map((s) => s.findingId).filter((id): id is string => Boolean(id))
    );
    const coveredCoords = new Set(
      suggestions.map(
        (s) => `${s.filePath.replace(/\\/g, '/')}:${s.lineNumber ?? 0}:${s.ruleId}`
      )
    );
    return (review.findings || []).filter((f) => {
      if (coveredFindingIds.has(f.id)) return false;
      const coord = `${f.filePath.replace(/\\/g, '/')}:${f.lineNumber ?? 0}:${f.ruleId}`;
      return !coveredCoords.has(coord);
    });
  }, [review.findings, suggestions]);

  const totalProblemsCount = suggestions.length + unmatchedFindings.length;

  // All files in review (suggested + unmatched findings + diffFiles)
  const filesSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        filePath: string;
        items: CodeSuggestion[];
        manualFindingsCount: number;
        pending: number;
        approved: number;
        rejected: number;
        committed: number;
        isModifiedByUser: boolean;
      }
    >();

    for (const df of review.diffFiles) {
      map.set(df.filename, {
        filePath: df.filename,
        items: [],
        manualFindingsCount: 0,
        pending: 0,
        approved: 0,
        rejected: 0,
        committed: 0,
        isModifiedByUser: Object.prototype.hasOwnProperty.call(
          customFileContents,
          df.filename
        ),
      });
    }

    for (const s of suggestions) {
      let bucket = map.get(s.filePath);
      if (!bucket) {
        bucket = {
          filePath: s.filePath,
          items: [],
          manualFindingsCount: 0,
          pending: 0,
          approved: 0,
          rejected: 0,
          committed: 0,
          isModifiedByUser: Object.prototype.hasOwnProperty.call(
            customFileContents,
            s.filePath
          ),
        };
        map.set(s.filePath, bucket);
      }
      bucket.items.push(s);
      bucket[s.status] += 1;
    }

    for (const f of unmatchedFindings) {
      let bucket = map.get(f.filePath);
      if (!bucket) {
        bucket = {
          filePath: f.filePath,
          items: [],
          manualFindingsCount: 0,
          pending: 0,
          approved: 0,
          rejected: 0,
          committed: 0,
          isModifiedByUser: Object.prototype.hasOwnProperty.call(
            customFileContents,
            f.filePath
          ),
        };
        map.set(f.filePath, bucket);
      }
      bucket.manualFindingsCount += 1;
    }

    return Array.from(map.values()).sort(
      (a, b) =>
        b.items.length + b.manualFindingsCount - (a.items.length + a.manualFindingsCount) ||
        a.filePath.localeCompare(b.filePath)
    );
  }, [suggestions, unmatchedFindings, review.diffFiles, customFileContents]);

  const activeFilePath = useMemo(() => {
    if (selectedFile && filesSummary.some((f) => f.filePath === selectedFile)) {
      return selectedFile;
    }
    if (focusFilePath && filesSummary.some((f) => f.filePath === focusFilePath)) {
      return focusFilePath;
    }
    return filesSummary[0]?.filePath || selectedFile || '';
  }, [selectedFile, focusFilePath, filesSummary]);

  const selectFileTab = useCallback((fp: string) => {
    if (!fp) return;
    setSelectedFile(fp);
    setOpenTabs((prev) => (prev.includes(fp) ? prev : [...prev, fp]));
  }, []);

  useEffect(() => {
    if (focusFilePath && focusFilePath !== lastAppliedFocusRef.current) {
      lastAppliedFocusRef.current = focusFilePath;
      selectFileTab(focusFilePath);
    }
  }, [focusFilePath, selectFileTab]);

  useEffect(() => {
    if (activeFilePath && openTabs.length === 0) {
      setOpenTabs([activeFilePath]);
    }
  }, [activeFilePath, openTabs.length]);

  const desktopVsCodeUri = useMemo(() => {
    if (
      repository?.provider === 'local' &&
      repository.url &&
      !repository.url.startsWith('uploaded://') &&
      activeFilePath
    ) {
      const normalizedRoot = repository.url.replace(/\/+$/, '');
      const normalizedRel = activeFilePath.replace(/^\/+/, '');
      const lineNum =
        suggestions.find((s) => s.filePath === activeFilePath)?.lineNumber || 1;
      return `vscode://file/${normalizedRoot}/${normalizedRel}:${lineNum}`;
    }
    return null;
  }, [repository, activeFilePath, suggestions]);

  const activeFileSuggestions = useMemo(
    () => suggestions.filter((s) => s.filePath === activeFilePath),
    [suggestions, activeFilePath]
  );

  const activeFileManualFindings = useMemo(
    () => unmatchedFindings.filter((f) => f.filePath === activeFilePath),
    [unmatchedFindings, activeFilePath]
  );

  const openFileAtLineForEdit = useCallback(
    (filePath: string, lineNumber?: number | null) => {
      const targetPath = filePath || activeFilePath;
      if (targetPath) {
        selectFileTab(targetPath);
        if (lineNumber && lineNumber >= 1) {
          pendingScrollLineRef.current = { filePath: targetPath, line: lineNumber };
        }
      }
      setEditorMode('live_editor');
    },
    [activeFilePath, selectFileTab]
  );

  useEffect(() => {
    const pending = pendingScrollLineRef.current;
    if (!pending) return;
    if (editorMode !== 'live_editor' || loadingFilePreview) return;
    const hasCustom = Object.prototype.hasOwnProperty.call(customFileContents, pending.filePath);
    if (!hasCustom && filePreview?.filePath !== pending.filePath) return;

    pendingScrollLineRef.current = null;
    const targetLine = Math.max(1, pending.line);
    const timer = setTimeout(() => {
      const el = liveTextareaRef.current;
      const approxScroll = Math.max(0, (targetLine - 6) * 21);
      if (el) {
        el.focus();
        const textLines = el.value.split('\n');
        let startOffset = 0;
        for (let i = 0; i < Math.min(targetLine - 1, textLines.length); i += 1) {
          startOffset += textLines[i].length + 1;
        }
        const lineLen = textLines[targetLine - 1]?.length ?? 0;
        el.setSelectionRange(startOffset, startOffset + lineLen);
        el.scrollTop = approxScroll;
      }
      if (liveGutterRef.current) liveGutterRef.current.scrollTop = approxScroll;
      if (origPaneRef.current) origPaneRef.current.scrollTop = approxScroll;
      setCursorPos({ line: targetLine, col: 1 });
    }, 30);
    return () => clearTimeout(timer);
  }, [editorMode, activeFilePath, loadingFilePreview, filePreview, customFileContents]);

  const suggestionsSignature = useMemo(
    () =>
      activeFileSuggestions
        .map((s) => `${s.id}:${s.status}:${s.suggestedCode.length}`)
        .join('|'),
    [activeFileSuggestions]
  );

  useEffect(() => {
    if (!activeFilePath) {
      setFilePreview(null);
      return;
    }
    let cancelled = false;
    const isSameFile = filePreview?.filePath === activeFilePath;
    if (!isSameFile) {
      setLoadingFilePreview(true);
    }
    api
      .getReviewFileContent(review.id, activeFilePath, commitBranch)
      .then((res) => {
        if (cancelled) return;
        const restoreScroll = isSameFile ? captureScrollPositions() : null;
        setFilePreview({
          filePath: res.filePath,
          originalContent: res.originalContent,
          updatedContent: res.updatedContent,
          fromDiffFallback: res.fromDiffFallback,
          suggestionLineMap: res.suggestionLineMap,
        });
        restoreScroll?.();
      })
      .catch(() => {
        if (!cancelled && !isSameFile) setFilePreview(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingFilePreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [review.id, activeFilePath, commitBranch, suggestionsSignature, captureScrollPositions]);

  const currentEditableText = useMemo(() => {
    if (!activeFilePath) return '';
    if (Object.prototype.hasOwnProperty.call(customFileContents, activeFilePath)) {
      return customFileContents[activeFilePath].replace(/\r\n/g, '\n');
    }
    return (filePreview?.updatedContent || filePreview?.originalContent || '').replace(/\r\n/g, '\n');
  }, [activeFilePath, customFileContents, filePreview]);

  const fileOrigLines = useMemo(
    () => (filePreview ? filePreview.originalContent.replace(/\r\n/g, '\n').split('\n') : []),
    [filePreview]
  );
  const editableLines = useMemo(
    () => currentEditableText.split('\n'),
    [currentEditableText]
  );
  const editedFilesCount = Object.keys(customFileContents).length;

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let committed = 0;
    for (const s of suggestions) {
      if (s.status === 'pending') pending++;
      else if (s.status === 'approved') approved++;
      else if (s.status === 'rejected') rejected++;
      else if (s.status === 'committed') committed++;
    }
    return { pending, approved, rejected, committed };
  }, [suggestions]);

  const approvableCount = counts.pending + counts.rejected;
  const rejectableCount = counts.pending + counts.approved;
  const activeFileApprovableCount = activeFileSuggestions.filter(
    (s) => s.status === 'pending' || s.status === 'rejected'
  ).length;
  const activeFileRejectableCount = activeFileSuggestions.filter(
    (s) => s.status === 'pending' || s.status === 'approved'
  ).length;

  const readyToCommitCount = Math.max(
    counts.approved + counts.pending,
    editedFilesCount
  );
  const hasAnyFinalizableWork =
    counts.approved > 0 ||
    counts.pending > 0 ||
    counts.committed > 0 ||
    editedFilesCount > 0;

  useEffect(() => {
    const changeCount = Math.max(1, counts.approved + editedFilesCount);
    setCommitMessage(
      `fix(codeguard): apply ${changeCount} approved update${changeCount === 1 ? '' : 's'}`
    );
  }, [counts.approved, editedFilesCount]);

  // In-file Find matches (used with Ctrl+F)
  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q || !currentEditableText) return [] as Array<{ start: number; end: number; line: number }>;
    const hay = currentEditableText.toLowerCase();
    const out: Array<{ start: number; end: number; line: number }> = [];
    let pos = 0;
    while (pos < hay.length && out.length < 200) {
      const idx = hay.indexOf(q, pos);
      if (idx === -1) break;
      const lineNum = currentEditableText.slice(0, idx).split('\n').length;
      out.push({ start: idx, end: idx + q.length, line: lineNum });
      pos = idx + Math.max(1, q.length);
    }
    return out;
  }, [findQuery, currentEditableText]);

  const jumpToFindMatch = useCallback(
    (targetIdx: number) => {
      if (findMatches.length === 0) return;
      const wrapped =
        ((targetIdx % findMatches.length) + findMatches.length) % findMatches.length;
      setFindMatchIdx(wrapped);
      const match = findMatches[wrapped];
      setEditorMode('live_editor');
      setTimeout(() => {
        const el = liveTextareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(match.start, match.end);
        const approxScroll = Math.max(0, (match.line - 6) * 21);
        el.scrollTop = approxScroll;
        if (liveGutterRef.current) liveGutterRef.current.scrollTop = approxScroll;
        if (origPaneRef.current) origPaneRef.current.scrollTop = approxScroll;
        setCursorPos({ line: match.line, col: 1 });
      }, 20);
    },
    [findMatches]
  );

  // Synced vertical scrolling between Original Pane, Live Line Gutter, and Editable Textarea
  const handleOrigPaneScroll = () => {
    if (isSyncingScrollRef.current) return;
    const orig = origPaneRef.current;
    if (!orig) return;
    isSyncingScrollRef.current = true;
    if (liveTextareaRef.current) liveTextareaRef.current.scrollTop = orig.scrollTop;
    if (liveGutterRef.current) liveGutterRef.current.scrollTop = orig.scrollTop;
    requestAnimationFrame(() => {
      isSyncingScrollRef.current = false;
    });
  };

  const handleEditTextareaScroll = () => {
    const ed = liveTextareaRef.current;
    if (!ed) return;
    if (liveGutterRef.current) {
      liveGutterRef.current.scrollTop = ed.scrollTop;
    }
    if (isSyncingScrollRef.current) return;
    isSyncingScrollRef.current = true;
    if (origPaneRef.current) {
      origPaneRef.current.scrollTop = ed.scrollTop;
    }
    requestAnimationFrame(() => {
      isSyncingScrollRef.current = false;
    });
  };

  const handleSaveCurrentFile = useCallback(() => {
    if (!activeFilePath) return;
    if (
      loadingFilePreview &&
      !Object.prototype.hasOwnProperty.call(customFileContents, activeFilePath)
    ) {
      return;
    }
    setCustomFileContents((prev) => ({
      ...prev,
      [activeFilePath]: currentEditableText,
    }));
    const note = `Saved edits in ${activeFilePath} (ready for Commit / .zip)`;
    setSavedToast(note);
    appendLog(note);
    setTimeout(() => setSavedToast(''), 2400);
  }, [activeFilePath, currentEditableText, loadingFilePreview, customFileContents, appendLog]);

  const handleLiveEditorChange = (newVal: string) => {
    if (!activeFilePath) return;
    setCustomFileContents((prev) => ({
      ...prev,
      [activeFilePath]: newVal,
    }));
  };

  const handleResetCustomFile = () => {
    if (!activeFilePath) return;
    setCustomFileContents((prev) => {
      const next = { ...prev };
      delete next[activeFilePath];
      return next;
    });
    appendLog(`Reset "${activeFilePath}" back to suggested diff output.`);
  };

  const updateCursorFromTextarea = () => {
    const el = liveTextareaRef.current;
    if (!el) return;
    const before = el.value.slice(0, el.selectionStart || 0);
    const split = before.split('\n');
    setCursorPos({
      line: split.length,
      col: split[split.length - 1].length + 1,
    });
  };

  async function handleUpdateStatus(
    suggestion: CodeSuggestion,
    status: SuggestionStatus,
    customCode?: string
  ) {
    if (busyId === suggestion.id) return;
    const restoreScroll = captureScrollPositions();
    setBusyId(suggestion.id);
    setBanner(null);
    restoreScroll();
    try {
      const res = await api.updateReviewSuggestion(review.id, suggestion.id, {
        status,
        ...(customCode !== undefined ? { suggestedCode: customCode } : {}),
      });
      const next = suggestions.map((s) => (s.id === suggestion.id ? res.suggestion : s));
      setSuggestions(next);
      onSuggestionsUpdated?.(next);
      notifyReviewUpdatedAcrossTabs(review.id, review.repositoryId);
      appendLog(
        `Marked "${suggestion.title}" in ${suggestion.filePath} as ${status.toUpperCase()}${
          res.memoryUpdated ? ' (updated personal review-activity-memory.md)' : ''
        }.`
      );
      if (res.memoryUpdated) {
        setSavedToast(
          `Personal review-activity-memory.md updated (${status.toUpperCase()})`
        );
        setTimeout(() => setSavedToast(''), 2500);
      }
      if (editingId === suggestion.id) {
        setEditingId(null);
      }
      restoreScroll();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update suggestion.',
      });
      restoreScroll();
    } finally {
      setBusyId(null);
      restoreScroll();
    }
  }

  async function handleBulkStatus(status: SuggestionStatus, onlyActiveFile = false) {
    if (bulkBusy) return;
    const restoreScroll = captureScrollPositions();
    setBulkBusy(true);
    setBanner(null);
    restoreScroll();
    try {
      const targetIds = onlyActiveFile
        ? activeFileSuggestions.map((s) => s.id)
        : undefined;
      const res = await api.bulkUpdateReviewSuggestions(review.id, {
        status,
        suggestionIds: targetIds,
      });
      setSuggestions(res.suggestions);
      onSuggestionsUpdated?.(res.suggestions);
      notifyReviewUpdatedAcrossTabs(review.id, review.repositoryId);
      appendLog(
        `Bulk updated ${onlyActiveFile ? activeFilePath : 'all files'} to ${status.toUpperCase()}${
          res.memoryUpdated ? ' (updated personal review-activity-memory.md)' : ''
        }.`
      );
      if (res.memoryUpdated) {
        setSavedToast(
          `Personal review-activity-memory.md updated (${status.toUpperCase()})`
        );
        setTimeout(() => setSavedToast(''), 2500);
      }
      restoreScroll();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to bulk update suggestions.',
      });
      restoreScroll();
    } finally {
      setBulkBusy(false);
      restoreScroll();
    }
  }

  const finalApprovalItems = useMemo(() => {
    return suggestions.filter((s) => {
      if (s.status === 'rejected') return false;
      if (s.status === 'approved') return true;
      if (includePendingOnFinalApproval && s.status === 'pending') return true;
      return false;
    });
  }, [suggestions, includePendingOnFinalApproval]);

  function openFinalApproval(mode: 'zip' | 'commit') {
    if (mode === 'commit' && !isOwner) {
      setBanner({
        type: 'err',
        text: 'Only the repository creator can push commits. Use Download Updated Code (.zip) instead.',
      });
      return;
    }
    if (!hasAnyFinalizableWork) {
      setBanner({
        type: 'err',
        text: 'No code suggestions or custom file edits available to finalize.',
      });
      return;
    }
    setIncludePendingOnFinalApproval(counts.approved === 0);
    setFinalApprovalModal(mode);
  }

  async function executeConfirmedCommit() {
    const selectedIds = finalApprovalItems.map((s) => s.id);
    if (selectedIds.length === 0 && editedFilesCount === 0) {
      setBanner({
        type: 'err',
        text: 'Select or approve at least one suggested fix or edit a file before creating a commit.',
      });
      return;
    }

    setCommitting(true);
    setBanner(null);
    try {
      const res = await api.commitReviewSuggestions(review.id, {
        suggestionIds: selectedIds,
        customFileContents: editedFilesCount > 0 ? customFileContents : undefined,
        branch: commitBranch.trim() || defaultBranch,
        commitMessage: commitMessage.trim() || undefined,
        overrideToken: overrideToken.trim() || undefined,
        credentialId: !overrideToken.trim() && selectedCredentialId ? selectedCredentialId : undefined,
        saveCredential: Boolean(overrideToken.trim()) && saveWriteKey,
      });
      setSuggestions(res.suggestions);
      onSuggestionsUpdated?.(res.suggestions);
      notifyReviewUpdatedAcrossTabs(review.id, review.repositoryId);
      onCommitted?.(res.commitSha);
      setOverrideToken('');
      setCustomFileContents({});
      setFinalApprovalModal(null);
      appendLog(
        `Final Approval Commit ${res.commitSha.slice(0, 7)} on ${res.branch} — solved ${res.solvedTopicsCount} issue(s).`
      );
      setBanner({
        type: 'ok',
        text: `Final Approval Complete: Created commit ${res.commitSha.slice(0, 7)} on "${res.branch}" (${res.filesUpdated.length} file(s)) and marked ${res.solvedTopicsCount} code issue(s) as Solved!`,
        url: res.commitUrl,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create commit.',
      });
    } finally {
      setCommitting(false);
    }
  }

  async function executeConfirmedDownload() {
    const selectedIds = finalApprovalItems.map((s) => s.id);
    if (
      selectedIds.length === 0 &&
      counts.committed === 0 &&
      editedFilesCount === 0
    ) {
      setBanner({
        type: 'err',
        text: 'Select or approve at least one suggested fix or edit a file before downloading.',
      });
      return;
    }

    setDownloading(true);
    setBanner(null);
    try {
      const res = await api.downloadReviewSuggestions(review.id, {
        suggestionIds: selectedIds,
        customFileContents: editedFilesCount > 0 ? customFileContents : undefined,
        branch: commitBranch.trim() || defaultBranch,
        recordFixActivity: true,
        finalApproval: true,
      });
      if (res.suggestions) {
        setSuggestions(res.suggestions);
        onSuggestionsUpdated?.(res.suggestions);
      }
      downloadBase64File(res.zipBase64, res.zipFileName, 'application/zip');
      setCustomFileContents({});
      setFinalApprovalModal(null);
      notifyReviewUpdatedAcrossTabs(review.id, review.repositoryId);
      onCommitted?.(review.commitSha);
      appendLog(
        `Final Approval Zip "${res.zipFileName}" downloaded — solved ${res.solvedTopicsCount} issue(s).`
      );
      setBanner({
        type: 'ok',
        text: `Final Approval Complete: Downloaded ${res.zipFileName} (${res.files.length} updated file(s)) and marked ${res.solvedTopicsCount} code issue(s) as Solved!`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to prepare updated code download.',
      });
    } finally {
      setDownloading(false);
    }
  }

  function handleCreateCommit() {
    openFinalApproval('commit');
  }

  function handleDownloadBundle() {
    openFinalApproval('zip');
  }

  // VS Code Command Palette actions list
  const commands: CommandItem[] = useMemo(
    () => [
      {
        id: 'save',
        label: 'File: Save Current File Edits',
        shortcut: 'Ctrl+S',
        action: handleSaveCurrentFile,
      },
      {
        id: 'sidebar',
        label: 'View: Toggle Primary Side Bar Visibility',
        shortcut: 'Ctrl+B',
        action: () => setShowSidebar((v) => !v),
      },
      {
        id: 'panel',
        label: 'View: Toggle Panel Visibility',
        shortcut: 'Ctrl+J',
        action: () => setShowBottomPanel((v) => !v),
      },
      {
        id: 'explorer',
        label: 'View: Show Explorer',
        shortcut: 'Ctrl+Shift+E',
        action: () => {
          setActivityTab('explorer');
          setShowSidebar(true);
        },
      },
      {
        id: 'scm',
        label: 'View: Show Source Control',
        shortcut: 'Ctrl+Shift+G',
        action: () => {
          setActivityTab('scm');
          setShowSidebar(true);
        },
      },
      {
        id: 'problems',
        label: 'View: Focus Problems Panel',
        shortcut: 'Ctrl+Shift+M',
        action: () => {
          setBottomTab('problems');
          setShowBottomPanel(true);
        },
      },
      {
        id: 'mode-split',
        label: 'View: Switch to Split Diff Editor',
        action: () => setEditorMode('split_suggestions'),
      },
      {
        id: 'mode-edit',
        label: 'View: Switch to Live Editable Full Code Editor',
        action: () => setEditorMode('live_editor'),
      },
      {
        id: 'mode-inline',
        label: 'View: Switch to Inline Diff Editor',
        action: () => setEditorMode('inline_diff'),
      },
      {
        id: 'find',
        label: 'Edit: Find in File',
        shortcut: 'Ctrl+F',
        action: () => {
          setShowFindBar(true);
          setTimeout(() => findInputRef.current?.focus(), 20);
        },
      },
      {
        id: 'approve-all',
        label: 'Review: Approve All Pending Suggestions',
        action: () => handleBulkStatus('approved'),
      },
      {
        id: 'reject-all',
        label: 'Review: Reject All Pending Suggestions',
        action: () => handleBulkStatus('rejected'),
      },
      {
        id: 'commit',
        label: 'Git: Create 1 Commit with Approved Changes',
        action: handleCreateCommit,
      },
      {
        id: 'download-zip',
        label: 'Export: Download Updated Code (.zip)',
        action: handleDownloadBundle,
      },
      {
        id: 'shortcuts',
        label: 'Preferences: Open Keyboard Shortcuts',
        shortcut: 'F1',
        action: () => setShowShortcutsModal(true),
      },
    ],
    [handleSaveCurrentFile, activeFilePath]
  );

  // Code editor specific shortcuts: Tab indent, Shift+Tab outdent, Ctrl+/ line comment
  const handleTextareaKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const val = el.value;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;

    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        const block = val.slice(lineStart, end);
        const outdented = block
          .split('\n')
          .map((l) => (l.startsWith('  ') ? l.slice(2) : l.startsWith('\t') ? l.slice(1) : l))
          .join('\n');
        const next = val.slice(0, lineStart) + outdented + val.slice(end);
        handleLiveEditorChange(next);
        setTimeout(() => {
          el.setSelectionRange(Math.max(lineStart, start - 2), lineStart + outdented.length);
        }, 0);
      } else if (start === end) {
        const next = val.slice(0, start) + '  ' + val.slice(end);
        handleLiveEditorChange(next);
        setTimeout(() => {
          el.setSelectionRange(start + 2, start + 2);
        }, 0);
      } else {
        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        const block = val.slice(lineStart, end);
        const indented = block
          .split('\n')
          .map((l) => '  ' + l)
          .join('\n');
        const next = val.slice(0, lineStart) + indented + val.slice(end);
        handleLiveEditorChange(next);
        setTimeout(() => {
          el.setSelectionRange(start + 2, lineStart + indented.length);
        }, 0);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      const prefix = getLineCommentPrefix(activeFilePath);
      const lineStart = val.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = val.indexOf('\n', end);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const slice = val.slice(lineStart, lineEnd);
      const sliceLines = slice.split('\n');
      const allCommented = sliceLines.every((l) => l.trimStart().startsWith(prefix.trim()));
      const updatedSlice = sliceLines
        .map((l) => {
          if (allCommented) {
            return l.replace(new RegExp(`^(\\s*)${prefix.trim().replace('/', '\\/')}\\s?`), '$1');
          }
          return prefix + l;
        })
        .join('\n');
      const next = val.slice(0, lineStart) + updatedSlice + val.slice(lineEnd);
      handleLiveEditorChange(next);
      setTimeout(() => {
        el.setSelectionRange(lineStart, lineStart + updatedSlice.length);
      }, 0);
    }
  };

  // Global VS Code keyboard shortcuts inside the page/panel
  useEffect(() => {
    if (repoProvider === 'local') {
      setSavedGitCreds([]);
      return;
    }
    api
      .listGitCredentials(repoProvider as GitCredentialProvider)
      .then((res) => setSavedGitCreds(res.credentials))
      .catch(() => setSavedGitCreds([]));
  }, [repoProvider]);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'F1' || (mod && e.shiftKey && e.key.toLowerCase() === 'p')) {
        e.preventDefault();
        setPaletteMode('commands');
        setPaletteQuery('');
        setPaletteActiveIdx(0);
        setTimeout(() => paletteInputRef.current?.focus(), 20);
        return;
      }

      if (mod && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPaletteMode('files');
        setPaletteQuery('');
        setPaletteActiveIdx(0);
        setTimeout(() => paletteInputRef.current?.focus(), 20);
        return;
      }

      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveCurrentFile();
        return;
      }

      if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setShowSidebar((v) => !v);
        return;
      }

      if (mod && (e.key.toLowerCase() === 'j' || e.key === '`')) {
        e.preventDefault();
        setShowBottomPanel((v) => !v);
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setActivityTab('explorer');
        setShowSidebar(true);
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setActivityTab('scm');
        setShowSidebar(true);
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setBottomTab('problems');
        setShowBottomPanel(true);
        return;
      }

      if (mod && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindBar(true);
        setTimeout(() => findInputRef.current?.focus(), 20);
        return;
      }

      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const tabs = openTabs.length > 0 ? openTabs : filesSummary.map((f) => f.filePath);
        if (tabs.length <= 1) return;
        e.preventDefault();
        const curIdx = tabs.indexOf(activeFilePath);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx = (Math.max(0, curIdx) + delta + tabs.length) % tabs.length;
        selectFileTab(tabs[nextIdx]);
        return;
      }

      if (e.key === 'Escape') {
        setPaletteMode('closed');
        setOpenMenu(null);
        setShowFindBar(false);
        setShowShortcutsModal(false);
      }
    };

    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [handleSaveCurrentFile, openTabs, filesSummary, activeFilePath, selectFileTab]);

  // Filtered palette items
  const paletteItems = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (paletteMode === 'files') {
      return filesSummary
        .filter((f) => !q || f.filePath.toLowerCase().includes(q))
        .map((f) => ({
          id: f.filePath,
          label: f.filePath,
          sublabel:
            f.items.length + f.manualFindingsCount > 0
              ? `${f.items.length + f.manualFindingsCount} issue(s)`
              : f.isModifiedByUser
                ? 'Modified'
                : 'Changed file',
          action: () => {
            selectFileTab(f.filePath);
            setPaletteMode('closed');
          },
        }));
    }
    if (paletteMode === 'commands') {
      return commands
        .filter((c) => !q || c.label.toLowerCase().includes(q))
        .map((c) => ({
          id: c.id,
          label: c.label,
          sublabel: c.shortcut || '',
          action: () => {
            c.action();
            setPaletteMode('closed');
          },
        }));
    }
    return [];
  }, [paletteMode, paletteQuery, filesSummary, commands, selectFileTab]);

  if (loading && suggestions.length === 0 && review.diffFiles.length === 0) {
    return (
      <div
        className={`vscode-workbench bg-[#1e1e1e] text-[#cccccc] flex items-center justify-center text-sm ${
          fullScreen ? 'h-screen w-screen' : 'h-[760px] rounded-xl border border-[#333337]'
        }`}
      >
        Opening vscode.dev workspace for {repoLabel}...
      </div>
    );
  }

  const breadcrumbs = activeFilePath ? activeFilePath.split('/') : ['Workspace'];

  return (
    <div
      ref={workbenchRootRef}
      onClick={() => openMenu && setOpenMenu(null)}
      className={`vscode-workbench bg-[#1e1e1e] text-[#cccccc] flex flex-col overflow-hidden border border-[#333337] ${
        fullScreen ? 'h-screen w-screen' : 'h-[780px] rounded-xl shadow-2xl'
      }`}
    >
      {/* 1. AUTHENTIC VSCODE.DEV TITLE BAR */}
      <header className="h-9 bg-[#323233] border-b border-[#1b1b1c] px-2.5 flex items-center justify-between gap-2 shrink-0 relative z-30">
        <div className="flex items-center gap-1 min-w-0">
          {fullScreen && onExitVsCode && (
            <button
              type="button"
              onClick={onExitVsCode}
              className="px-2 py-0.5 mr-1 rounded bg-[#252526] hover:bg-[#3c3c3c] text-[11px] font-medium text-white border border-[#454545]"
            >
              Dashboard
            </button>
          )}

          <span className="w-5 h-5 rounded bg-[#007acc] flex items-center justify-center text-white shrink-0 mr-1">
            <Code2 className="w-3.5 h-3.5" />
          </span>

          {/* Top Menu Bar like vscode.dev */}
          <div className="hidden md:flex items-center gap-0.5 text-[12px] relative">
            {(
              [
                { id: 'file', label: 'File' },
                { id: 'edit', label: 'Edit' },
                { id: 'view', label: 'View' },
                { id: 'go', label: 'Go' },
              ] as const
            ).map((m) => (
              <div key={m.id} className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenu(openMenu === m.id ? null : m.id);
                  }}
                  className={`px-2 py-1 rounded text-[12px] ${
                    openMenu === m.id
                      ? 'bg-[#505050] text-white'
                      : 'text-[#cccccc] hover:bg-[#3c3c3c]'
                  }`}
                >
                  {m.label}
                </button>

                {openMenu === m.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 top-full mt-0.5 w-64 bg-[#252526] border border-[#454545] rounded shadow-2xl py-1 z-50 text-xs"
                  >
                    {m.id === 'file' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            handleSaveCurrentFile();
                            setOpenMenu(null);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Save Edited File</span>
                          <span className="text-[#858585]">Ctrl+S</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleDownloadBundle();
                            setOpenMenu(null);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Download Updated Code (.zip)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleCreateCommit();
                            setOpenMenu(null);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Commit Approved Changes (1 Commit)</span>
                        </button>
                      </>
                    )}
                    {m.id === 'edit' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowFindBar(true);
                            setOpenMenu(null);
                            setTimeout(() => findInputRef.current?.focus(), 20);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Find in File</span>
                          <span className="text-[#858585]">Ctrl+F</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditorMode('live_editor');
                            setOpenMenu(null);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Switch to Edit Full Code</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleBulkStatus('approved');
                            setOpenMenu(null);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Approve All Pending</span>
                        </button>
                      </>
                    )}
                    {m.id === 'view' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setPaletteMode('commands');
                            setOpenMenu(null);
                            setTimeout(() => paletteInputRef.current?.focus(), 20);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Command Palette...</span>
                          <span className="text-[#858585]">Ctrl+Shift+P</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowSidebar((v) => !v);
                            setOpenMenu(null);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Toggle Primary Side Bar</span>
                          <span className="text-[#858585]">Ctrl+B</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowBottomPanel((v) => !v);
                            setOpenMenu(null);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Toggle Bottom Panel</span>
                          <span className="text-[#858585]">Ctrl+J</span>
                        </button>
                      </>
                    )}
                    {m.id === 'go' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setPaletteMode('files');
                            setOpenMenu(null);
                            setTimeout(() => paletteInputRef.current?.focus(), 20);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Go to File...</span>
                          <span className="text-[#858585]">Ctrl+P</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowShortcutsModal(true);
                            setOpenMenu(null);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-[#094771] flex justify-between text-left"
                        >
                          <span>Keyboard Shortcuts</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Center Command Center Search Bar (Ctrl+P) */}
        <button
          type="button"
          onClick={() => {
            setPaletteMode('files');
            setPaletteQuery('');
            setPaletteActiveIdx(0);
            setTimeout(() => paletteInputRef.current?.focus(), 20);
          }}
          className="flex-1 max-w-md h-6 rounded bg-[#252526] hover:bg-[#2a2d2e] border border-[#454545] px-3 flex items-center justify-center gap-2 text-[11px] text-[#cccccc] truncate"
          title="Quick Open File (Ctrl+P) or Command Palette (Ctrl+Shift+P / F1)"
        >
          <Search className="w-3 h-3 text-[#858585] shrink-0" />
          <span className="truncate">
            {repoLabel} ({commitBranch}) — Search files (Ctrl+P)
          </span>
        </button>

        {/* Right Window Layout Icons */}
        <div className="flex items-center gap-1 shrink-0">
          {savedToast && (
            <span className="hidden lg:inline text-[11px] text-emerald-300 mr-2">
              {savedToast}
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowShortcutsModal((v) => !v)}
            className="p-1 rounded hover:bg-[#3c3c3c] text-[#cccccc]"
            title="Keyboard Shortcuts"
          >
            <Keyboard className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowSidebar((v) => !v)}
            className={`p-1 rounded hover:bg-[#3c3c3c] ${
              showSidebar ? 'text-white' : 'text-[#858585]'
            }`}
            title="Toggle Primary Side Bar (Ctrl+B)"
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowBottomPanel((v) => !v)}
            className={`p-1 rounded hover:bg-[#3c3c3c] ${
              showBottomPanel ? 'text-white' : 'text-[#858585]'
            }`}
            title="Toggle Panel (Ctrl+J)"
          >
            <PanelBottom className="w-3.5 h-3.5" />
          </button>
          {fullScreen && onReloadReview && (
            <button
              type="button"
              onClick={onReloadReview}
              disabled={reloadingReview}
              className="px-2 py-0.5 rounded bg-[#252526] hover:bg-[#3c3c3c] text-[11px] text-slate-200 border border-[#454545]"
            >
              {reloadingReview ? 'Syncing...' : 'Sync'}
            </button>
          )}
          {!fullScreen && (
            <button
              type="button"
              onClick={() => openWebVsCodeTab(review.id, activeFilePath || focusFilePath)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0e639c] hover:bg-[#1177bb] text-white text-[11px] font-semibold"
              title="Open full-screen vscode.dev workbench in a new browser tab"
            >
              <Maximize2 className="w-3 h-3" />
              New Tab
            </button>
          )}
        </div>
      </header>

      {/* FLOATING VSCODE COMMAND PALETTE / QUICK OPEN */}
      {paletteMode !== 'closed' && (
        <div
          className="fixed inset-0 bg-black/30 z-50 flex items-start justify-center pt-12 px-4"
          onClick={() => setPaletteMode('closed')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-[#252526] border border-[#454545] rounded-md shadow-2xl overflow-hidden"
          >
            <div className="p-2 border-b border-[#3c3c3c] flex items-center gap-2">
              <span className="text-[11px] font-mono text-[#007acc] font-bold">
                {paletteMode === 'commands' ? '>' : 'File'}
              </span>
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(e) => {
                  setPaletteQuery(e.target.value);
                  setPaletteActiveIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setPaletteActiveIdx((i) =>
                      Math.min(Math.max(0, paletteItems.length - 1), i + 1)
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setPaletteActiveIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter' && paletteItems[paletteActiveIdx]) {
                    e.preventDefault();
                    paletteItems[paletteActiveIdx].action();
                  } else if (e.key === 'Escape') {
                    setPaletteMode('closed');
                  }
                }}
                placeholder={
                  paletteMode === 'commands'
                    ? 'Type a command to run...'
                    : 'Type a file name to open...'
                }
                className="flex-1 bg-[#3c3c3c] border border-[#007acc] rounded px-2.5 py-1 text-xs text-white focus:outline-none"
              />
            </div>
            <div className="max-h-72 overflow-y-auto py-1">
              {paletteItems.length === 0 ? (
                <div className="px-3 py-4 text-xs text-[#858585] text-center">
                  No matching items
                </div>
              ) : (
                paletteItems.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.action}
                    className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-3 ${
                      idx === paletteActiveIdx
                        ? 'bg-[#094771] text-white'
                        : 'text-[#cccccc] hover:bg-[#2a2d2e]'
                    }`}
                  >
                    <span className="truncate font-mono">{item.label}</span>
                    {item.sublabel && (
                      <span className="text-[11px] text-[#999999] shrink-0">
                        {item.sublabel}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* FINAL APPROVAL CONFIRMATION POPUP BEFORE ZIP DOWNLOAD OR COMMIT */}
      {finalApprovalModal && (
        <div
          className="fixed inset-0 bg-black/65 z-50 flex items-center justify-center p-4"
          onClick={() => !committing && !downloading && setFinalApprovalModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-[#252526] border border-[#454545] rounded-xl shadow-2xl overflow-hidden text-xs"
          >
            <div className="px-4 py-3 bg-[#323233] border-b border-[#3c3c3c] flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-white text-sm">
                <CheckCheck className="w-4 h-4 text-emerald-400" />
                <span>
                  {finalApprovalModal === 'zip'
                    ? 'Final Approval — Download Updated Code (.zip)'
                    : 'Final Approval — Create 1 Commit'}
                </span>
              </div>
              <button
                type="button"
                disabled={committing || downloading}
                onClick={() => setFinalApprovalModal(null)}
                className="text-[#858585] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 max-h-[70vh] overflow-y-auto">
              {banner && banner.type === 'err' && (
                <div className="p-3 rounded-lg bg-rose-950/75 border border-rose-500/50 text-rose-200 text-xs whitespace-pre-wrap">
                  {banner.text}
                </div>
              )}
              <div className="p-3 rounded-lg bg-emerald-950/35 border border-emerald-500/35 text-emerald-200 leading-relaxed">
                Confirming <strong>Final Approval</strong> will{' '}
                {finalApprovalModal === 'zip'
                  ? 'download your updated code (.zip)'
                  : `create 1 commit on branch "${commitBranch}"`}{' '}
                and automatically mark these code issues as <strong>Solved</strong> in this repository&apos;s issue tracker and update your personal{' '}
                <span className="font-mono text-emerald-300">review-activity-memory.md</span>.
              </div>

              {counts.pending > 0 && (
                <label className="flex items-center gap-2 p-2.5 rounded bg-[#1e1e1e] border border-[#3c3c3c] cursor-pointer text-[#cccccc]">
                  <input
                    type="checkbox"
                    checked={includePendingOnFinalApproval}
                    onChange={(e) => setIncludePendingOnFinalApproval(e.target.checked)}
                    className="rounded border-slate-600 text-emerald-500"
                  />
                  <span>
                    Also approve &amp; include <strong>{counts.pending}</strong> remaining pending suggestion(s) in this final approval
                  </span>
                </label>
              )}

              {finalApprovalModal === 'commit' && (
                <div className="space-y-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#cccccc] mb-1">
                      Target Branch
                    </label>
                    <input
                      type="text"
                      value={commitBranch}
                      onChange={(e) => setCommitBranch(e.target.value)}
                      className="w-full rounded bg-[#1e1e1e] border border-[#3c3c3c] px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#cccccc] mb-1">
                      Commit Message
                    </label>
                    <input
                      type="text"
                      value={commitMessage}
                      onChange={(e) => setCommitMessage(e.target.value)}
                      className="w-full rounded bg-[#1e1e1e] border border-[#3c3c3c] px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#999999]">
                  Issues &amp; Files to Mark Solved ({finalApprovalItems.length} suggestion(s) •{' '}
                  {editedFilesCount} direct file edit(s))
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-[#333337] rounded border border-[#333337] bg-[#1e1e1e]">
                  {Object.keys(customFileContents).map((fp) => (
                    <div
                      key={`fa-f-${fp}`}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-sky-300 font-mono text-[11px]"
                    >
                      <span>{fp}</span>
                      <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-[10px]">
                        Direct Edit • Will Solve
                      </span>
                    </div>
                  ))}
                  {finalApprovalItems.map((s) => (
                    <div
                      key={`fa-s-${s.id}`}
                      className="px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-white font-medium truncate">{s.title}</div>
                        <div className="font-mono text-[10px] text-[#858585] truncate">
                          {s.filePath}
                          {s.lineNumber ? `:${s.lineNumber}` : ''}
                        </div>
                      </div>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-semibold shrink-0">
                        Will Solve
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-4 py-3 bg-[#1e1e1e] border-t border-[#3c3c3c] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={committing || downloading}
                onClick={() => setFinalApprovalModal(null)}
                className="px-3 py-1.5 rounded bg-[#3c3c3c] hover:bg-[#4a4a4c] text-white font-medium"
              >
                Cancel
              </button>
              {finalApprovalModal === 'zip' ? (
                <button
                  type="button"
                  disabled={downloading || (finalApprovalItems.length === 0 && editedFilesCount === 0)}
                  onClick={() => void executeConfirmedDownload()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloading
                    ? 'Finalizing & Downloading...'
                    : 'Final Approve & Download (.zip)'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={committing || (finalApprovalItems.length === 0 && editedFilesCount === 0)}
                  onClick={() => void executeConfirmedCommit()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold"
                >
                  <GitCommitHorizontal className="w-3.5 h-3.5" />
                  {committing
                    ? 'Finalizing & Committing...'
                    : 'Final Approve & Create Commit'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* KEYBOARD SHORTCUTS OVERLAY */}
      {showShortcutsModal && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          onClick={() => setShowShortcutsModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#252526] border border-[#454545] rounded-lg shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-2.5 bg-[#323233] border-b border-[#3c3c3c] flex items-center justify-between">
              <span className="text-xs font-bold text-white flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-[#007acc]" />
                VS Code Shortcuts Reference
              </span>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                className="text-[#858585] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 divide-y divide-[#333337] max-h-96 overflow-y-auto">
              {KEYBOARD_SHORTCUTS_LIST.map((sc) => (
                <div
                  key={sc.keys}
                  className="py-2 flex items-center justify-between gap-4 text-xs"
                >
                  <span className="text-[#cccccc]">{sc.desc}</span>
                  <kbd className="px-2 py-0.5 rounded bg-[#1e1e1e] border border-[#454545] font-mono text-[11px] text-sky-300 shrink-0">
                    {sc.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* STATUS BANNER */}
      {banner && (
        <div
          className={`px-4 py-1.5 text-xs flex flex-wrap items-center justify-between gap-2 border-b shrink-0 ${
            banner.type === 'ok'
              ? 'bg-emerald-950/75 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/75 border-rose-500/40 text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <div className="flex items-center gap-3">
            {banner.url && (
              <a
                href={banner.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sky-300 hover:underline font-medium"
              >
                Open Commit <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-slate-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 2. MAIN WORKBENCH ROW (Strictly min-h-0 flex-1 so every inner pane scrolls natively) */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Far-Left Activity Bar */}
        <nav
          aria-label="VS Code Activity Bar"
          className="w-12 bg-[#333333] border-r border-[#1b1b1c] flex flex-col justify-between items-center py-1 shrink-0"
        >
          <div className="flex flex-col items-center">
            <button
              type="button"
              onClick={() => {
                if (activityTab === 'explorer' && showSidebar) setShowSidebar(false);
                else {
                  setActivityTab('explorer');
                  setShowSidebar(true);
                }
              }}
              className={`relative w-12 h-12 flex items-center justify-center ${
                showSidebar && activityTab === 'explorer'
                  ? 'text-white border-l-2 border-white bg-[#252526]/40'
                  : 'text-[#858585] hover:text-white'
              }`}
              title="Explorer (Ctrl+Shift+E)"
            >
              <Files className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (activityTab === 'scm' && showSidebar) setShowSidebar(false);
                else {
                  setActivityTab('scm');
                  setShowSidebar(true);
                }
              }}
              className={`relative w-12 h-12 flex items-center justify-center ${
                showSidebar && activityTab === 'scm'
                  ? 'text-white border-l-2 border-white bg-[#252526]/40'
                  : 'text-[#858585] hover:text-white'
              }`}
              title="Source Control (Ctrl+Shift+G)"
            >
              <GitBranch className="w-5 h-5" />
              {readyToCommitCount > 0 && (
                <span className="absolute bottom-2 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#007acc] text-white text-[9px] font-bold flex items-center justify-center">
                  {readyToCommitCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (activityTab === 'problems' && showSidebar) setShowSidebar(false);
                else {
                  setActivityTab('problems');
                  setShowSidebar(true);
                }
              }}
              className={`relative w-12 h-12 flex items-center justify-center ${
                showSidebar && activityTab === 'problems'
                  ? 'text-white border-l-2 border-white bg-[#252526]/40'
                  : 'text-[#858585] hover:text-white'
              }`}
              title="Problems & Suggestions"
            >
              <AlertTriangle className="w-5 h-5" />
              {totalProblemsCount > 0 && (
                <span className="absolute bottom-2 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[9px] font-bold flex items-center justify-center">
                  {totalProblemsCount}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowShortcutsModal(true)}
            className="w-12 h-11 flex items-center justify-center text-[#858585] hover:text-white"
            title="Keyboard Shortcuts (F1)"
          >
            <Keyboard className="w-5 h-5" />
          </button>
        </nav>

        {/* Primary Side Bar */}
        {showSidebar && (
          <aside className="w-60 lg:w-68 bg-[#252526] border-r border-[#1b1b1c] flex flex-col min-h-0 shrink-0 overflow-hidden">
            {activityTab === 'explorer' && (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb] border-b border-[#1b1b1c] flex items-center justify-between shrink-0">
                  <span>Explorer</span>
                  <span className="text-[10px] text-[#858585]">
                    {filesSummary.length} files
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setExplorerExpanded((v) => !v)}
                  className="px-2 py-1.5 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-[#cccccc] hover:bg-[#2a2d2e] border-b border-[#1b1b1c] shrink-0"
                >
                  {explorerExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <span className="truncate">{repoLabel}</span>
                </button>
                {explorerExpanded && (
                  <div className="flex-1 min-h-0 overflow-y-auto py-1">
                    {filesSummary.map((fileGroup) => {
                      const selected = fileGroup.filePath === activeFilePath;
                      return (
                        <button
                          key={fileGroup.filePath}
                          type="button"
                          onClick={() => selectFileTab(fileGroup.filePath)}
                          className={`w-full text-left px-3 py-1.5 flex items-start gap-2 text-xs ${
                            selected
                              ? 'bg-[#094771] text-white'
                              : 'hover:bg-[#2a2d2e] text-[#cccccc]'
                          }`}
                        >
                          <FileCode2 className="w-3.5 h-3.5 text-[#519aba] shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono truncate text-[12px]">
                                {fileGroup.filePath}
                              </span>
                              <span className="text-[10px] font-bold shrink-0">
                                {fileGroup.isModifiedByUser ? (
                                  <span className="text-sky-300">M●</span>
                                ) : fileGroup.items.length + fileGroup.manualFindingsCount > 0 ? (
                                  <span className="text-amber-300">
                                    {fileGroup.items.length + fileGroup.manualFindingsCount}
                                  </span>
                                ) : null}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-[10px] opacity-80">
                              {fileGroup.approved > 0 && (
                                <span className="text-emerald-300">+{fileGroup.approved} ok</span>
                              )}
                              {fileGroup.pending + fileGroup.manualFindingsCount > 0 && (
                                <span className="text-amber-300">
                                  {fileGroup.pending + fileGroup.manualFindingsCount} fix
                                </span>
                              )}
                              {fileGroup.committed > 0 && (
                                <span className="text-sky-300">{fileGroup.committed} committed</span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activityTab === 'scm' && (
              <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
                <div className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb] border-b border-[#1b1b1c] shrink-0">
                  Source Control
                </div>
                <div className="p-3 space-y-2.5 border-b border-[#1b1b1c]">
                  <textarea
                    rows={3}
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                    disabled={!isOwner}
                    placeholder="Commit message..."
                    className="w-full rounded bg-[#3c3c3c] border border-[#3c3c3c] focus:border-[#007acc] focus:outline-none px-2.5 py-1.5 text-xs text-white placeholder-[#999999] disabled:opacity-60"
                  />
                  <div>
                    <label className="block text-[10px] uppercase text-[#999999] mb-1">
                      Target Branch
                    </label>
                    <input
                      type="text"
                      value={commitBranch}
                      onChange={(e) => setCommitBranch(e.target.value)}
                      disabled={!isOwner}
                      className="w-full rounded bg-[#3c3c3c] border border-[#3c3c3c] focus:border-[#007acc] focus:outline-none px-2.5 py-1 text-xs font-mono text-white disabled:opacity-60"
                    />
                  </div>
                  {isOwner && repoProvider !== 'local' && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowTokenInput((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200"
                      >
                        <KeyRound className="w-3 h-3" />
                        {showTokenInput ? 'Hide write token' : 'Optional write PAT'}
                      </button>
                      {showTokenInput && (
                        <div className="mt-1.5 space-y-1.5">
                          {savedGitCreds.length > 0 && (
                            <select
                              value={selectedCredentialId}
                              onChange={(e) => {
                                setSelectedCredentialId(e.target.value);
                                if (e.target.value) setOverrideToken('');
                              }}
                              className="w-full rounded bg-[#3c3c3c] border border-[#555555] px-2 py-1 text-[11px] text-white"
                            >
                              <option value="">Use repo default or paste new PAT below</option>
                              {savedGitCreds.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.label}
                                  {c.gitUsername ? ` (@${c.gitUsername})` : ''}
                                  {c.maskedToken ? ` • ${c.maskedToken}` : ''}
                                </option>
                              ))}
                            </select>
                          )}
                          <input
                            type="password"
                            value={overrideToken}
                            onChange={(e) => {
                              setOverrideToken(e.target.value);
                              if (e.target.value.trim()) setSelectedCredentialId('');
                            }}
                            placeholder={`${repoProvider.toUpperCase()} write PAT`}
                            className="w-full rounded bg-[#3c3c3c] border border-amber-500/40 px-2.5 py-1 text-xs text-white"
                          />
                          {overrideToken.trim() && (
                            <label className="flex items-center gap-1.5 text-[10px] text-[#cccccc] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={saveWriteKey}
                                onChange={(e) => setSaveWriteKey(e.target.checked)}
                              />
                              Save key to my Git Accounts
                            </label>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={committing || !isOwner || readyToCommitCount === 0}
                    onClick={handleCreateCommit}
                    className="w-full py-1.5 px-3 rounded bg-[#0e639c] hover:bg-[#1177bb] disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    {!isOwner ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <GitCommitHorizontal className="w-3.5 h-3.5" />
                    )}
                    {committing ? 'Committing...' : `Commit (${readyToCommitCount})`}
                  </button>

                  <button
                    type="button"
                    disabled={downloading || !hasAnyFinalizableWork}
                    onClick={handleDownloadBundle}
                    className="w-full py-1.5 px-2 rounded bg-[#3c3c3c] hover:bg-[#4a4a4c] disabled:opacity-40 text-white text-[11px] font-medium flex items-center justify-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    Download Updated Code (.zip)
                  </button>
                </div>

                <div className="p-3 space-y-2 text-xs">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#999999]">
                    Ready Changes ({counts.approved + editedFilesCount})
                  </div>
                  {Object.keys(customFileContents).map((fp) => (
                    <button
                      key={`cm-${fp}`}
                      type="button"
                      onClick={() => {
                        selectFileTab(fp);
                        setEditorMode('live_editor');
                      }}
                      className="w-full text-left px-2 py-1 rounded hover:bg-[#2a2d2e] flex items-center justify-between gap-2 text-sky-300 font-mono text-[11px]"
                    >
                      <span className="truncate">{fp}</span>
                      <span>Edited</span>
                    </button>
                  ))}
                  {suggestions
                    .filter((s) => s.status === 'approved')
                    .map((s) => (
                      <button
                        key={`st-${s.id}`}
                        type="button"
                        onClick={() => selectFileTab(s.filePath)}
                        className="w-full text-left px-2 py-1 rounded hover:bg-[#2a2d2e] flex items-center justify-between gap-2 text-emerald-300 text-[11px]"
                      >
                        <span className="truncate font-mono">{s.filePath}</span>
                        <span>A</span>
                      </button>
                    ))}
                </div>
              </div>
            )}

            {activityTab === 'problems' && (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb] border-b border-[#1b1b1c] shrink-0">
                  Problems ({totalProblemsCount})
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#1b1b1c]">
                  {suggestions.map((s) => (
                    <button
                      key={`pr-${s.id}`}
                      type="button"
                      onClick={() => selectFileTab(s.filePath)}
                      className="w-full text-left px-3 py-2 hover:bg-[#2a2d2e] space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <SeverityBadge severity={s.severity} />
                        <StatusPill status={s.status} />
                      </div>
                      <div className="text-white font-medium leading-snug">{s.title}</div>
                      <div className="font-mono text-[10px] text-[#858585] truncate">
                        {s.filePath}
                        {s.lineNumber ? `:${s.lineNumber}` : ''}
                      </div>
                    </button>
                  ))}
                  {unmatchedFindings.map((f) => (
                    <button
                      key={`pf-${f.id}`}
                      type="button"
                      onClick={() => openFileAtLineForEdit(f.filePath, f.lineNumber)}
                      className="w-full text-left px-3 py-2 hover:bg-[#2a2d2e] space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <SeverityBadge severity={f.severity} />
                        <StatusPill status="pending" />
                      </div>
                      <div className="text-white font-medium leading-snug">{f.title}</div>
                      <div className="font-mono text-[10px] text-[#858585] truncate">
                        {f.filePath}
                        {f.lineNumber ? `:${f.lineNumber}` : ''}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* 3. EDITOR GROUP COLUMN (strictly min-h-0 flex-1 flex-col) */}
        <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#1e1e1e] overflow-hidden relative">
          {/* Open Tabs Bar */}
          <div className="bg-[#252526] border-b border-[#1b1b1c] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center min-w-0 overflow-x-auto">
              {(openTabs.length > 0 ? openTabs : activeFilePath ? [activeFilePath] : []).map(
                (tabPath) => {
                  const isActive = tabPath === activeFilePath;
                  const isDirty = Object.prototype.hasOwnProperty.call(
                    customFileContents,
                    tabPath
                  );
                  const baseName = tabPath.split('/').pop() || tabPath;
                  return (
                    <div
                      key={tabPath}
                      className={`flex items-center gap-1.5 px-3 py-2 text-xs border-r border-[#1b1b1c] cursor-pointer shrink-0 ${
                        isActive
                          ? 'bg-[#1e1e1e] text-white border-t-2 border-t-[#007acc]'
                          : 'bg-[#2d2d2d] text-[#969696] hover:text-white'
                      }`}
                      onClick={() => selectFileTab(tabPath)}
                    >
                      <FileCode2 className="w-3.5 h-3.5 text-[#519aba] shrink-0" />
                      <span className="font-mono">{baseName}</span>
                      {isDirty && (
                        <span
                          className="w-2 h-2 rounded-full bg-white inline-block ml-0.5"
                          title="Modified in editor (Ctrl+S)"
                        />
                      )}
                      {openTabs.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const remaining = openTabs.filter((p) => p !== tabPath);
                            setOpenTabs(remaining);
                            if (tabPath === activeFilePath && remaining[0]) {
                              setSelectedFile(remaining[0]);
                            }
                          }}
                          className="ml-1 opacity-60 hover:opacity-100 rounded p-0.5 hover:bg-[#3c3c3c]"
                          title="Close tab"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                }
              )}
            </div>

            {/* Editor View Switcher & Context Control */}
            <div className="flex items-center gap-1.5 px-2.5 py-1 shrink-0">
              <div className="flex items-center rounded bg-[#1e1e1e] border border-[#3c3c3c] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setEditorMode('split_suggestions')}
                  className={`px-2 py-0.5 rounded font-medium ${
                    editorMode === 'split_suggestions'
                      ? 'bg-[#0e639c] text-white'
                      : 'text-[#cccccc] hover:text-white'
                  }`}
                >
                  Split Diff
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('live_editor')}
                  className={`px-2 py-0.5 rounded font-medium ${
                    editorMode === 'live_editor'
                      ? 'bg-[#0e639c] text-white'
                      : 'text-[#cccccc] hover:text-white'
                  }`}
                >
                  Edit Full Code
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('inline_diff')}
                  className={`px-2 py-0.5 rounded font-medium ${
                    editorMode === 'inline_diff'
                      ? 'bg-[#0e639c] text-white'
                      : 'text-[#cccccc] hover:text-white'
                  }`}
                >
                  Inline Diff
                </button>
              </div>

              {editorMode !== 'live_editor' && (
                <select
                  value={contextRadius}
                  onChange={(e) => setContextRadius(Number(e.target.value))}
                  aria-label="Upper and lower context lines"
                  className="rounded bg-[#1e1e1e] border border-[#3c3c3c] px-2 py-0.5 text-[11px] text-[#cccccc]"
                >
                  <option value={8}>±8 lines</option>
                  <option value={12}>±12 lines</option>
                  <option value={25}>±25 lines</option>
                  <option value={100}>±100 lines</option>
                </select>
              )}

              {desktopVsCodeUri && (
                <a
                  href={desktopVsCodeUri}
                  className="hidden xl:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#3c3c3c] hover:bg-[#4a4a4c] text-sky-300 text-[11px] font-medium"
                >
                  <ExternalLink className="w-3 h-3" />
                  Desktop
                </a>
              )}
            </div>
          </div>

          {/* Breadcrumb Bar */}
          <div className="bg-[#1e1e1e] border-b border-[#252526] px-4 py-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#969696] shrink-0">
            <div className="flex items-center gap-1 font-mono truncate">
              <span className="text-[#cccccc]">{repoLabel}</span>
              {breadcrumbs.map((seg, idx) => (
                <span key={`${seg}-${idx}`} className="flex items-center gap-1">
                  <ChevronRight className="w-3 h-3 text-[#6e6e6e]" />
                  <span
                    className={
                      idx === breadcrumbs.length - 1 ? 'text-white font-semibold' : ''
                    }
                  >
                    {seg}
                  </span>
                </span>
              ))}
              <span className="ml-2 text-[#6e6e6e]">
                ({activeFileSuggestions.length + activeFileManualFindings.length} suggestion
                {activeFileSuggestions.length + activeFileManualFindings.length === 1 ? '' : 's'})
              </span>
            </div>

            <div className="flex items-center gap-2">
              {Object.prototype.hasOwnProperty.call(customFileContents, activeFilePath) && (
                <button
                  type="button"
                  onClick={handleResetCustomFile}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#3c3c3c] hover:bg-[#4a4a4c] text-amber-300 text-[10px]"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  Revert Custom Edits
                </button>
              )}
              {activeFileApprovableCount > 0 && (
                <button
                  type="button"
                  aria-disabled={bulkBusy}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!bulkBusy) void handleBulkStatus('approved', true);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[10px] font-semibold ${
                    bulkBusy ? 'opacity-40 cursor-wait' : ''
                  }`}
                >
                  <Check className="w-3 h-3" />
                  Approve File ({activeFileApprovableCount})
                </button>
              )}
              {activeFileRejectableCount > 0 && (
                <button
                  type="button"
                  aria-disabled={bulkBusy}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!bulkBusy) void handleBulkStatus('rejected', true);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600/80 hover:bg-rose-500 text-white text-[10px] font-semibold ${
                    bulkBusy ? 'opacity-40 cursor-wait' : ''
                  }`}
                >
                  <XCircle className="w-3 h-3" />
                  Reject File ({activeFileRejectableCount})
                </button>
              )}
            </div>
          </div>

          {/* IN-EDITOR FIND WIDGET (Ctrl+F) */}
          {showFindBar && (
            <div className="absolute right-6 top-20 z-30 bg-[#252526] border border-[#454545] rounded shadow-xl px-2.5 py-1.5 flex items-center gap-2 text-xs">
              <input
                ref={findInputRef}
                type="text"
                value={findQuery}
                onChange={(e) => {
                  setFindQuery(e.target.value);
                  setFindMatchIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToFindMatch(e.shiftKey ? findMatchIdx - 1 : findMatchIdx + 1);
                  } else if (e.key === 'Escape') {
                    setShowFindBar(false);
                  }
                }}
                placeholder="Find in file..."
                className="w-44 bg-[#3c3c3c] border border-[#007acc] rounded px-2 py-0.5 text-xs text-white focus:outline-none"
              />
              <span className="text-[11px] text-[#969696] min-w-[54px] text-center">
                {findMatches.length === 0
                  ? 'No results'
                  : `${Math.min(findMatchIdx + 1, findMatches.length)} of ${findMatches.length}`}
              </span>
              <button
                type="button"
                onClick={() => jumpToFindMatch(findMatchIdx - 1)}
                disabled={findMatches.length === 0}
                className="p-0.5 rounded hover:bg-[#3c3c3c] disabled:opacity-40"
                title="Previous Match"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => jumpToFindMatch(findMatchIdx + 1)}
                disabled={findMatches.length === 0}
                className="p-0.5 rounded hover:bg-[#3c3c3c] disabled:opacity-40"
                title="Next Match"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowFindBar(false)}
                className="p-0.5 rounded hover:bg-[#3c3c3c] text-[#858585] hover:text-white"
                title="Close (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* MAIN EDITOR VIEWPORT (Strictly bounded min-h-0 flex-1 so scrollbars ALWAYS work cleanly) */}
          {editorMode === 'live_editor' ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#1e1e1e]">
              <div className="px-3.5 py-1.5 bg-[#252526] border-b border-[#333337] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                  <span className="font-semibold text-white">
                    Live Editable vscode.dev Editor — Edit any code line (Tab / Ctrl+/ / Ctrl+S supported)
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-[#969696]">
                  <span>
                    {loadingFilePreview
                      ? 'Loading full file...'
                      : filePreview?.fromDiffFallback
                        ? 'Reconstructed from diff hunks'
                        : `${fileOrigLines.length} lines • Synced Scroll`}
                  </span>
                  <button
                    type="button"
                    disabled={loadingFilePreview && !Object.prototype.hasOwnProperty.call(customFileContents, activeFilePath)}
                    onClick={handleSaveCurrentFile}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0e639c] hover:bg-[#1177bb] disabled:opacity-40 text-white text-[11px] font-semibold"
                  >
                    <Save className="w-3 h-3" />
                    Save (Ctrl+S)
                  </button>
                  <button
                    type="button"
                    disabled={committing || !isOwner || (readyToCommitCount === 0 && !Object.prototype.hasOwnProperty.call(customFileContents, activeFilePath))}
                    onClick={() => {
                      handleSaveCurrentFile();
                      openFinalApproval('commit');
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[11px] font-semibold"
                  >
                    <GitCommitHorizontal className="w-3 h-3" />
                    Save &amp; Solve Commit
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#2d2d30] overflow-hidden">
                {/* Left Side: Original Reference File (Synced Scroll) */}
                <div className="min-h-0 flex flex-col bg-[#181818] overflow-hidden">
                  <div className="px-3 py-1 bg-rose-950/35 text-rose-300 text-[10px] font-semibold uppercase border-b border-rose-900/30 shrink-0">
                    Original File (Read-Only Reference)
                  </div>
                  <div
                    ref={origPaneRef}
                    onScroll={handleOrigPaneScroll}
                    className="flex-1 min-h-0 overflow-auto py-3 font-mono text-[13px]"
                  >
                    {fileOrigLines.map((line, i) => {
                      const changed = editableLines[i] !== line;
                      return (
                        <div
                          key={i}
                          style={{ lineHeight: '21px' }}
                          className={`flex items-start px-2 min-w-max ${
                            changed ? 'bg-rose-950/35 text-rose-100' : 'text-[#cccccc]'
                          }`}
                        >
                          <span className="w-10 shrink-0 select-none text-right pr-3 text-[11px] text-[#6e7681]">
                            {i + 1}
                          </span>
                          <span className="whitespace-pre">{line}</span>
                        </div>
                      );
                    })}
                    <div className="h-8" />
                  </div>
                </div>

                {/* Right Side: Real Editable VS Code Editor + Synced Line Gutter */}
                <div className="min-h-0 flex flex-col bg-[#1e1e1e] overflow-hidden">
                  <div className="px-3 py-1 bg-emerald-950/35 text-emerald-300 text-[10px] font-semibold uppercase border-b border-emerald-900/30 flex items-center justify-between shrink-0">
                    <span>Updated Code (Live Editable)</span>
                    <span className="text-[10px] text-sky-300">
                      Tab indent • Ctrl+/ comment • Ctrl+S save
                    </span>
                  </div>
                  <div className="flex-1 min-h-0 flex overflow-hidden">
                    <div
                      ref={liveGutterRef}
                      className="w-12 bg-[#1e1e1e] border-r border-[#2d2d30] py-3 pr-2.5 text-right select-none overflow-hidden font-mono text-[13px] text-[#858585] shrink-0"
                    >
                      {editableLines.map((_, i) => (
                        <div
                          key={i}
                          style={{ lineHeight: '21px' }}
                          className={
                            i + 1 === cursorPos.line ? 'text-white font-semibold' : ''
                          }
                        >
                          {i + 1}
                        </div>
                      ))}
                      <div className="h-8" />
                    </div>
                    <textarea
                      ref={liveTextareaRef}
                      value={currentEditableText}
                      disabled={loadingFilePreview && !Object.prototype.hasOwnProperty.call(customFileContents, activeFilePath)}
                      placeholder={loadingFilePreview ? 'Loading file content...' : ''}
                      onChange={(e) => handleLiveEditorChange(e.target.value)}
                      onScroll={handleEditTextareaScroll}
                      onClick={updateCursorFromTextarea}
                      onKeyUp={updateCursorFromTextarea}
                      onKeyDown={handleTextareaKeyDown}
                      spellCheck={false}
                      wrap="off"
                      style={{ lineHeight: '21px' }}
                      className="flex-1 min-w-0 h-full bg-[#1e1e1e] text-[#d4d4d4] font-mono text-[13px] py-3 px-4 resize-none border-0 focus:outline-none overflow-auto whitespace-pre"
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={suggestionsScrollRef}
              style={{ overflowAnchor: 'none' }}
              className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-4"
            >
              {activeFileSuggestions.length === 0 && activeFileManualFindings.length === 0 ? (
                <div className="rounded-lg border border-[#333337] bg-[#252526]/60 p-8 text-center space-y-2.5">
                  <Code2 className="w-8 h-8 text-sky-400 mx-auto" />
                  <div className="text-xs font-semibold text-white">
                    No issues flagged on {activeFilePath || 'this workspace'}
                  </div>
                  <p className="text-[11px] text-[#969696]">
                    Click <strong>Edit Full Code</strong> above to inspect and edit every line directly inside vscode.dev.
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditorMode('live_editor')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0e639c] hover:bg-[#1177bb] text-white text-xs font-semibold"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Open Live File Editor
                  </button>
                </div>
              ) : (
                <>
                {activeFileSuggestions.map((s) => {
                  const isEditing = editingId === s.id;
                  const isBusy = busyId === s.id;
                  const origLines = s.originalCode.split('\n');
                  const suggLines = s.suggestedCode.split('\n');
                  const anchorLine =
                    filePreview?.suggestionLineMap?.[s.id] ?? s.lineNumber ?? null;
                  const upperStartIdx =
                    anchorLine !== null && fileOrigLines.length > 0
                      ? Math.max(0, anchorLine - 1 - contextRadius)
                      : 0;
                  const upperLines =
                    anchorLine !== null && fileOrigLines.length > 0
                      ? fileOrigLines.slice(upperStartIdx, Math.max(0, anchorLine - 1))
                      : [];
                  const lowerStartLine =
                    anchorLine !== null ? anchorLine + origLines.length - 1 : 0;
                  const lowerLines =
                    anchorLine !== null && fileOrigLines.length > 0
                      ? fileOrigLines.slice(
                          lowerStartLine,
                          Math.min(fileOrigLines.length, lowerStartLine + contextRadius)
                        )
                      : [];
                  const lowerUpdatedStartNum =
                    anchorLine !== null ? anchorLine + suggLines.length : 1;

                  return (
                    <div
                      key={s.id}
                      className="rounded-lg border border-[#333337] bg-[#181818] overflow-hidden"
                    >
                      <div className="px-3.5 py-2 bg-[#252526] border-b border-[#333337] flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <SeverityBadge severity={s.severity} />
                          <StatusPill status={s.status} />
                          <span className="text-[11px] font-mono text-[#969696]">
                            {s.lineNumber ? `Line ${s.lineNumber}` : 'Snippet'} · {s.ruleId}
                          </span>
                          <span className="text-xs font-semibold text-white">{s.title}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 relative z-10">
                          {s.status !== 'committed' && (
                            <>
                              <button
                                type="button"
                                aria-disabled={isBusy}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                  if (!isBusy) {
                                    void handleUpdateStatus(
                                      s,
                                      'approved',
                                      isEditing ? draftCode : undefined
                                    );
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold ${
                                  isBusy ? 'opacity-55 cursor-wait' : ''
                                } ${
                                  s.status === 'approved'
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/40'
                                }`}
                              >
                                <Check className="w-3 h-3" />
                                Approve
                              </button>
                              <button
                                type="button"
                                aria-disabled={isBusy}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                  if (!isBusy) void handleUpdateStatus(s, 'rejected');
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold ${
                                  isBusy ? 'opacity-55 cursor-wait' : ''
                                } ${
                                  s.status === 'rejected'
                                    ? 'bg-rose-600 text-white'
                                    : 'bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/40'
                                }`}
                              >
                                <X className="w-3 h-3" />
                                Reject
                              </button>
                              <button
                                type="button"
                                aria-disabled={isBusy}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                  if (isBusy) return;
                                  if (isEditing) {
                                    setEditingId(null);
                                  } else {
                                    setEditingId(s.id);
                                    setDraftCode(s.suggestedCode);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#3c3c3c] hover:bg-[#4a4a4c] text-[#cccccc] text-[11px]"
                              >
                                <Pencil className="w-3 h-3" />
                                {isEditing ? 'Cancel' : 'Edit Snippet'}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditorMode('live_editor')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0e639c]/25 hover:bg-[#0e639c] text-sky-300 hover:text-white border border-[#0e639c]/50 text-[11px]"
                          >
                            <Code2 className="w-3 h-3" />
                            Edit Full File
                          </button>
                        </div>
                      </div>

                      <div className="px-3.5 py-1.5 text-[11px] text-[#bbbbbb] bg-[#1f1f22] border-b border-[#2d2d30]">
                        <span className="text-sky-300 font-semibold">Suggested Fix: </span>
                        {s.explanation}
                      </div>

                      {isEditing ? (
                        <div className="p-3 space-y-2 bg-[#141414]">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-amber-300 font-medium">
                              Edit replacement snippet
                            </span>
                            <button
                              type="button"
                              aria-disabled={isBusy}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                if (!isBusy) void handleUpdateStatus(s, 'approved', draftCode);
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold ${
                                isBusy ? 'opacity-55 cursor-wait' : ''
                              }`}
                            >
                              <Check className="w-3 h-3" />
                              Save &amp; Approve
                            </button>
                          </div>
                          <textarea
                            rows={Math.max(4, Math.min(14, draftCode.split('\n').length + 1))}
                            value={draftCode}
                            onChange={(e) => setDraftCode(e.target.value)}
                            spellCheck={false}
                            className="w-full rounded border border-[#007acc] bg-[#0d1117] text-emerald-200 font-mono text-xs p-2.5 focus:outline-none"
                          />
                        </div>
                      ) : editorMode === 'split_suggestions' ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#2d2d30] font-mono text-xs">
                          <div className="bg-[#18161a] min-w-0">
                            <div className="px-3 py-1 bg-rose-950/40 text-rose-300 text-[10px] font-semibold uppercase border-b border-rose-900/40">
                              − Original (With Upper &amp; Lower Code Lines)
                            </div>
                            <div className="overflow-x-auto py-1">
                              {upperLines.map((line, idx) => (
                                <div
                                  key={`ou-${idx}`}
                                  className="flex items-start px-2 py-0.5 text-[#858585] bg-[#1a1a1d] min-w-max"
                                >
                                  <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-[#555555]">
                                    {upperStartIdx + idx + 1}
                                  </span>
                                  <span className="w-4 shrink-0 select-none"> </span>
                                  <span className="whitespace-pre">{line}</span>
                                </div>
                              ))}
                              {origLines.map((line, idx) => (
                                <div
                                  key={`oc-${idx}`}
                                  className="flex items-start px-2 py-0.5 bg-rose-950/45 min-w-max"
                                >
                                  <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-rose-400">
                                    {(anchorLine ?? 1) + idx}
                                  </span>
                                  <span className="w-4 shrink-0 select-none text-rose-400">-</span>
                                  <span className="text-rose-100 whitespace-pre">{line}</span>
                                </div>
                              ))}
                              {lowerLines.map((line, idx) => (
                                <div
                                  key={`ol-${idx}`}
                                  className="flex items-start px-2 py-0.5 text-[#858585] bg-[#1a1a1d] min-w-max"
                                >
                                  <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-[#555555]">
                                    {lowerStartLine + idx + 1}
                                  </span>
                                  <span className="w-4 shrink-0 select-none"> </span>
                                  <span className="whitespace-pre">{line}</span>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="bg-[#121a16] min-w-0">
                            <div className="px-3 py-1 bg-emerald-950/40 text-emerald-300 text-[10px] font-semibold uppercase border-b border-emerald-900/40">
                              + Suggested Update (With Upper &amp; Lower Code Lines)
                            </div>
                            <div className="overflow-x-auto py-1">
                              {upperLines.map((line, idx) => (
                                <div
                                  key={`su-${idx}`}
                                  className="flex items-start px-2 py-0.5 text-[#858585] bg-[#1a1a1d] min-w-max"
                                >
                                  <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-[#555555]">
                                    {upperStartIdx + idx + 1}
                                  </span>
                                  <span className="w-4 shrink-0 select-none"> </span>
                                  <span className="whitespace-pre">{line}</span>
                                </div>
                              ))}
                              {suggLines.map((line, idx) => (
                                <div
                                  key={`sc-${idx}`}
                                  className="flex items-start px-2 py-0.5 bg-emerald-950/45 min-w-max"
                                >
                                  <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-emerald-400">
                                    {(anchorLine ?? 1) + idx}
                                  </span>
                                  <span className="w-4 shrink-0 select-none text-emerald-400">+</span>
                                  <span className="text-emerald-100 whitespace-pre">{line}</span>
                                </div>
                              ))}
                              {lowerLines.map((line, idx) => (
                                <div
                                  key={`sl-${idx}`}
                                  className="flex items-start px-2 py-0.5 text-[#858585] bg-[#1a1a1d] min-w-max"
                                >
                                  <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-[#555555]">
                                    {lowerUpdatedStartNum + idx}
                                  </span>
                                  <span className="w-4 shrink-0 select-none"> </span>
                                  <span className="whitespace-pre">{line}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="font-mono text-xs overflow-x-auto bg-[#141414] py-1.5">
                          {upperLines.map((line, idx) => (
                            <div
                              key={`iu-${idx}`}
                              className="flex items-start px-3 py-0.5 text-[#858585] min-w-max"
                            >
                              <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-[#555555]">
                                {upperStartIdx + idx + 1}
                              </span>
                              <span className="w-4 shrink-0 select-none"> </span>
                              <span className="whitespace-pre">{line}</span>
                            </div>
                          ))}
                          {origLines.map((line, idx) => (
                            <div
                              key={`o-${idx}`}
                              className="flex items-start px-3 py-0.5 bg-rose-950/40 text-rose-100 min-w-max"
                            >
                              <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-rose-400">
                                {(anchorLine ?? 1) + idx}
                              </span>
                              <span className="w-4 shrink-0 text-rose-400">-</span>
                              <span className="whitespace-pre">{line}</span>
                            </div>
                          ))}
                          {suggLines.map((line, idx) => (
                            <div
                              key={`n-${idx}`}
                              className="flex items-start px-3 py-0.5 bg-emerald-950/40 text-emerald-100 min-w-max"
                            >
                              <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-emerald-400">
                                {(anchorLine ?? 1) + idx}
                              </span>
                              <span className="w-4 shrink-0 text-emerald-400">+</span>
                              <span className="whitespace-pre">{line}</span>
                            </div>
                          ))}
                          {lowerLines.map((line, idx) => (
                            <div
                              key={`il-${idx}`}
                              className="flex items-start px-3 py-0.5 text-[#858585] min-w-max"
                            >
                              <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-[#555555]">
                                {lowerStartLine + idx + 1}
                              </span>
                              <span className="w-4 shrink-0 select-none"> </span>
                              <span className="whitespace-pre">{line}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {activeFileManualFindings.map((f) => {
                  const anchorLine = f.lineNumber ?? null;
                  const origLine =
                    anchorLine !== null && fileOrigLines[anchorLine - 1] !== undefined
                      ? fileOrigLines[anchorLine - 1]
                      : f.codeSnippet || '';
                  const origLines = origLine ? origLine.split('\n') : [];
                  const upperStartIdx =
                    anchorLine !== null && fileOrigLines.length > 0
                      ? Math.max(0, anchorLine - 1 - contextRadius)
                      : 0;
                  const upperLines =
                    anchorLine !== null && fileOrigLines.length > 0
                      ? fileOrigLines.slice(upperStartIdx, Math.max(0, anchorLine - 1))
                      : [];
                  const lowerStartLine =
                    anchorLine !== null ? anchorLine + Math.max(1, origLines.length) - 1 : 0;
                  const lowerLines =
                    anchorLine !== null && fileOrigLines.length > 0
                      ? fileOrigLines.slice(
                          lowerStartLine,
                          Math.min(fileOrigLines.length, lowerStartLine + contextRadius)
                        )
                      : [];

                  return (
                    <div
                      key={`mf-${f.id}`}
                      className="rounded-lg border border-[#333337] bg-[#181818] overflow-hidden"
                    >
                      <div className="px-3.5 py-2 bg-[#252526] border-b border-[#333337] flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <SeverityBadge severity={f.severity} />
                          <StatusPill status="pending" />
                          <span className="text-[11px] font-mono text-[#969696]">
                            {f.lineNumber ? `Line ${f.lineNumber}` : 'Snippet'} · {f.ruleId}
                          </span>
                          <span className="text-xs font-semibold text-white">{f.title}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openFileAtLineForEdit(f.filePath, f.lineNumber)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0e639c]/25 hover:bg-[#0e639c] text-sky-300 hover:text-white border border-[#0e639c]/50 text-[11px]"
                        >
                          <Code2 className="w-3 h-3" />
                          Edit Full File
                        </button>
                      </div>
                      <div className="px-3.5 py-1.5 text-[11px] text-[#bbbbbb] bg-[#1f1f22] border-b border-[#2d2d30]">
                        <span className="text-sky-300 font-semibold">Suggested Fix: </span>
                        {f.recommendation || f.description}
                      </div>
                      {origLines.length > 0 && (
                        <div className="font-mono text-xs overflow-x-auto bg-[#141414] py-1.5">
                          {upperLines.map((line, idx) => (
                            <div
                              key={`mfu-${idx}`}
                              className="flex items-start px-3 py-0.5 text-[#858585] min-w-max"
                            >
                              <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-[#555555]">
                                {upperStartIdx + idx + 1}
                              </span>
                              <span className="w-4 shrink-0 select-none"> </span>
                              <span className="whitespace-pre">{line}</span>
                            </div>
                          ))}
                          {origLines.map((line, idx) => (
                            <div
                              key={`mfo-${idx}`}
                              className="flex items-start px-3 py-0.5 bg-rose-950/40 text-rose-100 min-w-max"
                            >
                              <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-rose-400">
                                {(anchorLine ?? 1) + idx}
                              </span>
                              <span className="w-4 shrink-0 text-rose-400">-</span>
                              <span className="whitespace-pre">{line}</span>
                            </div>
                          ))}
                          {lowerLines.map((line, idx) => (
                            <div
                              key={`mfl-${idx}`}
                              className="flex items-start px-3 py-0.5 text-[#858585] min-w-max"
                            >
                              <span className="w-9 shrink-0 select-none text-right pr-2 text-[10px] text-[#555555]">
                                {lowerStartLine + idx + 1}
                              </span>
                              <span className="w-4 shrink-0 select-none"> </span>
                              <span className="whitespace-pre">{line}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                </>
              )}
            </div>
          )}

          {/* 4. COLLAPSIBLE BOTTOM PANEL */}
          {showBottomPanel && (
            <div className="h-44 bg-[#1e1e1e] border-t border-[#333337] flex flex-col shrink-0">
              <div className="px-4 py-1.5 bg-[#252526] border-b border-[#1b1b1c] flex items-center justify-between text-[11px] shrink-0">
                <div className="flex items-center gap-4 uppercase font-semibold">
                  <button
                    type="button"
                    onClick={() => setBottomTab('problems')}
                    className={`pb-0.5 border-b ${
                      bottomTab === 'problems'
                        ? 'text-white border-[#007acc]'
                        : 'text-[#858585] border-transparent hover:text-white'
                    }`}
                  >
                    Problems ({totalProblemsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBottomTab('output')}
                    className={`pb-0.5 border-b flex items-center gap-1 ${
                      bottomTab === 'output'
                        ? 'text-white border-[#007acc]'
                        : 'text-[#858585] border-transparent hover:text-white'
                    }`}
                  >
                    <Terminal className="w-3 h-3" />
                    Output
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBottomPanel(false)}
                  className="text-[#858585] hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 text-xs font-mono">
                {bottomTab === 'problems' ? (
                  <>
                    {suggestions.map((s) => (
                      <button
                        key={`bt-${s.id}`}
                        type="button"
                        onClick={() => selectFileTab(s.filePath)}
                        className="w-full text-left px-2 py-1 hover:bg-[#2a2d2e] rounded flex items-center justify-between gap-3"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="text-white truncate">{s.title}</span>
                        </span>
                        <span className="text-[#858585] shrink-0">
                          {s.filePath}
                          {s.lineNumber ? `:${s.lineNumber}` : ''}
                        </span>
                      </button>
                    ))}
                    {unmatchedFindings.map((f) => (
                      <button
                        key={`btf-${f.id}`}
                        type="button"
                        onClick={() => openFileAtLineForEdit(f.filePath, f.lineNumber)}
                        className="w-full text-left px-2 py-1 hover:bg-[#2a2d2e] rounded flex items-center justify-between gap-3"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="text-white truncate">{f.title}</span>
                        </span>
                        <span className="text-[#858585] shrink-0">
                          {f.filePath}
                          {f.lineNumber ? `:${f.lineNumber}` : ''}
                        </span>
                      </button>
                    ))}
                  </>
                ) : outputLogs.length === 0 ? (
                  <div className="text-[#858585]">VS Code session ready.</div>
                ) : (
                  outputLogs.map((l, idx) => (
                    <div key={idx} className="text-[#cccccc] py-0.5">
                      {l}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* ACTION BAR ABOVE STATUS BAR */}
          <div className="relative z-20 bg-[#252526] border-t border-[#1b1b1c] px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-disabled={bulkBusy || approvableCount === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!bulkBusy && approvableCount > 0) void handleBulkStatus('approved');
                }}
                title={`Approve all ${approvableCount} code suggestion(s)`}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold ${
                  bulkBusy || approvableCount === 0 ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Approve All ({approvableCount})
              </button>
              <button
                type="button"
                aria-disabled={bulkBusy || rejectableCount === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!bulkBusy && rejectableCount > 0) void handleBulkStatus('rejected');
                }}
                title={`Reject all ${rejectableCount} code suggestion(s)`}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600/80 hover:bg-rose-500 text-white text-[11px] font-semibold ${
                  bulkBusy || rejectableCount === 0 ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <XCircle className="w-3.5 h-3.5" />
                Reject All ({rejectableCount})
              </button>
              {editedFilesCount > 0 && (
                <span className="text-[11px] text-sky-300 font-medium">
                  {editedFilesCount} file(s) modified
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={downloading || !hasAnyFinalizableWork}
                onClick={handleDownloadBundle}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                Download Code (.zip)
              </button>
              <button
                type="button"
                disabled={committing || !isOwner || readyToCommitCount === 0}
                onClick={handleCreateCommit}
                className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#0e639c] hover:bg-[#1177bb] disabled:opacity-40 text-white text-[11px] font-semibold"
              >
                {!isOwner ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  <GitCommitHorizontal className="w-3.5 h-3.5" />
                )}
                {committing
                  ? 'Committing...'
                  : `Create 1 Commit (${readyToCommitCount})`}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* 5. VSCODE BLUE STATUS BAR */}
      <footer className="h-6 bg-[#007acc] text-white text-[11px] flex items-center justify-between px-0 shrink-0">
        <div className="flex items-center h-full">
          <div className="h-full px-3 bg-[#16825d] flex items-center gap-1.5 font-semibold">
            <span>&gt;&lt; CodeGuard Web</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setActivityTab('scm');
              setShowSidebar(true);
            }}
            className="h-full px-2.5 hover:bg-white/15 flex items-center gap-1 font-mono"
            title="Switch to Source Control"
          >
            <GitBranch className="w-3 h-3" />
            <span>{commitBranch}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowBottomPanel((v) => !v);
              setBottomTab('problems');
            }}
            className="h-full px-2.5 hover:bg-white/15 flex items-center gap-1.5"
            title="Toggle Problems Panel (Ctrl+Shift+M)"
          >
            <AlertTriangle className="w-3 h-3" />
            <span>{totalProblemsCount}</span>
          </button>
        </div>

        <div className="hidden sm:flex items-center h-full pr-3 gap-4">
          <span>
            Ln {cursorPos.line}, Col {cursorPos.col}
          </span>
          <span>Spaces: 2</span>
          <span>UTF-8</span>
          <span>{detectLanguageLabel(activeFilePath)}</span>
        </div>
      </footer>
    </div>
  );
}
