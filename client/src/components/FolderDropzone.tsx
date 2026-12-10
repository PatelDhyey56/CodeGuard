import { useRef, useState } from 'react';
import { CheckCircle2, FolderUp, RefreshCw, Upload } from 'lucide-react';
import {
  CollectedMdBatch,
  readDroppedMarkdownItems,
  readDroppedProjectItems,
  readSelectedMarkdownFiles,
  readSelectedProjectFiles,
} from '../utils/mdUpload';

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
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const busy = loading || reading;

  async function processBatch(batch: CollectedMdBatch) {
    if (batch.files.length === 0) {
      onError?.(
        mode === 'markdown'
          ? 'No valid .md, .markdown, or .txt files found in your selection.'
          : 'No readable source/config files found (ignored .gitignore rules, node_modules, .git & binaries).'
      );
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
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        onChange={handleInputChange}
        className="hidden"
      />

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
            <div className="text-xs font-semibold text-white">{title}</div>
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
            onClick={() => folderInputRef.current?.click()}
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
            Choose Files
          </button>
        </div>
      </div>
    </div>
  );
}
