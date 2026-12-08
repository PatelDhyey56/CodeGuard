import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { DiffFile } from '../types';

export function DiffFilesViewer({
  diffFiles,
  emptyMessage = 'No textual file diffs available.',
}: {
  diffFiles: DiffFile[];
  emptyMessage?: string;
}) {
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const initial: Record<string, boolean> = {};
    diffFiles.slice(0, 6).forEach((f) => {
      initial[f.filename] = true;
    });
    setExpandedFiles(initial);
  }, [diffFiles]);

  if (diffFiles.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-slate-400">{emptyMessage}</div>
    );
  }

  return (
    <div className="space-y-3">
      {diffFiles.map((file) => {
        const isOpen = !!expandedFiles[file.filename];
        return (
          <div
            key={file.filename}
            className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950"
          >
            <button
              type="button"
              onClick={() =>
                setExpandedFiles((prev) => ({
                  ...prev,
                  [file.filename]: !prev[file.filename],
                }))
              }
              className="w-full px-4 py-2.5 bg-slate-900/90 flex items-center justify-between text-left hover:bg-slate-800/80 transition-colors"
            >
              <div className="flex items-center gap-2 text-xs font-mono text-slate-200 min-w-0">
                {isOpen ? (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <span className="truncate">{file.filename}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold uppercase text-slate-200 border border-slate-700 shrink-0">
                  {file.status}
                </span>
              </div>
              <div className="text-xs font-mono shrink-0 ml-3">
                <span className="text-emerald-400">+{file.additions}</span>{' '}
                <span className="text-rose-400">-{file.deletions}</span>
              </div>
            </button>

            {isOpen && (
              <div className="overflow-x-auto text-xs font-mono">
                {file.hunks.length === 0 ? (
                  <pre className="p-3 text-slate-400 whitespace-pre-wrap">
                    {file.patch || '(Binary file or empty diff)'}
                  </pre>
                ) : (
                  file.hunks.map((hunk, hIdx) => (
                    <div key={hIdx}>
                      <div className="px-3 py-1 bg-indigo-950/30 text-indigo-300 border-y border-slate-800/80">
                        {hunk.header}
                      </div>
                      {hunk.lines.map((line, lIdx) => (
                        <div
                          key={lIdx}
                          className={`flex px-2 py-0.5 ${
                            line.type === 'add'
                              ? 'bg-emerald-950/35 text-emerald-200'
                              : line.type === 'del'
                              ? 'bg-rose-950/35 text-rose-200'
                              : 'text-slate-300'
                          }`}
                        >
                          <span className="w-10 text-right pr-2 text-slate-400 select-none shrink-0">
                            {line.oldLineNumber ?? ''}
                          </span>
                          <span className="w-10 text-right pr-2 text-slate-400 select-none shrink-0">
                            {line.newLineNumber ?? ''}
                          </span>
                          <span className="w-4 select-none shrink-0">
                            {line.type === 'add'
                              ? '+'
                              : line.type === 'del'
                              ? '-'
                              : ' '}
                          </span>
                          <span className="whitespace-pre">{line.content}</span>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
