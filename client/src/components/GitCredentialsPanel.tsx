import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FolderGit2,
  GitBranch,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { usePopup } from '../context/PopupContext';
import { copyTextToClipboard } from '../utils/clipboard';
import { GitCredential, GitCredentialProvider } from '../types';
import { formatRelativeTime } from './Badges';
import { StatusBanner } from './StatusBanner';

interface GitCredentialsPanelProps {
  credentials: GitCredential[];
  onRefresh: () => void;
  onOpenRepoIssues?: (repositoryId: string) => void;
  compact?: boolean;
}

export function GitCredentialsPanel({
  credentials,
  onRefresh,
  onOpenRepoIssues,
  compact = false,
}: GitCredentialsPanelProps) {
  const popup = usePopup();
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<'all' | GitCredentialProvider>('all');
  const [showForm, setShowForm] = useState(credentials.length === 0);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [provider, setProvider] = useState<GitCredentialProvider>('github');
  const [label, setLabel] = useState('');
  const [gitUsername, setGitUsername] = useState('');
  const [hostUrl, setHostUrl] = useState('https://gitlab.com');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [verifyOnSave, setVerifyOnSave] = useState(true);
  const [isDefault, setIsDefault] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err' | 'info'; text: string } | null>(null);

  const githubCount = useMemo(
    () => credentials.filter((c) => c.provider === 'github').length,
    [credentials]
  );
  const gitlabCount = useMemo(
    () => credentials.filter((c) => c.provider === 'gitlab').length,
    [credentials]
  );
  const verifiedCount = useMemo(
    () => credentials.filter((c) => Boolean(c.lastVerifiedAt)).length,
    [credentials]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return credentials.filter((c) => {
      if (providerFilter !== 'all' && c.provider !== providerFilter) return false;
      if (!q) return true;
      return (
        c.label.toLowerCase().includes(q) ||
        c.gitUsername.toLowerCase().includes(q) ||
        c.hostUrl.toLowerCase().includes(q) ||
        c.maskedToken.toLowerCase().includes(q) ||
        c.scopeSummary.toLowerCase().includes(q) ||
        c.linkedRepositories.some((r) => r.name.toLowerCase().includes(q))
      );
    });
  }, [credentials, providerFilter, search]);

  function resetForm() {
    setEditingId(null);
    setProvider('github');
    setLabel('');
    setGitUsername('');
    setHostUrl('https://gitlab.com');
    setToken('');
    setShowToken(false);
    setVerifyOnSave(true);
    setIsDefault(false);
  }

  function startAdd() {
    resetForm();
    setShowForm(true);
    setBanner(null);
  }

  function startEdit(cred: GitCredential) {
    setEditingId(cred.id);
    setProvider(cred.provider);
    setLabel(cred.label);
    setGitUsername(cred.gitUsername);
    setHostUrl(cred.hostUrl || (cred.provider === 'github' ? 'https://github.com' : 'https://gitlab.com'));
    setToken('');
    setShowToken(false);
    setVerifyOnSave(true);
    setIsDefault(cred.isDefault);
    setShowForm(true);
    setBanner(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setBanner(null);
    try {
      if (editingId) {
        const res = await api.updateGitCredential(editingId, {
          label: label.trim(),
          gitUsername: gitUsername.trim(),
          hostUrl: provider === 'gitlab' ? hostUrl.trim() || 'https://gitlab.com' : 'https://github.com',
          ...(token.trim() ? { token: token.trim() } : {}),
          isDefault,
          verify: Boolean(token.trim()) && verifyOnSave,
        });
        const warnText =
          res.warnings && res.warnings.length > 0 ? ` (${res.warnings[0]})` : '';
        setBanner({
          type: 'ok',
          text: `Updated "${res.credential.label}"${res.credential.gitUsername ? ` (@${res.credential.gitUsername})` : ''}.${warnText}`,
        });
      } else {
        const res = await api.createGitCredential({
          provider,
          label: label.trim() || undefined,
          gitUsername: gitUsername.trim() || undefined,
          hostUrl: provider === 'gitlab' ? hostUrl.trim() || 'https://gitlab.com' : 'https://github.com',
          token: token.trim() || undefined,
          isDefault,
          verify: Boolean(token.trim()) && verifyOnSave,
        });
        const warnText =
          res.warnings && res.warnings.length > 0 ? ` (${res.warnings[0]})` : '';
        setBanner({
          type: 'ok',
          text: `Saved ${provider === 'github' ? 'GitHub' : 'GitLab'} account${res.credential.gitUsername ? ` @${res.credential.gitUsername}` : ''} for easy tracking & reuse.${warnText}`,
        });
      }
      resetForm();
      setShowForm(false);
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save Git account / key.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify(cred: GitCredential) {
    setVerifyingId(cred.id);
    setBanner(null);
    try {
      const res = await api.verifyGitCredential(cred.id);
      const userText = res.verification.gitUsername ? `@${res.verification.gitUsername}` : cred.label;
      setBanner({
        type: 'ok',
        text: `Verified ${userText} — ${res.verification.scopeSummary}`,
      });
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Key verification failed.',
      });
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleSetDefault(cred: GitCredential) {
    setBanner(null);
    try {
      await api.setDefaultGitCredential(cred.id);
      setBanner({
        type: 'ok',
        text: `"${cred.label}" is now your default ${cred.provider === 'github' ? 'GitHub' : 'GitLab'} account.`,
      });
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to set default account.',
      });
    }
  }

  async function handleDelete(cred: GitCredential) {
    const confirmed = await popup.confirmPopup({
      title: 'Remove Saved Git Account?',
      tone: 'danger',
      message: `Remove "${cred.label}"${cred.gitUsername ? ` (@${cred.gitUsername})` : ''} from your saved Git Accounts & Keys?`,
      detail:
        cred.linkedRepositories.length > 0
          ? `Connected repositories (${cred.linkedRepositories.map((r) => r.name).join(', ')}) will keep working, but this key will be removed from your vault.`
          : 'This key will no longer appear in quick selectors.',
      confirmLabel: 'Yes, Remove',
      cancelLabel: 'Cancel',
    });
    if (!confirmed) return;

    try {
      await api.deleteGitCredential(cred.id);
      setBanner({
        type: 'ok',
        text: `Removed "${cred.label}" from saved Git accounts.`,
      });
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove Git account.',
      });
    }
  }

  async function handleCopyUsername(cred: GitCredential) {
    if (!cred.gitUsername) return;
    const copied = await copyTextToClipboard(cred.gitUsername);
    if (!copied) return;
    setCopiedId(cred.id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  return (
    <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Saved GitHub &amp; GitLab Accounts &amp; Keys
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
              {credentials.length} saved
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            All GitHub &amp; GitLab usernames and access tokens you add are encrypted at rest and tracked here so you can verify, label, and reuse them across repositories without re-pasting keys.
          </p>
        </div>

        <button
          type="button"
          onClick={() => (showForm ? (resetForm(), setShowForm(false)) : startAdd())}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shrink-0 transition-colors"
        >
          {showForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          {showForm ? 'Close Form' : 'Add GitHub / GitLab Key'}
        </button>
      </div>

      {!compact && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
            <div className="text-[11px] text-slate-400">Total Accounts</div>
            <div className="text-lg font-bold text-slate-100 mt-0.5">{credentials.length}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
            <div className="text-[11px] text-slate-400">GitHub Accounts</div>
            <div className="text-lg font-bold text-indigo-300 mt-0.5">{githubCount}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
            <div className="text-[11px] text-slate-400">GitLab Accounts</div>
            <div className="text-lg font-bold text-orange-300 mt-0.5">{gitlabCount}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
            <div className="text-[11px] text-slate-400">Live Verified Keys</div>
            <div className="text-lg font-bold text-emerald-300 mt-0.5">{verifiedCount}</div>
          </div>
        </div>
      )}

      <StatusBanner
        type={banner?.type || 'info'}
        message={banner?.text}
        onDismiss={() => setBanner(null)}
      />

      {showForm && (
        <form
          onSubmit={handleSave}
          className="p-4 rounded-xl bg-slate-950/80 border border-indigo-500/30 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-100">
              {editingId ? 'Edit Saved Git Account & Key' : 'Save New GitHub / GitLab Username & Key'}
            </h3>
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5" /> AES-256-GCM Encrypted
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-300 mb-1">
                Provider
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(['github', 'gitlab'] as GitCredentialProvider[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={Boolean(editingId)}
                    onClick={() => setProvider(p)}
                    className={`py-2 px-2.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-60 ${
                      provider === p
                        ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {p === 'github' ? 'GitHub' : 'GitLab'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-300 mb-1">
                Account Label / Nickname
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={provider === 'github' ? 'e.g. Work GitHub' : 'e.g. Company GitLab'}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-300 mb-1">
                {provider === 'github' ? 'GitHub Username' : 'GitLab Username'}
              </label>
              <input
                type="text"
                value={gitUsername}
                onChange={(e) => setGitUsername(e.target.value)}
                placeholder="Auto-detected from key or @handle"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {provider === 'gitlab' ? (
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  GitLab Host URL
                </label>
                <input
                  type="text"
                  value={hostUrl}
                  onChange={(e) => setHostUrl(e.target.value)}
                  placeholder="https://gitlab.com"
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  GitHub Host
                </label>
                <input
                  type="text"
                  disabled
                  value="https://github.com"
                  className="w-full px-3 py-2 rounded-lg bg-slate-900/50 border border-slate-800 text-xs text-slate-400"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
            <div>
              <label className="block text-[11px] font-medium text-slate-300 mb-1">
                {provider === 'github'
                  ? 'GitHub Personal Access Token / Key'
                  : 'GitLab Personal Access Token / Key'}
                {editingId && ' (Leave blank to keep existing key)'}
              </label>
              <div className="relative">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    editingId
                      ? 'Leave blank to keep saved key'
                      : provider === 'github'
                      ? 'github_pat_... or ghp_...'
                      : 'glpat-...'
                  }
                  className="w-full pl-3 pr-9 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  title={showToken ? 'Hide key' : 'Show key'}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-100"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-1 md:pt-5">
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifyOnSave}
                  onChange={(e) => setVerifyOnSave(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                />
                Verify key &amp; auto-fill {provider === 'github' ? 'GitHub' : 'GitLab'} username on save
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                />
                Set as default {provider === 'github' ? 'GitHub' : 'GitLab'} account
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              {submitting
                ? verifyOnSave && token.trim()
                  ? 'Verifying & Saving...'
                  : 'Saving...'
                : editingId
                ? 'Update Account & Key'
                : 'Save Account & Key'}
            </button>
          </div>
        </form>
      )}

      {credentials.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by username, label, host, masked key, or repository..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="inline-flex p-0.5 rounded-lg bg-slate-950 border border-slate-800 self-start sm:self-auto">
            {(['all', 'github', 'gitlab'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setProviderFilter(f)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  providerFilter === f
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {f === 'all' ? `All (${credentials.length})` : f === 'github' ? `GitHub (${githubCount})` : `GitLab (${gitlabCount})`}
              </button>
            ))}
          </div>
        </div>
      )}

      {credentials.length === 0 ? (
        <div className="p-6 rounded-xl bg-slate-950/50 border border-slate-800 text-center space-y-2">
          <p className="text-xs text-slate-300 font-medium">
            No GitHub or GitLab accounts saved yet.
          </p>
          <p className="text-[11px] text-slate-500 max-w-lg mx-auto">
            Add your GitHub or GitLab username and token above — or connect any repository and CodeGuard AI will automatically save and track it here.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-5 rounded-xl bg-slate-950/50 border border-slate-800 text-center text-xs text-slate-400">
          No saved Git accounts match "{search}".
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filtered.map((cred) => {
            const isVerifying = verifyingId === cred.id;
            const hasWarning = cred.scopeSummary.toLowerCase().includes('excessive');
            return (
              <div
                key={cred.id}
                className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-slate-700 transition-colors space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          cred.provider === 'github'
                            ? 'bg-slate-800 text-slate-100 border-slate-700'
                            : 'bg-orange-500/15 text-orange-300 border-orange-500/30'
                        }`}
                      >
                        <GitBranch className="w-3 h-3" />
                        {cred.provider === 'github' ? 'GitHub' : 'GitLab'}
                      </span>

                      <span className="text-sm font-semibold text-slate-100">{cred.label}</span>

                      {cred.gitUsername && (
                        <button
                          type="button"
                          onClick={() => handleCopyUsername(cred)}
                          title="Copy Git username"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200 text-xs font-mono"
                        >
                          <User className="w-3 h-3" />@{cred.gitUsername}
                          {copiedId === cred.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3 text-indigo-300" />
                          )}
                        </button>
                      )}

                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-slate-900 text-slate-300 border border-slate-800">
                        {cred.authType === 'oauth' ? 'OAuth' : 'PAT'}
                      </span>

                      {cred.isDefault && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          <Star className="w-3 h-3 fill-amber-300" />
                          Default
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                      <span className="font-mono text-slate-300">
                        {cred.hasToken ? cred.maskedToken : 'No token stored (username only)'}
                      </span>
                      <span>•</span>
                      <span>{cred.hostUrl}</span>
                      <span>•</span>
                      <span
                        className={`inline-flex items-center gap-1 ${
                          hasWarning ? 'text-amber-300' : 'text-emerald-300/90'
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        {cred.scopeSummary || 'Saved'}
                      </span>
                      {cred.lastVerifiedAt && (
                        <>
                          <span>•</span>
                          <span>Verified {formatRelativeTime(cred.lastVerifiedAt)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {cred.hasToken && (
                      <button
                        type="button"
                        onClick={() => handleVerify(cred)}
                        disabled={isVerifying}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-emerald-300 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isVerifying ? 'animate-spin' : ''}`}
                        />
                        {isVerifying ? 'Verifying...' : 'Verify Key'}
                      </button>
                    )}

                    {!cred.isDefault && (
                      <button
                        type="button"
                        onClick={() => handleSetDefault(cred)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-amber-300"
                      >
                        <Star className="w-3.5 h-3.5" />
                        Set Default
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => startEdit(cred)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(cred)}
                      title="Delete saved key"
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {cred.linkedRepositories.length > 0 && (
                  <div className="pt-2 border-t border-slate-800/70 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-slate-400 inline-flex items-center gap-1 mr-1">
                      <FolderGit2 className="w-3 h-3 text-indigo-400" />
                      Tracked Repos ({cred.linkedRepositories.length}):
                    </span>
                    {cred.linkedRepositories.map((repo) => (
                      <button
                        key={repo.id}
                        type="button"
                        onClick={() => onOpenRepoIssues?.(repo.id)}
                        className="px-2 py-0.5 rounded bg-slate-900 hover:bg-indigo-600/20 border border-slate-800 hover:border-indigo-500/40 text-slate-200 transition-colors"
                      >
                        {repo.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
