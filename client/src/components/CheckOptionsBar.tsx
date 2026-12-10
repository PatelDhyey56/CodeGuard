import { useState } from 'react';
import { BookOpenCheck, Cpu } from 'lucide-react';
import { api } from '../api/client';
import {
  AiProviderType,
  CodingStandard,
  PublicSettings,
  StandardSelectionMode,
} from '../types';
import { FolderDropzone } from './FolderDropzone';

export interface CheckSelectionState {
  standardChoice: string; // 'default' | 'auto' | 'folder' | 'none' | `std:${id}`
  aiChoice: string; // '' (Settings default) | `${provider}::${modelId}`
  uploadedFolderStandard: CodingStandard | null;
  mdFolderPath: string;
}

export function createInitialCheckSelection(
  defaultMdFolderPath = ''
): CheckSelectionState {
  return {
    standardChoice: 'default',
    aiChoice: '',
    uploadedFolderStandard: null,
    mdFolderPath: defaultMdFolderPath,
  };
}

export function formatCheckSelectionSummary(
  selection: CheckSelectionState,
  settings: PublicSettings | null
): string {
  const resolved = resolveCheckPayload(selection);
  const engine = resolved.aiProvider || settings?.aiProvider || 'builtin';
  const rulesLabel =
    resolved.standardMode === 'none'
      ? 'No .md'
      : resolved.standardMode === 'default'
      ? 'Default .md'
      : resolved.standardMode === 'selected'
      ? 'Custom .md'
      : resolved.standardMode;
  return `${engine} • ${rulesLabel}`;
}

export function resolveCheckPayload(selection: CheckSelectionState): {
  standardMode: StandardSelectionMode;
  standardIds?: string[];
  mdFolderPath?: string;
  aiProvider?: AiProviderType;
  aiModel?: string;
} {
  let standardMode: StandardSelectionMode = 'default';
  let standardIds: string[] | undefined;
  let mdFolderPath: string | undefined;

  if (selection.standardChoice.startsWith('std:')) {
    const id = selection.standardChoice.slice(4);
    if (id) {
      standardMode = 'selected';
      standardIds = [id];
    }
  } else if (selection.standardChoice === 'folder') {
    if (selection.uploadedFolderStandard) {
      standardMode = 'selected';
      standardIds = [selection.uploadedFolderStandard.id];
    } else {
      standardMode = 'folder';
      mdFolderPath = selection.mdFolderPath.trim() || undefined;
    }
  } else if (selection.standardChoice === 'auto') {
    standardMode = 'auto';
    mdFolderPath = selection.mdFolderPath.trim() || undefined;
  } else if (selection.standardChoice === 'none') {
    standardMode = 'none';
  } else {
    standardMode = 'default';
    mdFolderPath = selection.mdFolderPath.trim() || undefined;
  }

  let aiProvider: AiProviderType | undefined;
  let aiModel: string | undefined;
  if (selection.aiChoice && selection.aiChoice.includes('::')) {
    const [prov, ...rest] = selection.aiChoice.split('::');
    aiProvider = prov as AiProviderType;
    aiModel = rest.join('::');
  }

  return {
    standardMode,
    standardIds,
    mdFolderPath,
    aiProvider,
    aiModel,
  };
}

interface CheckOptionsBarProps {
  standards: CodingStandard[];
  settings: PublicSettings | null;
  value: CheckSelectionState;
  onChange: (next: CheckSelectionState) => void;
  onStandardsUpdated?: () => void;
  onError?: (message: string) => void;
  compact?: boolean;
}

const DEFAULT_BUILTIN_MODELS = [
  { id: 'default', label: 'Built-in Auto-Safe AI Check (Default)' },
  { id: 'builtin-strict-production', label: 'Built-in Strict Production Shield' },
  { id: 'builtin-fast-diff', label: 'Built-in Fast Diff Scanner' },
];

