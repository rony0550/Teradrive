import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Lock, Trash2, UserPlus, Users, X } from 'lucide-react';
import {
  db,
  deleteDoc,
  deleteField,
  doc,
  getAuthToken,
  handleFirestoreError,
  OperationType,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from '../lib/db';
import type { Collaborator, CollabRole, FileItem, ShareLink } from '../lib/types';
import { formatBytes, generateSafeId, generateShareCode } from '../lib/types';
import type { Translations } from '../lib/i18n';

interface ShareModalProps {
  file: FileItem;
  ownerId: string;
  ownerName: string;
  existingShare: ShareLink | null;
  collaborators: Collaborator[];
  stats?: { viewCount: number; downloadCount: number };
  t: Translations;
  onClose: () => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

type ExpiryOption = '24h' | '7d' | '30d' | 'never';

function computeExpiryDate(option: ExpiryOption): Date | null {
  const now = Date.now();
  if (option === '24h') return new Date(now + 24 * 60 * 60 * 1000);
  if (option === '7d') return new Date(now + 7 * 24 * 60 * 60 * 1000);
  if (option === '30d') return new Date(now + 30 * 24 * 60 * 60 * 1000);
  return null;
}

export function ShareModal({
  file,
  ownerId,
  ownerName,
  existingShare,
  collaborators,
  stats,
  t,
  onClose,
  onChanged,
  onToast,
}: ShareModalProps) {
  const [allowDownload, setAllowDownload] = useState(existingShare?.allowDownload ?? true);
  const [expiry, setExpiry] = useState<ExpiryOption>(existingShare?.expiresAt ? '7d' : 'never');
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeShare, setActiveShare] = useState<ShareLink | null>(existingShare);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<CollabRole>('viewer');
  const [collabBusy, setCollabBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const handleInviteCollaborator = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim().toLowerCase();
    if (!email || !email.includes('@') || collabBusy) return;
    setCollabBusy(true);
    try {
      const collabId = generateSafeId('col');
      const token = await getAuthToken();
      const resp = await fetch('/api/collaborators/grant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          collabId,
          storageKey: file.storageKey,
          fileId: file.id,
          targetEmail: email,
          role: inviteRole,
        }),
      });
      if (!resp.ok) throw new Error('Grant failed');
      try {
        await setDoc(doc(db, 'collaborators', collabId), {
          id: collabId,
          fileId: file.id,
          storageKey: file.storageKey,
          ownerId,
          ownerName: (ownerName || 'TeraDrive User').slice(0, 120),
          targetEmail: email.slice(0, 254),
          role: inviteRole,
          fileName: file.name.slice(0, 240),
          mimeType: file.mimeType.slice(0, 128),
          category: file.category,
          sizeBytes: file.sizeBytes,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `collaborators/${collabId}`);
      }
      setInviteEmail('');
      onToast(t.toastCollabAdded);
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setCollabBusy(false);
    }
  };

  const handleChangeCollabRole = async (collab: Collaborator, role: CollabRole) => {
    try {
      const token = await getAuthToken();
      await fetch(`/api/collaborators/${encodeURIComponent(collab.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ role }),
      });
      await updateDoc(doc(db, 'collaborators', collab.id), {
        role,
        updatedAt: serverTimestamp(),
      });
    } catch {
      onToast(t.toastErrorGeneric);
    }
  };

  const handleRemoveCollaborator = async (collab: Collaborator) => {
    try {
      const token = await getAuthToken();
      await fetch(`/api/collaborators/${encodeURIComponent(collab.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      await deleteDoc(doc(db, 'collaborators', collab.id));
      onToast(t.toastCollabRemoved);
    } catch {
      onToast(t.toastErrorGeneric);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const shareUrl = activeShare
    ? `${window.location.origin}/share/${activeShare.shareCode}`
    : '';

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      onToast(t.toastLinkCopied);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* fallback copy ignored */
    }
  };

  const handleCreateOrUpdate = async () => {
    if (busy) return;
    setBusy(true);
    setShareError(null);
    try {
      const token = await getAuthToken();
      const expDate = computeExpiryDate(expiry);
      const trimmedPw = password.trim();
      const safeOwnerName = (ownerName?.trim() || 'TeraDrive User').slice(0, 120);
      const safeFileName = (file.name?.trim() || 'file').slice(0, 240);
      const safeMimeType = (file.mimeType || 'application/octet-stream').slice(0, 128);

      if (!activeShare) {
        const shareCode = generateShareCode();
        const resp = await fetch('/api/shares/register', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            shareCode,
            storageKey: file.storageKey,
            fileId: file.id,
            fileName: safeFileName,
            allowDownload,
            expiresAt: expDate ? expDate.toISOString() : null,
            password: trimmedPw || undefined,
          }),
        });
        if (!resp.ok) {
          const errData = (await resp.json().catch(() => ({}))) as { error?: string };
          const msg = errData.error || 'Could not register share link on the server.';
          setShareError(msg);
          onToast(msg);
          return;
        }

        const sharePayload: Record<string, unknown> = {
          shareCode,
          fileId: file.id,
          storageKey: file.storageKey,
          ownerId,
          ownerName: safeOwnerName,
          fileName: safeFileName,
          mimeType: safeMimeType,
          category: file.category,
          sizeBytes: file.sizeBytes,
          hasPassword: Boolean(trimmedPw),
          allowDownload,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (expDate) {
          sharePayload.expiresAt = Timestamp.fromDate(expDate);
        }

        try {
          await setDoc(doc(db, 'shareLinks', shareCode), sharePayload);
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : String(err);
          const friendly = /permission|insufficient/i.test(rawMsg)
            ? 'Permission denied while saving share link. Please sign out and sign in again.'
            : rawMsg || 'Could not save share link to database.';
          setShareError(friendly);
          onToast(friendly);
          handleFirestoreError(err, OperationType.CREATE, `shareLinks/${shareCode}`);
        }

        // Secondary badge flag update should not fail an already-created share link
        void updateDoc(doc(db, 'files', file.id), {
          hasActiveShare: true,
          updatedAt: serverTimestamp(),
        }).catch(() => {});

        setActiveShare({
          shareCode,
          fileId: file.id,
          storageKey: file.storageKey,
          ownerId,
          ownerName: safeOwnerName,
          fileName: safeFileName,
          mimeType: safeMimeType,
          category: file.category,
          sizeBytes: file.sizeBytes,
          hasPassword: Boolean(trimmedPw),
          allowDownload,
          expiresAt: expDate ? Timestamp.fromDate(expDate) : undefined,
          isActive: true,
        });
        setPassword('');
        onToast(t.toastShareCreated);
        onChanged();
      } else {
        let resp = await fetch(`/api/shares/${encodeURIComponent(activeShare.shareCode)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            allowDownload,
            expiresAt: expDate ? expDate.toISOString() : null,
            password: trimmedPw || undefined,
            clearPassword,
          }),
        });
        if (resp.status === 404) {
          resp = await fetch('/api/shares/register', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              shareCode: activeShare.shareCode,
              storageKey: file.storageKey,
              fileId: file.id,
              fileName: safeFileName,
              allowDownload,
              expiresAt: expDate ? expDate.toISOString() : null,
              password: clearPassword ? undefined : trimmedPw || undefined,
            }),
          });
        }
        if (!resp.ok) {
          const errData = (await resp.json().catch(() => ({}))) as { error?: string };
          const msg = errData.error || 'Could not update share link.';
          setShareError(msg);
          onToast(msg);
          return;
        }
        const nextHasPassword = clearPassword ? false : trimmedPw ? true : activeShare.hasPassword;

        try {
          await updateDoc(doc(db, 'shareLinks', activeShare.shareCode), {
            allowDownload,
            hasPassword: nextHasPassword,
            expiresAt: expDate ? Timestamp.fromDate(expDate) : deleteField(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : String(err);
          const friendly = /permission|insufficient/i.test(rawMsg)
            ? 'Permission denied while updating share link.'
            : rawMsg || 'Could not update share link.';
          setShareError(friendly);
          onToast(friendly);
          handleFirestoreError(err, OperationType.UPDATE, `shareLinks/${activeShare.shareCode}`);
        }

        setActiveShare({
          ...activeShare,
          allowDownload,
          hasPassword: nextHasPassword,
          expiresAt: expDate ? Timestamp.fromDate(expDate) : undefined,
        });
        setPassword('');
        setClearPassword(false);
        onToast(t.toastShareUpdated);
        onChanged();
      }
    } catch (err) {
      if (err instanceof Error && err.message && !err.message.startsWith('{')) {
        setShareError((prev) => prev || err.message);
        onToast(err.message);
      } else {
        setShareError((prev) => prev || t.toastErrorGeneric);
        onToast(t.toastErrorGeneric);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    if (!activeShare || busy) return;
    setBusy(true);
    try {
      const token = await getAuthToken();
      await fetch(`/api/shares/${encodeURIComponent(activeShare.shareCode)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      try {
        await updateDoc(doc(db, 'shareLinks', activeShare.shareCode), {
          isActive: false,
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'files', file.id), {
          hasActiveShare: false,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `shareLinks/${activeShare.shareCode}`);
      }
      setActiveShare(null);
      onToast(t.toastShareRevoked);
      onChanged();
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden animate-td-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">{t.shareTitle}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {file.name} · <span className="tabular-nums">{formatBytes(file.sizeBytes)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {activeShare ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 px-3 py-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 min-w-0">
                  <Link2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="text-xs font-mono text-slate-700 dark:text-slate-200 truncate">
                    {shareUrl}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? t.copied : t.copyLink}
                </button>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span>{activeShare.hasPassword ? t.hasPasswordText : t.noPasswordText}</span>
                <span aria-hidden="true">·</span>
                <span>{t.views}: {stats?.viewCount ?? 0}</span>
                <span aria-hidden="true">·</span>
                <span>{t.downloads}: {stats?.downloadCount ?? 0}</span>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t.shareDesc}
            </p>
          )}

          {/* Expiration Segmented Control */}
          <div>
            <span className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
              {t.expiryLabel}
            </span>
            <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  ['24h', t.expiry24h],
                  ['7d', t.expiry7d],
                  ['30d', t.expiry30d],
                  ['never', t.expiryNever],
                ] as [ExpiryOption, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setExpiry(key)}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    expiry === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Optional Passcode */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                {t.passwordLabel}
              </label>
              {activeShare?.hasPassword && !clearPassword && (
                <button
                  type="button"
                  onClick={() => setClearPassword(true)}
                  className="text-xs text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  {t.removePassword}
                </button>
              )}
            </div>
            <input
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (clearPassword) setClearPassword(false);
              }}
              placeholder={
                activeShare?.hasPassword && !clearPassword
                  ? '••••••••'
                  : t.passwordPlaceholder
              }
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
            />
          </div>

          {/* Download Toggle */}
          <label className="flex items-center justify-between cursor-pointer py-1">
            <span className="text-sm text-slate-700 dark:text-slate-300">{t.allowDownloadLabel}</span>
            <button
              type="button"
              role="switch"
              aria-checked={allowDownload}
              onClick={() => setAllowDownload((v) => !v)}
              className={`w-10 h-6 rounded-full transition-colors relative cursor-pointer ${
                allowDownload ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`block w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                  allowDownload ? 'translate-x-5' : 'translate-x-1'
                }`}
              />
            </button>
          </label>

          {/* Team Access (Email-based Viewer/Editor) */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <h4 className="text-sm font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-slate-500" />
              {t.teamAccessTitle}
            </h4>
            <form onSubmit={handleInviteCollaborator} className="flex items-center gap-2">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder={t.inviteEmailPlaceholder}
                className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as CollabRole)}
                className="px-2 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <option value="viewer">{t.roleViewer}</option>
                <option value="editor">{t.roleEditor}</option>
              </select>
              <button
                type="submit"
                disabled={collabBusy || !inviteEmail.trim()}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {t.inviteBtn}
              </button>
            </form>

            {collaborators.length === 0 ? (
              <p className="text-xs text-slate-400">{t.noCollaborators}</p>
            ) : (
              <div className="max-h-32 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {collaborators.map((c) => (
                  <div key={c.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-700 dark:text-slate-200 truncate">{c.targetEmail}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        value={c.role}
                        onChange={(e) => void handleChangeCollabRole(c, e.target.value as CollabRole)}
                        className="px-1.5 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <option value="viewer">{t.roleViewer}</option>
                        <option value="editor">{t.roleEditor}</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleRemoveCollaborator(c)}
                        className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                        title={t.removeAccess}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {shareError && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
              {shareError}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            {activeShare ? (
              <button
                type="button"
                onClick={handleRevoke}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t.revokeLink}
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                {t.close}
              </button>
              <button
                type="button"
                onClick={handleCreateOrUpdate}
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {activeShare ? t.updateShareLink : t.createShareLink}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
