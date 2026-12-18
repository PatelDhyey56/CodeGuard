import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FolderOpen,
  GitBranch,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  Unlock,
  User,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import {
  AuthMethod,
  ConnectionTestResult,
  GitCredential,
  GitProvider,
  PublicSettings,
  RepoVisibility,
  Repository,
} from '../types';
import { CollectedMdBatch } from '../utils/mdUpload';
import { FolderDropzone } from './FolderDropzone';

interface RepoOnboardingModalProps {
  open: boolean;
  settings: PublicSettings | null;
  gitCredentials?: GitCredential[];
  editRepository?: Repository | null;
  oauthPrefill?: {
    provider: GitProvider;
    token: string;
    scopeSummary: string;
    gitUsername?: string | null;
    credentialId?: string | null;
  } | null;
  onClose: () => void;
  onCreated: (reviewId?: string) => void;
  onDelete?: (repository: Repository) => Promise<boolean> | void;
}

export function RepoOnboardingModal({
  open,
  settings,
  gitCredentials = [],
  editRepository,
  oauthPrefill,
  onClose,
  onCreated,
  onDelete,
}: RepoOnboardingModalProps) {
  const isEditing = Boolean(editRepository);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<GitProvider>('github');
  const [url, setUrl] = useState('');
  const [visibility, setVisibility] = useState<RepoVisibility>('public');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [selectedBranch, setSelectedBranch] = useState('');
  const [availableBranches, setAvailableBranches] = useState<string[]>([]);
  const [authMethod, setAuthMethod] = useState<AuthMethod>('none');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [selectedCredentialId, setSelectedCredentialId] = useState<string>('');
  const [gitUsername, setGitUsername] = useState('');
  const [credentialLabel, setCredentialLabel] = useState('');
  const [saveCredential, setSaveCredential] = useState(true);
  const [tokenScopeSummary, setTokenScopeSummary] = useState('');
  const [autoReviewEnabled, setAutoReviewEnabled] = useState(false);
  const [slackEnabled, setSlackEnabled] = useState(true);
  const [slackChannelOverride, setSlackChannelOverride] = useState('');
  const [resetSnapshot, setResetSnapshot] = useState(false);
  const [localInputMode, setLocalInputMode] = useState<'upload' | 'path'>('upload');
  const [uploadedBatch, setUploadedBatch] = useState<CollectedMdBatch | null>(null);
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editRepository) {
      setName(editRepository.name);
      setProvider(editRepository.provider);
      setUrl(editRepository.url);
      setVisibility(editRepository.visibility);
      setDefaultBranch(editRepository.defaultBranch);
      setSelectedBranch(editRepository.selectedBranch || '');
      setAvailableBranches([]);
      setAuthMethod(editRepository.authMethod === 'oauth' ? 'pat' : editRepository.authMethod);
      setToken('');
      setShowToken(false);
      setSelectedCredentialId(editRepository.gitCredentialId || '');
      setGitUsername(editRepository.gitUsername || '');
      setCredentialLabel('');
      setSaveCredential(true);
      setTokenScopeSummary(editRepository.tokenScopeSummary || '');
      setAutoReviewEnabled(editRepository.autoReviewEnabled);
      setSlackEnabled(editRepository.slackEnabled);
      setSlackChannelOverride(editRepository.slackChannelOverride || '');
      setResetSnapshot(false);
      setLocalInputMode(editRepository.owner === 'local-upload' ? 'upload' : 'path');
      setUploadedBatch(null);
      setShowAdvancedOptions(Boolean(editRepository.slackChannelOverride));
      setTestResult(null);
      setError('');
    } else {
      setName('');
      setProvider(oauthPrefill?.provider || 'github');
      setUrl('');
      setVisibility(oauthPrefill ? 'private' : 'public');
      setDefaultBranch('main');
      setSelectedBranch('');
      setAvailableBranches([]);
      setAuthMethod(oauthPrefill ? 'pat' : 'none');
      setToken(oauthPrefill?.token || '');
      setShowToken(false);
      setSelectedCredentialId(oauthPrefill?.credentialId || '');
      setGitUsername(oauthPrefill?.gitUsername || '');
      setCredentialLabel('');
      setSaveCredential(true);
      setTokenScopeSummary(oauthPrefill?.scopeSummary || '');
      setAutoReviewEnabled(false);
      setSlackEnabled(true);
      setSlackChannelOverride('');
      setResetSnapshot(false);
      setLocalInputMode('upload');
      setUploadedBatch(null);
      setShowAdvancedOptions(false);
      setTestResult(null);
      setError('');
    }
  }, [open, editRepository, oauthPrefill]);

  const providerCredentials = useMemo(
    () =>
      provider === 'local'
        ? []
        : gitCredentials.filter((c) => c.provider === provider),
    [gitCredentials, provider]
  );

  if (!open) return null;

  function handleSelectSavedCredential(credId: string) {
    setSelectedCredentialId(credId);
    setTestResult(null);
    if (!credId) return;
    const matched = providerCredentials.find((c) => c.id === credId);
    if (!matched) return;
    if (matched.hasToken) {
      setAuthMethod('pat');
      setToken('');
      setTokenScopeSummary(matched.scopeSummary || '');
    }
    if (matched.gitUsername) {
      setGitUsername(matched.gitUsername);
    }
  }

  function handleUrlChange(val: string) {
    setUrl(val);
    setTestResult(null);
    if (!isEditing) {
      const trimmed = val.trim();
      if (
        trimmed.startsWith('/') ||
        trimmed.startsWith('./') ||
        trimmed.startsWith('../') ||
        /^[a-zA-Z]:[\\/]/.test(trimmed)
      ) {
        setProvider('local');
        setVisibility('private');
        setAuthMethod('none');
      } else if (trimmed.toLowerCase().includes('gitlab')) {
        setProvider('gitlab');
      } else if (trimmed.toLowerCase().includes('github')) {
        setProvider('github');
      }
    }
    if (!name) {
      const cleaned = val.trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '');
      const lastSegment = cleaned.split(/[\\/]/).pop();
      if (lastSegment) {
        setName(lastSegment);
      }
    }
  }

  async function handleTestConnection() {
    setError('');
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testConnection({
        url,
        provider,
        token: authMethod === 'none' ? undefined : token || undefined,
        credentialId:
          authMethod !== 'none' && !token.trim() && selectedCredentialId
            ? selectedCredentialId
            : undefined,
      });
      setTestResult(res);
      if (res.defaultBranch) setDefaultBranch(res.defaultBranch);
      if (res.visibility) setVisibility(res.visibility);
      if (res.branches) setAvailableBranches(res.branches);
      if (res.scopeSummary) setTokenScopeSummary(res.scopeSummary);
      if (res.gitUsername && !gitUsername.trim()) setGitUsername(res.gitUsername);
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Connection failed.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (provider === 'local' && localInputMode === 'upload') {
        if (editRepository) {
          if (uploadedBatch && uploadedBatch.files.length > 0) {
            await api.updateLocalRepositoryUpload(editRepository.id, {
              name: name.trim() || editRepository.name,
              files: uploadedBatch.files,
              resetSnapshot,
              autoReviewEnabled,
              slackEnabled,
              slackChannelOverride: slackChannelOverride.trim() || null,
            });
            onCreated();
            onClose();
            return;
          }
        } else {
          if (!uploadedBatch || uploadedBatch.files.length === 0) {
            throw new Error(
              'Please drag & drop or choose a local folder / code files to upload.'
            );
          }
          await api.uploadLocalRepository({
            name: name.trim() || uploadedBatch.folderLabel || 'local-project',
            folderLabel: uploadedBatch.folderLabel,
            files: uploadedBatch.files,
            autoReviewEnabled,
            slackEnabled,
            slackChannelOverride: slackChannelOverride.trim() || null,
          });
          onCreated();
          onClose();
          return;
        }
      }

      if (editRepository) {
        const useSavedId =
          provider !== 'local' && !token.trim() && selectedCredentialId
            ? selectedCredentialId
            : undefined;
        const effectiveAuthMethod: AuthMethod = token.trim() ? 'pat' : authMethod;
        await api.updateRepository(editRepository.id, {
          name: name.trim() || editRepository.name,
          url: url.trim(),
          defaultBranch: defaultBranch.trim() || editRepository.defaultBranch,
          selectedBranch: selectedBranch.trim() || null,
          autoReviewEnabled,
          slackEnabled,
          slackChannelOverride: slackChannelOverride.trim() || null,
          ...(token.trim() ? { token: token.trim(), authMethod: effectiveAuthMethod } : {}),
          ...(useSavedId ? { credentialId: useSavedId } : {}),
          ...(provider !== 'local'
            ? {
                gitUsername: gitUsername.trim() || null,
                credentialLabel: credentialLabel.trim() || null,
                saveCredential,
              }
            : {}),
          ...(provider === 'local' && resetSnapshot ? { resetSnapshot: true } : {}),
        });
        onCreated();
        onClose();
        return;
      }

      const effectiveAuthMethod: AuthMethod =
        provider === 'local' ? 'none' : token.trim() ? 'pat' : authMethod;
      const useSavedId =
        provider !== 'local' &&
        effectiveAuthMethod !== 'none' &&
        !token.trim() &&
        selectedCredentialId
          ? selectedCredentialId
          : null;

      await api.createRepository({
        name: name.trim() || 'repository',
        provider,
        url: url.trim(),
        visibility: provider === 'local' ? 'private' : visibility,
        defaultBranch:
          defaultBranch.trim() || (provider === 'local' ? 'filesystem' : 'main'),
        selectedBranch: selectedBranch.trim() || null,
        authMethod: effectiveAuthMethod,
        token:
          provider === 'local' || (!token.trim() && effectiveAuthMethod === 'none')
            ? null
            : token.trim() || null,
        credentialId: useSavedId,
        gitUsername: provider === 'local' ? null : gitUsername.trim() || null,
        credentialLabel: provider === 'local' ? null : credentialLabel.trim() || null,
        saveCredential: provider !== 'local' && saveCredential,
        tokenScopeSummary: tokenScopeSummary || null,
        autoReviewEnabled,
        slackEnabled,
        slackChannelOverride: slackChannelOverride.trim() || null,
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isEditing
          ? 'Failed to update repository/folder.'
          : 'Failed to connect repository.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center cg-modal-backdrop backdrop-blur-sm p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl shadow-2xl my-6 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-900/95">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center shrink-0">
              {provider === 'local' ? (
                <FolderOpen className="w-4 h-4 text-emerald-400" />
              ) : (
                <GitBranch className="w-4 h-4 text-indigo-400" />
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-100">
                {isEditing
                  ? editRepository?.provider === 'local'
                    ? 'Update Local Folder Project'
                    : 'Edit Connected Repository'
                  : 'Connect Repository or Local Folder'}
              </h2>
              <p className="text-xs text-slate-400">
                {provider === 'local'
                  ? 'Scan a local Git folder or uploaded files — stays 100% private to you.'
                  : 'Connect a public or private GitHub / GitLab repository in read-only mode.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Step 1: Choose Source & Visibility */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">
                1. Choose Source {provider !== 'local' ? '& Visibility' : ''}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                <ShieldCheck className="w-3.5 h-3.5" />
                {provider === 'local' ? 'Private Local Only' : 'Read-Only & Encrypted'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {(['github', 'gitlab', 'local'] as GitProvider[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={isEditing}
                  onClick={() => {
                    setProvider(p);
                    setTestResult(null);
                    setSelectedCredentialId('');
                    if (p === 'local') {
                      setVisibility('private');
                      setAuthMethod('none');
                    }
                  }}
                  className={`p-3 rounded-xl border text-left transition-all disabled:opacity-65 ${
                    provider === p
                      ? 'bg-indigo-600/20 border-indigo-500 text-white shadow-sm'
                      : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {p === 'local' ? (
                      <FolderOpen className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <GitBranch className="w-4 h-4 text-indigo-400" />
                    )}
                    {p === 'github' ? 'GitHub' : p === 'gitlab' ? 'GitLab' : 'Local Folder'}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    {p === 'github'
                      ? 'github.com repo'
                      : p === 'gitlab'
                      ? 'GitLab / self-hosted'
                      : 'Upload or disk path'}
                  </div>
                </button>
              ))}
            </div>

            {provider !== 'local' && (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setVisibility('public');
                    if (authMethod === 'none') setToken('');
                  }}
                  className={`p-2.5 rounded-xl border text-left transition-colors ${
                    visibility === 'public'
                      ? 'bg-emerald-500/10 border-emerald-500/50 text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                    Public Repository
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    No key needed • Shareable with teammates
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVisibility('private');
                    if (authMethod === 'none') setAuthMethod('pat');
                  }}
                  className={`p-2.5 rounded-xl border text-left transition-colors ${
                    visibility === 'private'
                      ? 'bg-amber-500/10 border-amber-500/50 text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Lock className="w-3.5 h-3.5 text-amber-400" />
                    Private Repository
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Access key required • Permission-gated sharing
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Step 2: Repository URL / Local Folder */}
          <div className="space-y-3 bg-slate-950/50 border border-slate-800 rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                2. {provider === 'local' ? 'Select Project Files or Path' : 'Repository URL & Name'}
              </span>
              {provider === 'local' && (
                <div className="inline-flex p-0.5 rounded-lg bg-slate-900 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setLocalInputMode('upload')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      localInputMode === 'upload'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    Upload / Drop Folder
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocalInputMode('path')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      localInputMode === 'path'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    Disk Path
                  </button>
                </div>
              )}
            </div>

            {provider === 'local' && localInputMode === 'upload' ? (
              <div className="space-y-3">
                <FolderDropzone
                  mode="project"
                  title={
                    isEditing
                      ? 'Drag & Drop Updated Project Folder or Files'
                      : 'Drag & Drop Project Folder or Files Here'
                  }
                  subtitle="Drag & drop a project folder or click Choose Folder / Choose Files — respects .gitignore directly and keeps all non-ignored files."
                  readyLabel={
                    uploadedBatch
                      ? `${uploadedBatch.folderLabel ? `"${uploadedBatch.folderLabel}" • ` : ''}${uploadedBatch.files.length} file(s) ready${
                          uploadedBatch.gitignoreSkippedCount
                            ? ` (${uploadedBatch.gitignoreSkippedCount} ignored via .gitignore)`
                            : ''
                        }`
                      : isEditing && editRepository?.tokenScopeSummary
                        ? `Current: ${editRepository.tokenScopeSummary}`
                        : null
                  }
                  onCollected={(batch) => {
                    setError('');
                    setUploadedBatch(batch);
                    if (!name.trim()) {
                      setName(batch.folderLabel || 'local-project');
                    }
                  }}
                  onError={(msg) => setError(msg)}
                />

                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Project Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="my-project"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    {provider === 'local' ? 'Local Folder Path *' : 'Repository URL *'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={
                      provider === 'local'
                        ? '/home/user/projects/my-app'
                        : provider === 'github'
                        ? 'https://github.com/owner/repository'
                        : 'https://gitlab.com/group/repository'
                    }
                    value={url}
                    onChange={(e) => handleUrlChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Display Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="my-project"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            )}

            {provider === 'local' && localInputMode === 'path' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={!url || testing}
                  onClick={handleTestConnection}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-40"
                >
                  {testing ? 'Inspecting Folder...' : 'Verify Folder & Detect Git'}
                </button>
                {isEditing && (
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetSnapshot}
                      onChange={(e) => setResetSnapshot(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                    />
                    Reset snapshot baseline
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Step 3: Access Key & Connection Test (GitHub / GitLab only) */}
          {provider !== 'local' && (
            <div className="space-y-3 bg-slate-950/50 border border-slate-800 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  3. {provider === 'github' ? 'GitHub' : 'GitLab'} Access Key &amp; Verification
                </span>
                <div className="inline-flex p-0.5 rounded-lg bg-slate-900 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMethod('none');
                      setSelectedCredentialId('');
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      authMethod === 'none'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    No Key (Public)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMethod('pat')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      authMethod === 'pat'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    Access Token / Key
                  </button>
                </div>
              </div>

              {providerCredentials.length > 0 && (
                <div className="p-3 rounded-lg bg-indigo-950/25 border border-indigo-500/30 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-indigo-200 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-indigo-400" />
                      Quick Pick Saved {provider === 'github' ? 'GitHub' : 'GitLab'} Key
                    </span>
                    <span className="text-slate-400">{providerCredentials.length} saved</span>
                  </div>
                  <select
                    value={selectedCredentialId}
                    onChange={(e) => handleSelectSavedCredential(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">— Enter a new token or connect without key —</option>
                    {providerCredentials.map((cred) => (
                      <option key={cred.id} value={cred.id}>
                        {cred.label}
                        {cred.gitUsername ? ` (@${cred.gitUsername})` : ''}
                        {cred.hasToken ? ` • ${cred.maskedToken}` : ' • Username only'}
                        {cred.isDefault ? ' [Default]' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {authMethod === 'pat' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      {provider === 'github'
                        ? 'GitHub Personal Access Token (Fine-Grained: Contents Read-only)'
                        : 'GitLab Personal Access Token (read_repository, read_api)'}
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                      <input
                        type={showToken ? 'text' : 'password'}
                        placeholder={
                          selectedCredentialId && !token
                            ? 'Using saved key above (or paste a new token to override)'
                            : isEditing
                            ? 'Leave blank to keep existing key'
                            : provider === 'github'
                            ? 'github_pat_... or ghp_...'
                            : 'glpat-...'
                        }
                        value={token}
                        onChange={(e) => {
                          setToken(e.target.value);
                          if (e.target.value.trim()) setSelectedCredentialId('');
                        }}
                        className="w-full pl-9 pr-9 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowToken((v) => !v)}
                        title={showToken ? 'Hide token' : 'Show token'}
                        className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-100"
                      >
                        {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    {provider === 'github' ? 'GitHub Username' : 'GitLab Username'} (auto-detected on test)
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={gitUsername}
                      onChange={(e) => setGitUsername(e.target.value)}
                      placeholder="e.g. rohan-dev"
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Key Nickname (for easy tracking)
                  </label>
                  <input
                    type="text"
                    value={credentialLabel}
                    onChange={(e) => setCredentialLabel(e.target.value)}
                    placeholder={provider === 'github' ? 'e.g. Work GitHub' : 'e.g. Team GitLab'}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {(token.trim() || gitUsername.trim() || credentialLabel.trim()) && (
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveCredential}
                    onChange={(e) => setSaveCredential(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                  />
                  {selectedCredentialId && !token.trim()
                    ? `Update this ${provider === 'github' ? 'GitHub' : 'GitLab'} username & label in my Access Tokens section`
                    : `Save this ${provider === 'github' ? 'GitHub' : 'GitLab'} username & access token to my Access Tokens section`}
                </label>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={!url || testing}
                  onClick={handleTestConnection}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 disabled:opacity-40 transition-colors"
                >
                  {testing ? 'Testing Connection...' : 'Test Connection & Fetch Branches'}
                </button>
                {tokenScopeSummary && (
                  <span className="text-[11px] text-slate-400">{tokenScopeSummary}</span>
                )}
              </div>
            </div>
          )}

          {testResult && (
            <div
              className={`p-3 rounded-xl text-xs border ${
                testResult.ok
                  ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
                  : 'bg-rose-950/30 border-rose-500/40 text-rose-300'
              }`}
            >
              <div className="flex items-center gap-2 font-medium flex-wrap">
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>{testResult.ok ? testResult.message : testResult.error}</span>
                {testResult.ok && testResult.gitUsername && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 font-mono text-[11px]">
                    @{testResult.gitUsername}
                  </span>
                )}
              </div>
              {testResult.warnings && testResult.warnings.length > 0 && (
                <ul className="mt-1.5 list-disc list-inside text-amber-300 space-y-0.5">
                  {testResult.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Step 4: Branch & Review Settings */}
          <div className="space-y-3 bg-slate-950/50 border border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">
                {provider === 'local' ? '3. Review & Notification Options' : '4. Branch & Review Options'}
              </span>
              <button
                type="button"
                onClick={() => setShowAdvancedOptions((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200"
              >
                {showAdvancedOptions ? 'Hide' : 'Branch & Slack options'}
                {showAdvancedOptions ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {provider !== 'local' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Branch to Track
                  </label>
                  {availableBranches.length > 0 ? (
                    <select
                      value={selectedBranch}
                      onChange={(e) => setSelectedBranch(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="">Default branch ({defaultBranch})</option>
                      {availableBranches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={selectedBranch}
                      onChange={(e) => setSelectedBranch(e.target.value)}
                      placeholder={`Default (${defaultBranch})`}
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                    />
                  )}
                </div>

                {showAdvancedOptions && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Default Branch Name
                    </label>
                    <input
                      type="text"
                      value={defaultBranch}
                      onChange={(e) => setDefaultBranch(e.target.value)}
                      placeholder="main"
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoReviewEnabled}
                  onChange={(e) => setAutoReviewEnabled(e.target.checked)}
                  className="mt-0.5 rounded border-slate-700 bg-slate-900 text-indigo-600"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-100">Auto-Review Commits</div>
                  <div className="text-[11px] text-slate-400">
                    Analyze new commits automatically.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={slackEnabled}
                  onChange={(e) => setSlackEnabled(e.target.checked)}
                  className="mt-0.5 rounded border-slate-700 bg-slate-900 text-indigo-600"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-100">Slack Notifications</div>
                  <div className="text-[11px] text-slate-400">
                    Send alerts to {settings?.slackChannelName || '#prod-code-alerts'}.
                  </div>
                </div>
              </label>
            </div>

            {showAdvancedOptions && slackEnabled && (
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Optional Slack Channel Override
                </label>
                <input
                  type="text"
                  value={slackChannelOverride}
                  onChange={(e) => setSlackChannelOverride(e.target.value)}
                  placeholder={`Default: ${settings?.slackChannelName || '#prod-code-alerts'}`}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
            )}

            <p className="text-[11px] text-slate-400">
              Connecting or uploading saves the project without running a review automatically. Run a check whenever you&apos;re ready from the repository card.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
            <div>
              {isEditing && editRepository && onDelete && (
                <button
                  type="button"
                  disabled={submitting || deleting}
                  onClick={async () => {
                    setDeleting(true);
                    try {
                      const removed = await onDelete(editRepository);
                      if (removed) {
                        onClose();
                      }
                    } finally {
                      setDeleting(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-950/60 hover:bg-rose-600 border border-rose-500/40 hover:border-rose-500 text-rose-200 hover:text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deleting
                    ? 'Deleting...'
                    : provider === 'local'
                    ? 'Delete Local Project'
                    : 'Delete Repository'}
                </button>
              )}
            </div>
            <div className="flex items-center gap-3 ml-auto">
              <button
                type="button"
                disabled={submitting || deleting}
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || deleting}
                className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
              >
                {submitting
                  ? 'Saving...'
                  : isEditing
                  ? provider === 'local'
                    ? 'Update Local Folder'
                    : 'Save Repository Changes'
                  : provider === 'local'
                  ? 'Add Local Folder'
                  : 'Connect Repository'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
