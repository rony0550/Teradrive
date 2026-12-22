import { useEffect, useState } from 'react';
import { Check, Copy, Folder, Link2, Lock, Trash2, X } from 'lucide-react';
import {
  db,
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
import type { FileItem, FolderItem, FolderShare } from '../lib/types';
import { formatBytes, generateShareCode } from '../lib/types';
import type { Translations } from '../lib/i18n';

interface FolderShareModalProps {
  folder: FolderItem;
  descendantFiles: FileItem[];
  ownerId: string;
  ownerName: string;
  existingShare: FolderShare | null;
  stats?: { viewCount: number; downloadCount: number };
  t: Translations;
  onClose: () => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

type ExpiryOption = '24h' | '7d' | '30d' | 'never';

function computeExpiry(option: ExpiryOption): Date | null {
  const now = Date.now();
  if (option === '24h') return new Date(now + 24 * 60 * 60 * 1000);
  if (option === '7d') return new Date(now + 7 * 24 * 60 * 60 * 1000);
  if (option === '30d') return new Date(now + 30 * 24 * 60 * 60 * 1000);
  return null;
}

export function FolderShareModal({
  folder,
  descendantFiles,
  ownerId,
  ownerName,
  existingShare,
  stats,
  t,
  onClose,
  onChanged,
  onToast,
}: FolderShareModalProps) {
  const [allowDownload, setAllowDownload] = useState(existingShare?.allowDownload ?? true);
  const [expiry, setExpiry] = useState<ExpiryOption>(existingShare?.expiresAt ? '7d' : 'never');
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeShare, setActiveShare] = useState<FolderShare | null>(existingShare);
  const [shareError, setShareError] = useState<string | null>(null);

  const totalBytes = descendantFiles.reduce((s, f) => s + (f.sizeBytes || 0), 0);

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
      /* ignore */
    }
  };

  const handleSave = async () => {
    if (busy) return;
    setBusy(true);
    setShareError(null);
    try {
      const token = await getAuthToken();
      const expDate = computeExpiry(expiry);
      const trimmedPw = password.trim();
      const safeOwnerName = (ownerName?.trim() || 'TeraDrive User').slice(0, 120);
      const safeFolderName = (folder.name?.trim() || 'Shared Folder').slice(0, 180);

      if (!activeShare) {
        const shareCode = generateShareCode();
        const resp = await fetch('/api/folder-shares/register', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            shareCode,
            folderId: folder.id,
            folderName: safeFolderName,
            files: descendantFiles.map((f) => ({
              fileId: f.id,
              storageKey: f.storageKey,
              name: f.name,
            })),
            allowDownload,
            expiresAt: expDate ? expDate.toISOString() : null,
            password: trimmedPw || undefined,
          }),
        });
        if (!resp.ok) {
          const errData = (await resp.json().catch(() => ({}))) as { error?: string };
          const msg = errData.error || 'Could not register folder share link.';
          setShareError(msg);
          onToast(msg);
          return;
        }

        const payload: Record<string, unknown> = {
          shareCode,
          folderId: folder.id,
          ownerId,
          ownerName: safeOwnerName,
          folderName: safeFolderName,
          fileCount: descendantFiles.length,
          totalBytes,
          hasPassword: Boolean(trimmedPw),
          allowDownload,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (expDate) payload.expiresAt = Timestamp.fromDate(expDate);

        try {
          await setDoc(doc(db, 'folderShares', shareCode), payload);
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : String(err);
          const friendly = /permission|insufficient/i.test(rawMsg)
            ? 'Permission denied while saving folder share link. Please sign out and sign in again.'
            : rawMsg || 'Could not save folder share link.';
          setShareError(friendly);
          onToast(friendly);
          handleFirestoreError(err, OperationType.CREATE, `folderShares/${shareCode}`);
        }

        setActiveShare({
          shareCode,
          folderId: folder.id,
          ownerId,
          ownerName: safeOwnerName,
          folderName: safeFolderName,
          fileCount: descendantFiles.length,
          totalBytes,
          hasPassword: Boolean(trimmedPw),
          allowDownload,
          expiresAt: expDate ? Timestamp.fromDate(expDate) : undefined,
          isActive: true,
        });
        setPassword('');
        onToast(t.toastShareCreated);
        onChanged();
      } else {
        let resp = await fetch(`/api/folder-shares/${encodeURIComponent(activeShare.shareCode)}`, {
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
          resp = await fetch('/api/folder-shares/register', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              shareCode: activeShare.shareCode,
              folderId: folder.id,
              folderName: safeFolderName,
              files: descendantFiles.map((f) => ({
                fileId: f.id,
                storageKey: f.storageKey,
                name: f.name,
              })),
              allowDownload,
              expiresAt: expDate ? expDate.toISOString() : null,
              password: clearPassword ? undefined : trimmedPw || undefined,
            }),
          });
        }
        if (!resp.ok) {
          const errData = (await resp.json().catch(() => ({}))) as { error?: string };
          const msg = errData.error || 'Could not update folder share link.';
          setShareError(msg);
          onToast(msg);
          return;
        }
        const nextPw = clearPassword ? false : trimmedPw ? true : activeShare.hasPassword;
        try {
          await updateDoc(doc(db, 'folderShares', activeShare.shareCode), {
            allowDownload,
            hasPassword: nextPw,
            expiresAt: expDate ? Timestamp.fromDate(expDate) : deleteField(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : String(err);
          const friendly = /permission|insufficient/i.test(rawMsg)
            ? 'Permission denied while updating folder share link.'
            : rawMsg || 'Could not update folder share link.';
          setShareError(friendly);
          onToast(friendly);
          handleFirestoreError(err, OperationType.UPDATE, `folderShares/${activeShare.shareCode}`);
        }
        setActiveShare({
          ...activeShare,
          allowDownload,
          hasPassword: nextPw,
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
      await fetch(`/api/folder-shares/${encodeURIComponent(activeShare.shareCode)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      await updateDoc(doc(db, 'folderShares', activeShare.shareCode), {
        isActive: false,
        updatedAt: serverTimestamp(),
      });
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
          <div className="flex items-center gap-3 min-w-0">
            <Folder className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" fill="currentColor" fillOpacity={0.2} />
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">{t.folderShareTitle}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {folder.name} · {descendantFiles.length} {t.filesInside} · {formatBytes(totalBytes)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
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
              {t.folderShareDesc}
            </p>
          )}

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
              placeholder={activeShare?.hasPassword && !clearPassword ? '••••••••' : t.passwordPlaceholder}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
            />
          </div>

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

          {shareError && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
              {shareError}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            {activeShare ? (
              <button
                type="button"
                onClick={handleRevoke}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-lg cursor-pointer"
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
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                {t.close}
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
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
