import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  GitBranch,
  KeyRound,
  Lock,
  Play,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import {
  AuthMethod,
  ConnectionTestResult,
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
  editRepository?: Repository | null;
  oauthPrefill?: {
    provider: GitProvider;
    token: string;
    scopeSummary: string;
  } | null;
  onClose: () => void;
  onCreated: (reviewId?: string) => void;
}

export function RepoOnboardingModal({
  open,
  settings,
  editRepository,
  oauthPrefill,
  onClose,
  onCreated,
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
  const [tokenScopeSummary, setTokenScopeSummary] = useState('');
  const [autoReviewEnabled, setAutoReviewEnabled] = useState(true);
  const [slackEnabled, setSlackEnabled] = useState(true);
  const [slackChannelOverride, setSlackChannelOverride] = useState('');
  const [runInitialAnalysis, setRunInitialAnalysis] = useState(true);
  const [resetSnapshot, setResetSnapshot] = useState(false);
  const [localInputMode, setLocalInputMode] = useState<'upload' | 'path'>('upload');
  const [uploadedBatch, setUploadedBatch] = useState<CollectedMdBatch | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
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
      setAuthMethod(editRepository.authMethod);
      setToken('');
      setTokenScopeSummary(editRepository.tokenScopeSummary || '');
      setAutoReviewEnabled(editRepository.autoReviewEnabled);
      setSlackEnabled(editRepository.slackEnabled);
      setSlackChannelOverride(editRepository.slackChannelOverride || '');
      setRunInitialAnalysis(false);
      setResetSnapshot(false);
      setLocalInputMode(
        editRepository.owner === 'local-upload' ? 'upload' : 'path'
      );
      setUploadedBatch(null);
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
      setAuthMethod(oauthPrefill ? 'oauth' : 'none');
      setToken(oauthPrefill?.token || '');
      setTokenScopeSummary(oauthPrefill?.scopeSummary || '');
      setAutoReviewEnabled(true);
      setSlackEnabled(true);
      setSlackChannelOverride('');
      setRunInitialAnalysis(true);
      setResetSnapshot(false);
      setLocalInputMode('upload');
      setUploadedBatch(null);
      setTestResult(null);
      setError('');
    }
  }, [open, editRepository, oauthPrefill]);

  if (!open) return null;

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
    if (!name || isEditing) {
      const cleaned = val.trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '');
      const lastSegment = cleaned.split(/[\\/]/).pop();
      if (lastSegment && !name) {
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
      });
      setTestResult(res);
      if (res.defaultBranch) setDefaultBranch(res.defaultBranch);
      if (res.visibility) setVisibility(res.visibility);
      if (res.branches) setAvailableBranches(res.branches);
      if (res.scopeSummary) setTokenScopeSummary(res.scopeSummary);
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Connection failed.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleStartOAuth() {
    setError('');
    try {
      const { authorizeUrl } = await api.startOAuth(provider, settings?.gitlabBaseUrl);
      window.location.href = authorizeUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OAuth initialization failed.');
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
            const res = await api.updateLocalRepositoryUpload(editRepository.id, {
              name: name.trim() || editRepository.name,
              files: uploadedBatch.files,
              resetSnapshot,
              runInitialAnalysis,
              autoReviewEnabled,
              slackEnabled,
              slackChannelOverride: slackChannelOverride.trim() || null,
            });
            onCreated(res.review?.id);
            onClose();
            return;
          }
        } else {
          if (!uploadedBatch || uploadedBatch.files.length === 0) {
            throw new Error(
              'Please drag & drop or choose a local folder / code files to upload.'
            );
          }
          const res = await api.uploadLocalRepository({
            name: name.trim() || uploadedBatch.folderLabel || 'local-project',
            folderLabel: uploadedBatch.folderLabel,
            files: uploadedBatch.files,
            autoReviewEnabled,
            slackEnabled,
            slackChannelOverride: slackChannelOverride.trim() || null,
            runInitialAnalysis,
          });
          onCreated(res.initialReview?.id);
          onClose();
          return;
        }
      }

      if (editRepository) {
        await api.updateRepository(editRepository.id, {
          name: name.trim() || editRepository.name,
          url: url.trim(),
          defaultBranch: defaultBranch.trim() || editRepository.defaultBranch,
          selectedBranch: selectedBranch.trim() || null,
          autoReviewEnabled,
          slackEnabled,
          slackChannelOverride: slackChannelOverride.trim() || null,
          ...(token.trim() ? { token: token.trim(), authMethod } : {}),
          ...(provider === 'local' && resetSnapshot ? { resetSnapshot: true } : {}),
        });
        let reviewId: string | undefined;
        if (runInitialAnalysis) {
          try {
            const { review } = await api.analyzeRepository(editRepository.id);
            reviewId = review.id;
          } catch {
            // update succeeded; analysis error handled on card
          }
        }
        onCreated(reviewId);
        onClose();
        return;
      }

      const res = await api.createRepository({
        name: name.trim() || 'repository',
        provider,
        url: url.trim(),
        visibility: provider === 'local' ? 'private' : visibility,
        defaultBranch:
          defaultBranch.trim() || (provider === 'local' ? 'filesystem' : 'main'),
        selectedBranch: selectedBranch.trim() || null,
        authMethod: provider === 'local' ? 'none' : authMethod,
        token:
          provider === 'local' || authMethod === 'none' ? null : token.trim() || null,
        tokenScopeSummary: tokenScopeSummary || null,
        autoReviewEnabled,
        slackEnabled,
        slackChannelOverride: slackChannelOverride.trim() || null,
        runInitialAnalysis,
      });
      onCreated(res.initialReview?.id);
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

  const oauthConfigured =
    provider === 'github'
      ? settings?.githubOAuthConfigured
      : settings?.gitlabOAuthConfigured;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl shadow-2xl my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-white">
              {isEditing
                ? editRepository?.provider === 'local'
                  ? 'Update Local Folder Project'
                  : 'Edit Connected Repository'
                : 'Connect Repository or Local Folder'}
            </h2>
            <p className="text-xs text-slate-400">
              {provider === 'local'
                ? 'Supports both Git-initialized local folders and non-Git folders using filesystem snapshot diffs.'
                : 'Minimum read-only permissions enforced. Never requests repository write or admin access.'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Read-only Security Notice */}
          <div className="p-3.5 rounded-xl bg-emerald-950/25 border border-emerald-500/30 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 space-y-1">
              <div className="font-semibold text-emerald-300">
                {provider === 'local'
                  ? 'Local Read-Only Folder Scanner (Git & Non-Git)'
                  : 'Strict Read-Only Access Policy'}
              </div>
              <p>
                {provider === 'local'
                  ? 'Reads local files strictly in read-only mode. If a .git directory exists, Git commits & branches are analyzed; otherwise, snapshot-based file diffs track changes across scans.'
                  : provider === 'github'
                  ? 'Recommended: GitHub Fine-Grained PAT or GitHub App with ONLY "Contents: Read-only" & "Metadata: Read-only" (or OAuth "read:user" for public repos). Tokens are encrypted at rest with AES-256-GCM.'
                  : 'Recommended: GitLab OAuth or Personal Access Token with ONLY "read_repository" and "read_api" scopes. Write/admin tokens are flagged automatically.'}
              </p>
            </div>
          </div>

          {/* 1. Provider & Visibility */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className={provider === 'local' ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Source / Provider
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(['github', 'gitlab', 'local'] as GitProvider[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={isEditing}
                    onClick={() => {
                      setProvider(p);
                      setTestResult(null);
                      if (p === 'local') {
                        setVisibility('private');
                        setAuthMethod('none');
                      }
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors disabled:opacity-70 ${
                      provider === p
                        ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {p === 'local' ? (
                      <FolderOpen className="w-3.5 h-3.5" />
                    ) : (
                      <GitBranch className="w-3.5 h-3.5" />
                    )}
                    {p === 'github' ? 'GitHub' : p === 'gitlab' ? 'GitLab' : 'Local Folder'}
                  </button>
                ))}
              </div>
            </div>

            {provider !== 'local' && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Repository Visibility
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setVisibility('public');
                      if (authMethod === 'none') setToken('');
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 ${
                      visibility === 'public'
                        ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Public
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVisibility('private');
                      if (authMethod === 'none') setAuthMethod('pat');
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1.5 ${
                      visibility === 'private'
                        ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Private
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 2. URL / Folder Upload or Path & Project Name */}
          {provider === 'local' && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/60 border border-slate-800 rounded-xl p-2.5">
              <span className="text-xs font-medium text-slate-300 px-1">
                Local Input Mode:
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLocalInputMode('upload')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    localInputMode === 'upload'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  Upload Folder / Drag &amp; Drop
                </button>
                <button
                  type="button"
                  onClick={() => setLocalInputMode('path')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    localInputMode === 'path'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  Server Disk Path (Git / Direct)
                </button>
              </div>
            </div>
          )}

          {provider === 'local' && localInputMode === 'upload' ? (
            <div className="space-y-3">
              <FolderDropzone
                mode="project"
                title={
                  isEditing
                    ? 'Drag & Drop Updated Project Folder or Files'
                    : 'Drag & Drop Project Folder or Files Here'
                }
                subtitle="Pick any folder or code files from your computer — no filesystem path required."
                readyLabel={
                  uploadedBatch
                    ? `${uploadedBatch.folderLabel ? `"${uploadedBatch.folderLabel}" • ` : ''}${uploadedBatch.files.length} file(s) ready to upload`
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
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Project Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="my-project"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {provider === 'local' ? 'Local Folder Path *' : 'Git Repository URL *'}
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
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {provider === 'local' ? 'Project Name *' : 'Repository Name *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder="my-project"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          )}

          {/* 3. Authorization Method (or Local Folder Verification) */}
          <div className="space-y-3 bg-slate-950/60 border border-slate-800 rounded-xl p-4">
            {provider === 'local' ? (
              <div className="flex flex-col gap-2">
                <div className="text-xs font-semibold text-slate-200">
                  Local Folder Inspection (Auto-detects Git vs Non-Git)
                </div>
                {isEditing && (
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetSnapshot}
                      onChange={(e) => setResetSnapshot(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                    />
                    Reset previous non-Git snapshot baseline (full folder rescan on next run)
                  </label>
                )}
              </div>
            ) : (
              <>
                <label className="block text-xs font-semibold text-slate-200">
                  Repository Access Authorization (Read-Only)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setAuthMethod('none')}
                    className={`py-2 px-2.5 rounded-lg text-xs font-medium border ${
                      authMethod === 'none'
                        ? 'bg-slate-800 border-indigo-500 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    Public (No Token)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMethod('pat')}
                    className={`py-2 px-2.5 rounded-lg text-xs font-medium border ${
                      authMethod === 'pat'
                        ? 'bg-slate-800 border-indigo-500 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    Personal Access Token
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMethod('oauth')}
                    className={`py-2 px-2.5 rounded-lg text-xs font-medium border ${
                      authMethod === 'oauth'
                        ? 'bg-slate-800 border-indigo-500 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    {provider === 'github' ? 'GitHub OAuth' : 'GitLab OAuth'}
                  </button>
                </div>

                {authMethod === 'pat' && (
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {provider === 'github'
                        ? 'GitHub Fine-Grained Read-Only PAT'
                        : 'GitLab Read-Only PAT (read_repository, read_api)'}
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                      <input
                        type="password"
                        placeholder={
                          isEditing
                            ? 'Leave blank to keep existing token'
                            : provider === 'github'
                            ? 'github_pat_...'
                            : 'glpat-...'
                        }
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                )}

                {authMethod === 'oauth' && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                    <div className="text-xs text-slate-300">
                      {token ? (
                        <span className="text-emerald-400 font-medium">
                          OAuth read-only token authorized ({tokenScopeSummary || 'verified'}).
                        </span>
                      ) : oauthConfigured ? (
                        'Click Authorize to grant read-only OAuth access.'
                      ) : (
                        <span className="text-amber-300">
                          Configure {provider === 'github' ? 'GitHub' : 'GitLab'} OAuth Client ID & Secret in Settings first, or use a Read-Only Personal Access Token.
                        </span>
                      )}
                    </div>
                    {oauthConfigured && !token && (
                      <button
                        type="button"
                        onClick={handleStartOAuth}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium shrink-0"
                      >
                        Authorize {provider === 'github' ? 'GitHub' : 'GitLab'} (Read-Only)
                      </button>
                    )}
                  </div>
                )}
              </>
            )}

            {!(provider === 'local' && localInputMode === 'upload') && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  disabled={!url || testing}
                  onClick={handleTestConnection}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-40"
                >
                  {testing
                    ? provider === 'local'
                      ? 'Inspecting Local Folder...'
                      : 'Verifying Read-Only Access...'
                    : provider === 'local'
                    ? 'Verify Folder & Detect Git/Files'
                    : 'Test Connection & Fetch Branches'}
                </button>
                {tokenScopeSummary && (
                  <span className="text-[11px] text-slate-400">{tokenScopeSummary}</span>
                )}
              </div>
            )}

            {testResult && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  testResult.ok
                    ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-950/30 border-rose-500/40 text-rose-300'
                }`}
              >
                <div className="flex items-center gap-2 font-medium">
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <AlertTriangle className="w-4 h-4" />
                  )}
                  {testResult.ok ? testResult.message : testResult.error}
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
          </div>

          {/* 4. Branch Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Default Branch
              </label>
              <input
                type="text"
                value={defaultBranch}
                onChange={(e) => setDefaultBranch(e.target.value)}
                placeholder="main"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Optional Target Branch to Monitor
              </label>
              {availableBranches.length > 0 ? (
                <select
                  value={selectedBranch}
                  onChange={(e) => setSelectedBranch(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Use default branch ({defaultBranch})</option>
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
                  placeholder={`Leave empty to track "${defaultBranch}"`}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              )}
            </div>
          </div>

          {/* 5. Automation & Slack Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <label className="flex items-start gap-3 p-3 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={autoReviewEnabled}
                onChange={(e) => setAutoReviewEnabled(e.target.checked)}
                className="mt-1 rounded border-slate-700 bg-slate-900 text-indigo-600"
              />
              <div>
                <div className="text-xs font-semibold text-white">
                  Enable Automatic Code Review
                </div>
                <div className="text-[11px] text-slate-400">
                  Automatically review new commits via polling and Git webhooks.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={slackEnabled}
                onChange={(e) => setSlackEnabled(e.target.checked)}
                className="mt-1 rounded border-slate-700 bg-slate-900 text-indigo-600"
              />
              <div>
                <div className="text-xs font-semibold text-white">
                  Enable Slack Notifications
                </div>
                <div className="text-[11px] text-slate-400">
                  Send analysis reports automatically to your configured Slack channel.
                </div>
              </div>
            </label>
          </div>

          {slackEnabled && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Optional Slack Channel Override
              </label>
              <input
                type="text"
                value={slackChannelOverride}
                onChange={(e) => setSlackChannelOverride(e.target.value)}
                placeholder={`Default: ${settings?.slackChannelName || '#prod-code-alerts'}`}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
          )}

          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={runInitialAnalysis}
              onChange={(e) => setRunInitialAnalysis(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-indigo-600"
            />
            <Play className="w-3.5 h-3.5 text-indigo-400" />
            {isEditing
              ? 'Run fresh scan / analysis immediately after updating'
              : provider === 'local'
              ? 'Scan local folder immediately after saving'
              : 'Analyze latest commit (vs parent commit) immediately after saving'}
          </label>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
            >
              {submitting
                ? runInitialAnalysis
                  ? 'Verifying, Saving & Analyzing...'
                  : 'Verifying & Saving...'
                : isEditing
                ? provider === 'local'
                  ? 'Update Local Folder'
                  : 'Verify & Save Repository'
                : provider === 'local'
                ? 'Add Local Folder'
                : 'Verify & Connect Repository'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
