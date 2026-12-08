import { FormEvent, useState } from 'react';
import { Lock, Share2, Trash2, UserPlus, Users } from 'lucide-react';
import { api } from '../api/client';
import { Repository } from '../types';
import { ModalFrame } from './ModalFrame';
import { StatusBanner } from './StatusBanner';

interface ShareRepoModalProps {
  repository: Repository | null;
  onClose: () => void;
  onUpdated: () => void;
}

export function ShareRepoModal({ repository, onClose, onUpdated }: ShareRepoModalProps) {
  const [targetUserCode, setTargetUserCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!repository) return null;

  const isLocal = repository.provider === 'local';
  const normalizedCode = targetUserCode.trim().toUpperCase();
  const isValidCode = /^[A-Z0-9]{10}$/.test(normalizedCode);

  async function handleShare(e: FormEvent) {
    e.preventDefault();
    if (!repository || isLocal || !isValidCode) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await api.shareRepository(repository.id, normalizedCode);
      setBanner({
        type: 'ok',
        text: `Shared "${repository.name}" with ${res.share.sharedWithDisplayName} (${res.share.sharedWithUserCode}).`,
      });
      setTargetUserCode('');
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
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm font-mono tracking-wider text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  disabled={busy || !isValidCode}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {busy ? 'Sharing...' : 'Share Access'}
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
                  Shared Users ({sharedUsers.length})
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
                          <span className="text-xs font-semibold text-white truncate">
                            {share.sharedWithDisplayName}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            @{share.sharedWithUsername}
                          </span>
                        </div>
                        <div className="mt-1 inline-flex items-center px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-mono text-indigo-300">
                          ID: {share.sharedWithUserCode}
                        </div>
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
