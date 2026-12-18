import { FormEvent, useState } from 'react';
import { Check, Copy, FolderUp, FileText, Share2, Trash2, UserPlus, Users } from 'lucide-react';
import { api } from '../api/client';
import { CodingStandard } from '../types';
import { copyTextToClipboard } from '../utils/clipboard';
import { ModalFrame } from './ModalFrame';
import { StatusBanner } from './StatusBanner';

interface ShareStandardModalProps {
  standard: CodingStandard | null;
  onClose: () => void;
  onUpdated: () => void;
}

export function ShareStandardModal({
  standard,
  onClose,
  onUpdated,
}: ShareStandardModalProps) {
  const [targetUserCode, setTargetUserCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copiedUserCode, setCopiedUserCode] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!standard) return null;

  const isFolder = standard.fileName.endsWith('/');
  const normalizedCode = targetUserCode.trim().toUpperCase();
  const isValidCode = /^[A-Z0-9]{10}$/.test(normalizedCode);

  async function handleShare(e: FormEvent) {
    e.preventDefault();
    if (!standard || !isValidCode) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await api.shareStandard(standard.id, normalizedCode);
      setBanner({
        type: 'ok',
        text: `Shared "${standard.title}" with ${res.share.sharedWithDisplayName} (${res.share.sharedWithUserCode}).`,
      });
      setTargetUserCode('');
      onUpdated();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to share .md file or folder.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(targetUserId: string, label: string) {
    if (!standard) return;
    setRevokingId(targetUserId);
    setBanner(null);
    try {
      await api.revokeStandardShare(standard.id, targetUserId);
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

  const sharedUsers = standard.sharedWith || [];

  return (
    <ModalFrame
      open={Boolean(standard)}
      onClose={onClose}
      maxWidthClass="max-w-xl"
      icon={
        <div className="w-9 h-9 rounded-lg bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center shrink-0">
          <Share2 className="w-4 h-4 text-indigo-400" />
        </div>
      }
      title={
        <span className="inline-flex items-center gap-2">
          {isFolder ? (
            <FolderUp className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <FileText className="w-4 h-4 text-indigo-400 shrink-0" />
          )}
          <span>
            Share {isFolder ? '.md Folder' : '.md Guideline'}: {standard.title}
          </span>
        </span>
      }
      subtitle="Share read-only rule access strictly via the teammate's unique 10-character User ID"
    >
      <div className="p-5 space-y-4">
        <StatusBanner
          type={banner?.type}
          message={banner?.text}
          onDismiss={() => setBanner(null)}
        />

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
              disabled={busy || !isValidCode}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {busy ? 'Sharing...' : 'Share Access'}
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            Sharing lets the teammate preview rules and run code checks using this{' '}
            {isFolder ? '.md folder' : '.md file'}. Only you (the creator) can edit, toggle default
            mode, or delete it.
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
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {share.sharedWithDisplayName}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        @{share.sharedWithUsername}
                      </span>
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
      </div>
    </ModalFrame>
  );
}
