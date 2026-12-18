import { useRef, useState } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  FileCode2,
  Folder,
  FolderOpen,
  FolderUp,
  Home,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import {
  CollectedMdBatch,
  readDroppedMarkdownItems,
  readDroppedProjectItems,
  readSelectedMarkdownFiles,
  readSelectedProjectFiles,
} from '../utils/mdUpload';

function formatBytesLabel(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface FolderDropzoneProps {
  mode: 'markdown' | 'project';
  title: string;
  subtitle?: string;
  loading?: boolean;
  compact?: boolean;
  readyLabel?: string | null;
  onCollected: (batch: CollectedMdBatch) => void | Promise<void>;
  onError?: (message: string) => void;
}

export function FolderDropzone({
  mode,
  title,
  subtitle,
  loading = false,
  compact = false,
  readyLabel,
  onCollected,
  onError,
}: FolderDropzoneProps) {
  const [dragActive, setDragActive] = useState(false);
  const [reading, setReading] = useState(false);
  const [pendingConfirmBatch, setPendingConfirmBatch] = useState<CollectedMdBatch | null>(null);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState('');
  const [pickerPathInput, setPickerPathInput] = useState('');
  const [pickerState, setPickerState] = useState<{
    currentPath: string;
    parentPath: string | null;
    homePath: string;
    hasGitignore: boolean;
    hasGit: boolean;
    directories: Array<{ name: string; path: string }>;
  } | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const busy = loading || reading || pickerLoading;

  async function loadFolderDirectory(dirPath?: string) {
    setPickerLoading(true);
    setPickerError('');
    try {
      const res = await api.browseLocalDirectories(dirPath);
      setPickerState(res);
      setPickerPathInput(res.currentPath);
    } catch (err) {
      setPickerError(
        err instanceof Error ? err.message : 'Failed to browse local folders.'
      );
    } finally {
      setPickerLoading(false);
    }
  }

  async function handleChooseFolderClick() {
    if (busy) return;
    if (mode === 'markdown') {
      folderInputRef.current?.click();
      return;
    }
    setFolderPickerOpen(true);
    await loadFolderDirectory(pickerState?.currentPath);
  }

  async function handleSelectPickerFolder(targetPath: string) {
    setPickerLoading(true);
    setPickerError('');
    try {
      const scanned = await api.scanLocalFolderPreview(targetPath);
      setFolderPickerOpen(false);
      await processBatch({
        files: scanned.files,
        skippedCount: scanned.skippedCount,
        gitignoreSkippedCount: scanned.gitignoreSkippedCount,
        ignoredDirsSkippedCount: scanned.ignoredDirsSkippedCount,
        binarySkippedCount: scanned.binarySkippedCount,
        totalBytes: scanned.totalBytes,
        folderLabel: scanned.folderLabel,
      });
    } catch (err) {
      setPickerError(
        err instanceof Error ? err.message : 'Failed to read selected folder.'
      );
    } finally {
      setPickerLoading(false);
    }
  }

  async function processBatch(batch: CollectedMdBatch) {
    if (batch.files.length === 0) {
      onError?.(
        mode === 'markdown'
          ? 'No valid .md, .markdown, or .txt files found in your selection.'
          : 'No readable source/config files found (filtered by .gitignore rules, .git & binaries).'
      );
      return;
    }
    if (mode === 'project') {
      setPendingConfirmBatch(batch);
      return;
    }
    await onCollected(batch);
  }

  async function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    setReading(true);
    try {
      const batch =
        mode === 'markdown'
          ? await readSelectedMarkdownFiles(selected)
          : await readSelectedProjectFiles(selected);
      await processBatch(batch);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Failed to read selected files.');
    } finally {
      setReading(false);
      e.target.value = '';
    }
  }

  async function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    setReading(true);
    try {
      const batch =
        mode === 'markdown'
          ? await readDroppedMarkdownItems(e.dataTransfer)
          : await readDroppedProjectItems(e.dataTransfer);
      await processBatch(batch);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Failed to read dropped files/folder.');
    } finally {
      setReading(false);
    }
  }

  return (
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
      className={`rounded-xl border-2 border-dashed transition-colors ${
        compact ? 'p-3' : 'p-4'
      } ${
        dragActive
          ? 'border-indigo-400 bg-indigo-950/35'
          : 'border-slate-700/80 bg-slate-950/60 hover:border-slate-600'
      }`}
    >
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept={mode === 'markdown' ? '.md,.markdown,.txt' : undefined}
        onChange={handleInputChange}
        className="hidden"
      />
      {mode === 'markdown' && (
        <input
          ref={folderInputRef}
          type="file"
          multiple
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
          onChange={handleInputChange}
          className="hidden"
        />
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shrink-0 mt-0.5">
            {busy ? (
              <RefreshCw className="w-4 h-4 text-indigo-300 animate-spin" />
            ) : (
              <FolderUp className="w-4 h-4 text-indigo-300" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-100">{title}</div>
            {subtitle && (
              <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>
            )}
            {readyLabel && (
              <div className="inline-flex items-center gap-1.5 mt-1.5 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[11px] text-emerald-300 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                {readyLabel}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleChooseFolderClick()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <FolderUp className="w-3.5 h-3.5" />
            {busy ? 'Reading...' : 'Choose Folder'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => filesInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5 text-indigo-400" />
            {busy ? 'Reading...' : 'Choose Files'}
          </button>
        </div>
      </div>

      {folderPickerOpen && (
        <div
          className="fixed inset-0 z-[70] cg-modal-backdrop backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setFolderPickerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-emerald-400 shrink-0" />
                <h4 className="text-sm font-semibold text-slate-100">
                  Choose Project Folder
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setFolderPickerOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={pickerLoading || !pickerState?.homePath}
                  onClick={() => void loadFolderDirectory(pickerState?.homePath)}
                  title="Home folder"
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 disabled:opacity-40"
                >
                  <Home className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={pickerLoading || !pickerState?.parentPath}
                  onClick={() =>
                    pickerState?.parentPath &&
                    void loadFolderDirectory(pickerState.parentPath)
                  }
                  title="Parent folder"
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 disabled:opacity-40"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <input
                  type="text"
                  value={pickerPathInput}
                  onChange={(e) => setPickerPathInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void loadFolderDirectory(pickerPathInput);
                    }
                  }}
                  placeholder="/path/to/project"
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 font-mono text-[11px] text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={pickerLoading || !pickerPathInput.trim()}
                  onClick={() => void loadFolderDirectory(pickerPathInput)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-slate-200 disabled:opacity-40"
                >
                  Open
                </button>
              </div>

              {pickerState && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {pickerState.hasGitignore ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                      .gitignore detected (will skip ignored files &amp; keep all others)
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-400">
                      No .gitignore in this folder
                    </span>
                  )}
                </div>
              )}

              {pickerError && (
                <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-rose-200 text-[11px]">
                  {pickerError}
                </div>
              )}

              <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 divide-y divide-slate-800/70">
                {pickerLoading && !pickerState ? (
                  <div className="p-4 text-center text-slate-400">
                    Loading folders...
                  </div>
                ) : pickerState && pickerState.directories.length === 0 ? (
                  <div className="p-4 text-center text-slate-500">
                    No subfolders inside this directory.
                  </div>
                ) : (
                  pickerState?.directories.map((dir) => (
                    <button
                      key={dir.path}
                      type="button"
                      onClick={() => void loadFolderDirectory(dir.path)}
                      className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-slate-800/70 transition-colors"
                    >
                      <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="font-mono text-[11px] text-slate-200 truncate">
                        {dir.name}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div className="px-4 py-3 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400 truncate">
                Or drag &amp; drop any folder onto the dropbox
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setFolderPickerOpen(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pickerLoading || !pickerState?.currentPath}
                  onClick={() =>
                    pickerState?.currentPath &&
                    void handleSelectPickerFolder(pickerState.currentPath)
                  }
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {pickerLoading ? 'Scanning...' : 'Select This Folder'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {pendingConfirmBatch && (
        <div
          className="fixed inset-0 z-[70] cg-modal-backdrop backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPendingConfirmBatch(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <h4 className="text-sm font-semibold text-slate-100">
                  Confirm Selected Files Upload
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirmBatch(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-emerald-950/35 border border-emerald-500/30 text-emerald-100 leading-relaxed">
                {pendingConfirmBatch.folderLabel ? (
                  <>
                    Folder{' '}
                    <span className="font-mono font-semibold text-emerald-300">
                      {pendingConfirmBatch.folderLabel}
                    </span>{' '}
                    has{' '}
                  </>
                ) : (
                  'Selected '
                )}
                <strong className="text-slate-100">
                  {pendingConfirmBatch.files.length} selected file
                  {pendingConfirmBatch.files.length === 1 ? '' : 's'}
                </strong>{' '}
                ({formatBytesLabel(pendingConfirmBatch.totalBytes)} total) ready to upload.
                All non-<span className="font-mono">.gitignore</span> text/code files are kept.
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Selected Files
                  </div>
                  <div className="text-base font-bold text-slate-100 mt-0.5">
                    {pendingConfirmBatch.files.length}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Skipped (.gitignore / Binary)
                  </div>
                  <div className="text-base font-bold text-amber-300 mt-0.5">
                    {pendingConfirmBatch.skippedCount}
                    {(pendingConfirmBatch.gitignoreSkippedCount || 0) > 0 && (
                      <span className="text-[11px] font-normal text-slate-400 ml-1">
                        ({pendingConfirmBatch.gitignoreSkippedCount} .gitignore)
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 divide-y divide-slate-800/70">
                {pendingConfirmBatch.files.map((f) => (
                  <div
                    key={f.relativePath}
                    className="px-3 py-1.5 flex items-center gap-2 font-mono text-[11px] text-slate-300"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span className="truncate">{f.relativePath}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="px-4 py-3 bg-slate-950 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirmBatch(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const batch = pendingConfirmBatch;
                  setPendingConfirmBatch(null);
                  await onCollected(batch);
                }}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
              >
                Upload {pendingConfirmBatch.files.length} File
                {pendingConfirmBatch.files.length === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
