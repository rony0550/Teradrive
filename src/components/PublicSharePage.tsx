import { useEffect, useState } from 'react';
import {
  Check,
  CloudDownload,
  Download,
  Folder,
  FolderArchive,
  FolderPlus,
  Loader2,
  Lock,
  Moon,
  Sun,
} from 'lucide-react';
import { db, doc, getAuthToken, handleFirestoreError, OperationType, serverTimestamp, setDoc } from '../lib/db';
import type { Language, PublicShareInfo, SharedFolderFile, ThemeMode } from '../lib/types';
import {
  formatBytes,
  formatDate,
  generateSafeId,
  isTextPreviewable,
} from '../lib/types';
import { getCategoryLabel, type Translations } from '../lib/i18n';
import { CategoryIconBadge } from './FileIcon';

interface PublicSharePageProps {
  shareCode: string;
  userUid: string | null;
  t: Translations;
  lang: Language;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignIn: () => void;
  onGoHome: () => void;
}

export function PublicSharePage({
  shareCode,
  userUid,
  t,
  lang,
  theme,
  onToggleTheme,
  onSignIn,
  onGoHome,
}: PublicSharePageProps) {
  const [info, setInfo] = useState<PublicShareInfo | null>(null);
  const [folderFiles, setFolderFiles] = useState<SharedFolderFile[]>([]);
  const [selectedFolderFile, setSelectedFolderFile] = useState<SharedFolderFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/shares/${encodeURIComponent(shareCode)}/info`)
      .then(async (resp) => {
        if (!resp.ok) throw new Error('unavailable');
        return (await resp.json()) as PublicShareInfo;
      })
      .then(async (data) => {
        if (cancelled) return;
        setInfo(data);
        if (!data.expired && !data.hasPassword) {
          const vResp = await fetch(`/api/shares/${encodeURIComponent(shareCode)}/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          if (vResp.ok) {
            const vData = (await vResp.json()) as { token: string; files?: SharedFolderFile[] };
            if (!cancelled) {
              setAccessToken(vData.token);
              if (Array.isArray(vData.files)) {
                setFolderFiles(vData.files);
              }
            }
          }
        }
      })
      .catch(() => {
        if (!cancelled) setError(t.linkUnavailableTitle);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shareCode, t.linkUnavailableTitle]);

  const isFolderShare = info?.shareType === 'folder';

  useEffect(() => {
    if (!info || !accessToken || isFolderShare || !isTextPreviewable(info.mimeType, info.fileName)) return;
    const streamUrl = `/api/shares/${encodeURIComponent(shareCode)}/stream?token=${encodeURIComponent(accessToken)}`;
    fetch(streamUrl)
      .then((r) => (r.ok ? r.text() : null))
      .then((txt) => {
        if (txt !== null) setTextContent(txt.slice(0, 200000));
      })
      .catch(() => {});
  }, [accessToken, info, isFolderShare, shareCode]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unlocking) return;
    setUnlocking(true);
    setPwError(null);
    try {
      const resp = await fetch(`/api/shares/${encodeURIComponent(shareCode)}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (!resp.ok) {
        setPwError(t.wrongPasscode);
        return;
      }
      const data = (await resp.json()) as { token: string; files?: SharedFolderFile[] };
      setAccessToken(data.token);
      if (Array.isArray(data.files)) {
        setFolderFiles(data.files);
      }
    } catch {
      setPwError(t.wrongPasscode);
    } finally {
      setUnlocking(false);
    }
  };

  const handleSaveToDrive = async () => {
    if (!userUid) {
      onSignIn();
      return;
    }
    if (!info || saving || saved || isFolderShare) return;
    setSaving(true);
    try {
      const idToken = await getAuthToken();
      const resp = await fetch(`/api/shares/${encodeURIComponent(shareCode)}/save-to-drive`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ token: accessToken }),
      });
      if (!resp.ok) throw new Error('Failed to clone shared file');
      const created = (await resp.json()) as {
        storageKey: string;
        originalName: string;
        mimeType: string;
        category: PublicShareInfo['category'];
        sizeBytes: number;
      };
      const fileId = generateSafeId('file');
      try {
        await setDoc(doc(db, 'files', fileId), {
          id: fileId,
          name: created.originalName.slice(0, 240),
          originalName: created.originalName.slice(0, 240),
          folderId: 'root',
          ownerId: userUid,
          mimeType: created.mimeType.slice(0, 128),
          category: created.category,
          sizeBytes: created.sizeBytes,
          storageKey: created.storageKey,
          isStarred: false,
          isTrashed: false,
          hasActiveShare: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `files/${fileId}`);
      }
      setSaved(true);
    } catch {
      setPwError(t.toastErrorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const triggerDirectDownload = (url: string, fileName: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleSafeDownload = async (
    e: React.MouseEvent<HTMLAnchorElement>,
    url: string,
    fileName: string,
    sizeBytes: number,
    key: string,
    isZipArchive: boolean
  ) => {
    if (!url) return;
    // Keep native streaming downloads for very large files (>100 MB) to avoid buffering in browser RAM.
    if (sizeBytes > 100 * 1024 * 1024) {
      return;
    }
    e.preventDefault();
    if (downloadingKey) return;
    setDownloadingKey(key);
    setDownloadError(null);
    const expectsHtml = /\.(html?|xhtml|svg|xml)$/i.test(fileName);
    const expectsArchive = isZipArchive || /\.(zip|rar|7z|tar|gz|tgz|bz2)$/i.test(fileName);
    try {
      const resp = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!resp.ok) {
        setDownloadError('Download failed. Please refresh the page and try again.');
        return;
      }
      if (!expectsHtml && contentType.includes('text/html')) {
        setDownloadError('Download was intercepted by a browser cookie check page instead of the file. Please open this link in a regular browser tab and allow cookies.');
        return;
      }
      const blob = await resp.blob();
      if (expectsArchive && blob.size > 0) {
        const headText = (await blob.slice(0, 128).text()).trimStart().toLowerCase();
        if (headText.startsWith('<!doctype html') || headText.startsWith('<html')) {
          setDownloadError(
            headText.includes('cookie') || (await blob.slice(0, 16384).text()).includes('verifyCanSetCookies')
              ? 'This uploaded archive is actually an HTML "Cookie check" page, not a real ZIP file. Re-download the original archive from its source and upload it again.'
              : 'This uploaded archive is actually an HTML page, not a valid ZIP file.'
          );
          return;
        }
      }
      const objectUrl = URL.createObjectURL(blob);
      triggerDirectDownload(objectUrl, fileName);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
    } catch {
      setDownloadError('Download failed. Please check your connection and try again.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const streamUrl =
    accessToken && info && !isFolderShare
      ? `/api/shares/${encodeURIComponent(shareCode)}/stream?token=${encodeURIComponent(accessToken)}`
      : '';
  const downloadUrl =
    accessToken && info && !isFolderShare
      ? `/api/shares/${encodeURIComponent(shareCode)}/download?token=${encodeURIComponent(accessToken)}`
      : '';
  const folderZipUrl =
    accessToken && info && isFolderShare
      ? `/api/folder-shares/${encodeURIComponent(shareCode)}/zip?token=${encodeURIComponent(accessToken)}`
      : '';

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      <header className="h-16 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onGoHome}
          className="text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          {t.appName}
        </button>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={userUid ? onGoHome : onSignIn}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {userUid ? t.goToMyDrive : t.signInBtn}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-6 py-10">
        {loading ? (
          <div className="py-24 flex justify-center">
            <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
          </div>
        ) : error || !info || info.expired ? (
          <div className="max-w-md mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-4">
            <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
              {t.linkUnavailableTitle}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t.linkUnavailableDesc}
            </p>
            <button
              type="button"
              onClick={onGoHome}
              className="px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
            >
              {t.goToMyDrive}
            </button>
          </div>
        ) : info.hasPassword && !accessToken ? (
          <div className="max-w-md mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Lock className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <h1 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                  {info.fileName}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {isFolderShare ? `${info.fileCount ?? 0} ${t.filesInside} · ` : ''}
                  {formatBytes(info.sizeBytes)} · {t.sharedBy} {info.ownerName}
                </p>
              </div>
            </div>

            <form onSubmit={handleUnlock} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t.enterPasscode}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                  required
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
                />
              </div>
              {pwError && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{pwError}</p>
              )}
              <button
                type="submit"
                disabled={unlocking || !password}
                className="w-full py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {unlocking ? '...' : t.unlockBtn}
              </button>
            </form>
          </div>
        ) : isFolderShare ? (
          <div className="space-y-6">
            {/* Folder Share Header */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-12 h-12 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  <Folder className="w-6 h-6" fill="currentColor" fillOpacity={0.2} />
                </div>
                <div className="min-w-0">
                  <h1 className="text-lg font-semibold text-slate-900 dark:text-white truncate">
                    {info.fileName}
                  </h1>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    <span>{folderFiles.length} {t.filesInside}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(info.sizeBytes)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.sharedBy} {info.ownerName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.views}: {info.viewCount}</span>
                  </div>
                </div>
              </div>

              {info.allowDownload && folderFiles.length > 0 && (
                <a
                  href={folderZipUrl}
                  download={`${info.fileName}.zip`}
                  onClick={(e) => handleSafeDownload(e, folderZipUrl, `${info.fileName}.zip`, info.sizeBytes, 'folder-zip', true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {downloadingKey === 'folder-zip' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderArchive className="w-4 h-4" />}
                  {t.downloadAllZip}
                </a>
              )}
            </div>

            {downloadError && (
              <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 text-xs rounded-xl px-4 py-3">
                {downloadError}
              </div>
            )}

            {/* Folder Contents Table */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {folderFiles.length === 0 ? (
                  <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    {t.emptyFolderTitle}
                  </p>
                ) : (
                  folderFiles.map((f) => {
                    const fDownload = `/api/folder-shares/${encodeURIComponent(shareCode)}/file/${encodeURIComponent(f.storageKey)}/download?token=${encodeURIComponent(accessToken || '')}`;
                    return (
                      <div
                        key={f.storageKey}
                        onClick={() => setSelectedFolderFile(selectedFolderFile?.storageKey === f.storageKey ? null : f)}
                        className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <CategoryIconBadge category={f.category} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{f.name}</p>
                            <p className="text-xs text-slate-400 tabular-nums">
                              {getCategoryLabel(f.category, t)} · {formatBytes(f.sizeBytes)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {info.allowDownload && (
                            <a
                              href={fDownload}
                              download={f.name}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleSafeDownload(e, fDownload, f.name, f.sizeBytes, f.storageKey, false);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                            >
                              {downloadingKey === f.storageKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                              <span className="hidden sm:inline">{t.download}</span>
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Inline Preview for Selected Folder File */}
            {selectedFolderFile && accessToken && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col items-center gap-3">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{selectedFolderFile.name}</p>
                {selectedFolderFile.category === 'image' ? (
                  <img
                    src={`/api/folder-shares/${encodeURIComponent(shareCode)}/file/${encodeURIComponent(selectedFolderFile.storageKey)}/stream?token=${encodeURIComponent(accessToken)}`}
                    alt={selectedFolderFile.name}
                    referrerPolicy="no-referrer"
                    className="max-h-[60vh] max-w-full rounded-xl object-contain"
                  />
                ) : selectedFolderFile.category === 'video' ? (
                  <video
                    src={`/api/folder-shares/${encodeURIComponent(shareCode)}/file/${encodeURIComponent(selectedFolderFile.storageKey)}/stream?token=${encodeURIComponent(accessToken)}`}
                    controls
                    className="w-full max-h-[60vh] rounded-xl bg-black"
                  />
                ) : selectedFolderFile.category === 'audio' ? (
                  <audio
                    src={`/api/folder-shares/${encodeURIComponent(shareCode)}/file/${encodeURIComponent(selectedFolderFile.storageKey)}/stream?token=${encodeURIComponent(accessToken)}`}
                    controls
                    className="w-full max-w-md"
                  />
                ) : selectedFolderFile.mimeType === 'application/pdf' ? (
                  <iframe
                    title={selectedFolderFile.name}
                    src={`/api/folder-shares/${encodeURIComponent(shareCode)}/file/${encodeURIComponent(selectedFolderFile.storageKey)}/stream?token=${encodeURIComponent(accessToken)}`}
                    className="w-full h-[60vh] rounded-xl border-0"
                  />
                ) : (
                  <p className="text-xs text-slate-500 py-6">{t.noPreviewDesc}</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Single File Share Header Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="flex items-center gap-4 min-w-0">
                <CategoryIconBadge category={info.category} size="lg" />
                <div className="min-w-0">
                  <h1 className="text-lg font-semibold text-slate-900 dark:text-white truncate">
                    {info.fileName}
                  </h1>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    <span>{getCategoryLabel(info.category, t)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(info.sizeBytes)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.sharedBy} {info.ownerName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.views}: {info.viewCount}</span>
                    {info.expiresAt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatDate(info.expiresAt, lang)}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleSaveToDrive}
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  {saved ? <Check className="w-4 h-4 text-emerald-600" /> : <FolderPlus className="w-4 h-4" />}
                  {saved ? t.savedToMyDrive : t.saveToMyDrive}
                </button>

                {info.allowDownload ? (
                  <a
                    href={downloadUrl}
                    download={info.fileName}
                    onClick={(e) => handleSafeDownload(e, downloadUrl, info.fileName, info.sizeBytes, 'single', false)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {downloadingKey === 'single' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                    {t.download}
                  </a>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">{t.downloadDisabled}</span>
                )}
              </div>
            </div>

            {downloadError && (
              <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 text-xs rounded-xl px-4 py-3">
                {downloadError}
              </div>
            )}

            {/* Inline Preview Box */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden min-h-[300px] flex items-center justify-center p-4">
              {info.category === 'image' && streamUrl ? (
                <img
                  src={streamUrl}
                  alt={info.fileName}
                  referrerPolicy="no-referrer"
                  className="max-h-[65vh] max-w-full rounded-xl object-contain"
                />
              ) : info.category === 'video' && streamUrl ? (
                <video
                  src={streamUrl}
                  controls
                  className="w-full max-h-[65vh] rounded-xl bg-black"
                />
              ) : info.category === 'audio' && streamUrl ? (
                <div className="w-full max-w-md py-10 space-y-4">
                  <audio src={streamUrl} controls className="w-full" />
                </div>
              ) : info.mimeType === 'application/pdf' && streamUrl ? (
                <iframe
                  title={info.fileName}
                  src={streamUrl}
                  className="w-full h-[65vh] rounded-xl border-0"
                />
              ) : isTextPreviewable(info.mimeType, info.fileName) && textContent !== null ? (
                <pre className="w-full max-h-[60vh] overflow-auto p-4 text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 rounded-xl whitespace-pre-wrap">
                  {textContent}
                </pre>
              ) : (
                <div className="py-16 text-center space-y-3">
                  <CloudDownload className="w-10 h-10 text-slate-400 mx-auto" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    {t.noPreviewTitle}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t.noPreviewDesc}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
