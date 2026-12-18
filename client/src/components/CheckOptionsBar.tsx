import { useState } from 'react';
import { AlertTriangle, BookOpenCheck, Cpu, KeyRound } from 'lucide-react';
import { api } from '../api/client';
import { ToastTone } from './ToastContainer';
import {
  AiProviderType,
  CodingStandard,
  PublicSettings,
  StandardSelectionMode,
} from '../types';
import { FolderDropzone } from './FolderDropzone';

export function hasConfiguredUserAiKey(settings: PublicSettings | null | undefined): boolean {
  if (!settings) return false;
  if (
    (settings.aiCredentials || []).some(
      (credential) => credential.provider !== 'builtin' && Boolean(credential.maskedKey)
    )
  ) {
    return true;
  }
  return settings.aiProvider !== 'builtin' && Boolean(settings.hasAiApiKey);
}

export function guardUserAiKeyForReview(
  settings: PublicSettings | null | undefined,
  popup: {
    showToast: (options: {
      tone?: ToastTone;
      title: string;
      message: string;
      durationMs?: number;
      actionLabel?: string;
      onAction?: () => void;
    }) => string;
  },
  onOpenAiSettings?: () => void
): boolean {
  if (hasConfiguredUserAiKey(settings)) return true;
  popup.showToast({
    tone: 'warning',
    title: 'AI Agent Key Required',
    message:
      'Please add your own AI agent API key (OpenAI, Gemini, Anthropic, or Custom) in Settings → AI Engine before reviewing code.',
    durationMs: 6500,
    ...(onOpenAiSettings
      ? { actionLabel: 'Add AI Key', onAction: onOpenAiSettings }
      : {}),
  });
  return false;
}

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
  const configured = hasConfiguredUserAiKey(settings);
  const engine =
    resolved.aiProvider ||
    (configured && settings?.aiProvider && settings.aiProvider !== 'builtin'
      ? settings.aiProvider
      : 'AI Key Required');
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
  onOpenAiSettings?: () => void;
  compact?: boolean;
}

export function CheckOptionsBar({
  standards,
  settings,
  value,
  onChange,
  onStandardsUpdated,
  onError,
  onOpenAiSettings,
  compact = false,
}: CheckOptionsBarProps) {
  const [uploadingFolder, setUploadingFolder] = useState(false);

  const hasAiKey = hasConfiguredUserAiKey(settings);
  const savedExternalProviders = Array.from(
    new Set([
      ...((settings?.aiCredentials || [])
        .map((c) => c.provider)
        .filter((p): p is Exclude<AiProviderType, 'builtin'> => p !== 'builtin')),
      ...(settings?.aiProvider && settings.aiProvider !== 'builtin' && settings.hasAiApiKey
        ? [settings.aiProvider as Exclude<AiProviderType, 'builtin'>]
        : []),
    ])
  );
  const activeProvider: Exclude<AiProviderType, 'builtin'> =
    settings?.aiProvider && settings.aiProvider !== 'builtin' && settings.hasAiApiKey
      ? settings.aiProvider
      : savedExternalProviders[0] || 'openai';
  const activeModel = settings?.aiModel || 'default';
  const catalog = settings?.modelCatalog;

  const defaultAiLabel = hasAiKey
    ? `AI Default (${activeProvider.toUpperCase()} • ${activeModel === 'default' ? 'Auto' : activeModel})`
    : 'AI Agent Key Required (Setup in Settings)';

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
                : 'w-full min-w-0 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-indigo-500'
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
            value={hasAiKey ? value.aiChoice : ''}
            onChange={(e) =>
              onChange({
                ...value,
                aiChoice: e.target.value,
              })
            }
            disabled={!hasAiKey}
            aria-label="AI check model"
            className={
              compact
                ? `w-full sm:w-auto sm:max-w-[260px] min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border text-xs truncate ${
                    hasAiKey
                      ? 'border-slate-700 text-emerald-200'
                      : 'border-amber-500/40 text-amber-300 opacity-85'
                  }`
                : `w-full min-w-0 px-3 py-2 rounded-lg bg-slate-900 border text-xs focus:outline-none focus:border-indigo-500 ${
                    hasAiKey
                      ? 'border-slate-700 text-slate-100'
                      : 'border-amber-500/40 text-amber-300 opacity-85'
                  }`
            }
          >
            <option value="">{defaultAiLabel}</option>

            {savedExternalProviders.map((prov) => {
              const provModels = catalog?.[prov] || [];
              if (provModels.length === 0) return null;
              return (
                <optgroup key={prov} label={`Your Saved ${prov.toUpperCase()} Key`}>
                  {provModels.map((opt) => (
                    <option key={`${prov}::${opt.id}`} value={`${prov}::${opt.id}`}>
                      {prov.toUpperCase()}: {opt.label}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          {!hasAiKey && onOpenAiSettings && (
            <button
              type="button"
              onClick={onOpenAiSettings}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[11px] font-semibold text-amber-200 shrink-0"
            >
              <KeyRound className="w-3 h-3" />
              Add AI Key
            </button>
          )}
        </div>
      </div>

      {!hasAiKey && !compact && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-950/30 border border-amber-500/35 text-xs text-amber-200">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            Add your own AI agent API key in Settings → AI Engine before running code reviews.
          </span>
          {onOpenAiSettings && (
            <button
              type="button"
              onClick={onOpenAiSettings}
              className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-[11px] font-semibold text-amber-100"
            >
              Open AI Settings
            </button>
          )}
        </div>
      )}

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