export function CheckOptionsBar({
  standards,
  settings,
  value,
  onChange,
  onStandardsUpdated,
  onError,
  compact = false,
}: CheckOptionsBarProps) {
  const [uploadingFolder, setUploadingFolder] = useState(false);

  const activeProvider = settings?.aiProvider || 'builtin';
  const activeModel = settings?.aiModel || 'default';
  const catalog = settings?.modelCatalog;
  const externalProviderConfigured =
    activeProvider !== 'builtin' && Boolean(settings?.hasAiApiKey);
  const configuredProviderModels =
    externalProviderConfigured && catalog?.[activeProvider]
      ? catalog[activeProvider]
      : [];
  const builtinModels = catalog?.builtin || DEFAULT_BUILTIN_MODELS;

  const defaultAiLabel =
    activeProvider === 'builtin'
      ? `AI Default (Settings: Built-in • ${activeModel === 'default' ? 'Auto-Safe' : activeModel})`
      : `AI Default (Settings: ${activeProvider.toUpperCase()} • ${activeModel})`;

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      <div
        className={
          compact
            ? 'flex flex-wrap items-center gap-2 min-w-0 w-full'
            : 'grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0'
        }
      >
        {/* .md File / Folder Check Dropdown */}
        <div className={compact ? 'flex items-center gap-1.5 min-w-0 w-full sm:w-auto' : 'min-w-0'}>
          {!compact && (
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300 mb-1">
              <BookOpenCheck className="w-3.5 h-3.5 text-indigo-400" />
              .md Coding Standard Check
            </label>
          )}
          <select
            value={value.standardChoice}
            onChange={(e) =>
              onChange({
                ...value,
                standardChoice: e.target.value,
              })
            }
            aria-label=".md coding standard check"
            className={
              compact
                ? 'w-full sm:w-auto sm:max-w-[235px] min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 truncate'
                : 'w-full min-w-0 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500'
            }
          >
            <optgroup label="Standard Modes">
              <option value="default">
                .md: Default Mode ({standards.filter((s) => s.isDefault).length} active)
              </option>
              <option value="auto">.md: Auto-Match Changed Languages</option>
              <option value="folder">.md: Upload / Drop Folder</option>
              <option value="none">AI Code Check Only (Skip .md)</option>
            </optgroup>

            {standards.length > 0 && (
              <optgroup label="Uploaded .md Folders & Files">
                {standards.map((std) => (
                  <option key={std.id} value={`std:${std.id}`}>
                    {std.fileName.endsWith('/') ? '[Folder] ' : `[${std.language.toUpperCase()}] `}
                    {std.title} ({std.extractedRulesCount} rules)
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        {/* AI Model Dropdown (From Settings Setup) */}
        <div className={compact ? 'flex items-center gap-1.5 min-w-0 w-full sm:w-auto' : 'min-w-0'}>
          {!compact && (
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300 mb-1">
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />
              AI Check Model (From Settings)
            </label>
          )}
          <select
            value={value.aiChoice}
            onChange={(e) =>
              onChange({
                ...value,
                aiChoice: e.target.value,
              })
            }
            aria-label="AI check model"
            className={
              compact
                ? 'w-full sm:w-auto sm:max-w-[245px] min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-emerald-200 truncate'
                : 'w-full min-w-0 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500'
            }
          >
            <option value="">{defaultAiLabel}</option>

            {configuredProviderModels.length > 0 && (
              <optgroup label={`Configured ${activeProvider.toUpperCase()} Models (Settings)`}>
                {configuredProviderModels.map((opt) => (
                  <option
                    key={`${activeProvider}::${opt.id}`}
                    value={`${activeProvider}::${opt.id}`}
                  >
                    {activeProvider.toUpperCase()}: {opt.label}
                  </option>
                ))}
              </optgroup>
            )}

            <optgroup label="Built-in AI Models (Always Available)">
              {builtinModels.map((opt) => (
                <option key={`builtin::${opt.id}`} value={`builtin::${opt.id}`}>
                  {opt.label}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
      </div>

      {value.standardChoice === 'folder' && (
        <FolderDropzone
          mode="markdown"
          compact
          loading={uploadingFolder}
          title="Drop .md Folder or Files for Check"
          subtitle="Bundled as ONE folder option and attached directly to this repo check."
          readyLabel={
            value.uploadedFolderStandard
              ? `Folder ready: ${value.uploadedFolderStandard.title} (${value.uploadedFolderStandard.extractedRulesCount} rules)`
              : value.mdFolderPath.trim()
                ? `Saved folder path: ${value.mdFolderPath}`
                : null
          }
          onCollected={async (batch) => {
            setUploadingFolder(true);
            try {
              const res = await api.uploadMarkdownFiles({
                files: batch.files,
                isDefault: false,
                folderLabel: batch.folderLabel,
                bundleAsFolder: true,
              });
              onChange({
                ...value,
                uploadedFolderStandard: res.standards[0] || null,
              });
              onStandardsUpdated?.();
            } catch (err) {
              onError?.(
                err instanceof Error ? err.message : 'Failed to upload .md folder.'
              );
            } finally {
              setUploadingFolder(false);
            }
          }}
          onError={onError}
        />
      )}
    </div>
  );
}
