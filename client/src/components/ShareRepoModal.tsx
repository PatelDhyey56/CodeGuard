import { FormEvent, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Lock,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { Repository, RepositoryShare } from '../types';
import { copyTextToClipboard } from '../utils/clipboard';
import { ModalFrame } from './ModalFrame';
import { StatusBanner } from './StatusBanner';

interface ShareRepoModalProps {
  repository: Repository | null;
  onClose: () => void;
  onUpdated: () => void;
}

function renderPermissionBadge(share: RepositoryShare) {
  if (share.accessStatus === 'pending_verification') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-300">
        <Clock className="w-3 h-3" />
        Pending Key Verification (Hidden)
      </span>
    );
  }
  if (share.permissionMethod === 'recipient_key_verified') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
        <ShieldCheck className="w-3 h-3" />
        Private • Key Verified
      </span>
    );
  }
  if (share.permissionMethod === 'owner_granted') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-semibold text-indigo-300">
        <CheckCircle2 className="w-3 h-3" />
        Private • Owner Permitted
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
      <Unlock className="w-3 h-3" />
      Public Access
    </span>
  );
}

export function ShareRepoModal({ repository, onClose, onUpdated }: ShareRepoModalProps) {
  const [targetUserCode, setTargetUserCode] = useState('');
  const [privateShareMode, setPrivateShareMode] = useState<'verify_recipient' | 'owner_granted'>(
    'verify_recipient'
  );
  const [confirmPrivateShare, setConfirmPrivateShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copiedUserCode, setCopiedUserCode] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!repository) return null;

  const isLocal = repository.provider === 'local';
  const isPrivateRemote = !isLocal && repository.visibility === 'private';
  const normalizedCode = targetUserCode.trim().toUpperCase();
  const isValidCode = /^[A-Z0-9]{10}$/.test(normalizedCode);

  async function handleShare(e: FormEvent) {
    e.preventDefault();
    if (!repository || isLocal || !isValidCode) return;
    if (isPrivateRemote && !confirmPrivateShare) {
      setBanner({
        type: 'err',
        text: 'Confirm private repository access permission before sharing.',
      });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      const res = await api.shareRepository(
        repository.id,
        normalizedCode,
        isPrivateRemote
          ? { privateShareMode, allowPrivateAccess: privateShareMode === 'owner_granted' }
          : undefined
      );
      setBanner({
        type: 'ok',
        text:
          res.share.accessStatus === 'pending_verification'
            ? `Invited ${res.share.sharedWithDisplayName} (${res.share.sharedWithUserCode}). This private repository will remain hidden until they verify their ${repository.provider === 'github' ? 'GitHub' : 'GitLab'} access key.`
            : `Shared "${repository.name}" with ${res.share.sharedWithDisplayName} (${res.share.sharedWithUserCode}).`,
      });
      setTargetUserCode('');
      setConfirmPrivateShare(false);
      onUpdated();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to share repository.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(targetUserId: string, label: string) {
    if (!repository) return;
    setRevokingId(targetUserId);
    setBanner(null);
    try {
      await api.revokeRepositoryShare(repository.id, targetUserId);
      setBanner({
        type: 'ok',
        text: `Removed access for ${label}.`,
      });
      onUpdated();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove access.',
      });
    } finally {
      setRevokingId(null);
    }
  }

  const sharedUsers = repository.sharedWith || [];

  return (
    <ModalFrame
      open={Boolean(repository)}
      onClose={onClose}
      maxWidthClass="max-w-xl"
      icon={
        <div className="w-9 h-9 rounded-lg bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center shrink-0">
          <Share2 className="w-4 h-4 text-indigo-400" />
        </div>
      }
      title={`Share Repository: ${repository.name}`}
      subtitle="Share access strictly via the teammate's unique 10-character User ID"
    >
      <div className="p-5 space-y-4">
        <StatusBanner
          type={banner?.type}
          message={banner?.text}
          onDismiss={() => setBanner(null)}
        />

        {isLocal ? (
          <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold mb-1">Local Workspace Cannot Be Shared</div>
              Local folders and uploaded files are strictly private to your profile and can never be
              shared with other users.
            </div>
          </div>
        ) : (
          <>
            {isPrivateRemote ? (
              <div className="p-3.5 rounded-xl bg-amber-950/25 border border-amber-500/35 space-y-2.5 text-xs">
                <div className="flex items-start gap-2.5 text-amber-200">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Private Repository — Permission Gated</div>
                    <p className="text-[11px] text-amber-200/80 mt-0.5">
                      Private repositories are NOT shared openly like public repos. They only appear to another user when they have proper access permission.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPrivateShareMode('verify_recipient')}
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      privateShareMode === 'verify_recipient'
                        ? 'bg-indigo-600/20 border-indigo-500 text-white'
                        : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="font-semibold text-[11px]">
                      Require Recipient Key Verification
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      Hidden until recipient verifies their own {repository.provider === 'github' ? 'GitHub' : 'GitLab'} key has repo access.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrivateShareMode('owner_granted')}
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      privateShareMode === 'owner_granted'
                        ? 'bg-indigo-600/20 border-indigo-500 text-white'
                        : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="font-semibold text-[11px]">
                      Grant Direct Private Permission
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      Explicitly authorize this teammate to view this private repository immediately.
                    </div>
                  </button>
                </div>

                <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={confirmPrivateShare}
                    onChange={(e) => setConfirmPrivateShare(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                  />
                  I confirm granting proper private access permission for this teammate
                </label>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2.5">
                <Unlock className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  <strong>Public Repository:</strong> Publicly accessible — can be shared directly with teammates via their 10-character User ID.
                </span>
              </div>
            )}

            <form onSubmit={handleShare} className="space-y-3">
              <label className="block text-xs font-medium text-slate-300">
                Recipient 10-Character User ID
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={10}
                  value={targetUserCode}
                  onChange={(e) =>
                    setTargetUserCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                  }
                  placeholder="Enter exact 10-char ID (e.g. A7K9M2Q4R8)"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm font-mono tracking-wider text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  disabled={busy || !isValidCode || (isPrivateRemote && !confirmPrivateShare)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {busy
                    ? 'Sharing...'
                    : isPrivateRemote && privateShareMode === 'verify_recipient'
                    ? 'Invite & Verify Access'
                    : 'Share Access'}
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Sharing grants the teammate permission to view this repository, run commits/branch
                comparisons, and inspect findings. Only you (the owner) can edit or disconnect it.
              </p>
            </form>

            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-indigo-400" />
                  Users With Access ({sharedUsers.length})
                </span>
              </div>

              {sharedUsers.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-400 text-center">
                  Not shared with anyone yet. Enter a teammate&apos;s 10-character User ID above to
                  grant access.
                </div>
              ) : (
                <div className="space-y-2">
                  {sharedUsers.map((share) => (
                    <div
                      key={share.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-950 border border-slate-800"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-slate-100 truncate">
                            {share.sharedWithDisplayName}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            @{share.sharedWithUsername}
                          </span>
                          {renderPermissionBadge(share)}
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await copyTextToClipboard(share.sharedWithUserCode);
                            if (ok) {
                              setCopiedUserCode(share.sharedWithUserCode);
                              setTimeout(() => setCopiedUserCode(null), 1800);
                            }
                          }}
                          title="Copy user ID"
                          className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-[11px] font-mono text-indigo-300 transition-colors"
                        >
                          <span>ID: {share.sharedWithUserCode}</span>
                          {copiedUserCode === share.sharedWithUserCode ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3 text-indigo-300" />
                          )}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleRevoke(
                            share.sharedWithUserId,
                            `${share.sharedWithDisplayName} (${share.sharedWithUserCode})`
                          )
                        }
                        disabled={revokingId === share.sharedWithUserId}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-xs text-rose-300 transition-colors disabled:opacity-50 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Revoke
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </ModalFrame>
  );
}
