import { useEffect, useRef, useState } from 'react';
import { Download, Eye, History, RotateCcw, Share2, Star, Trash2, Upload, X } from 'lucide-react';
import { getAuthToken } from '../lib/supabase';
import type { FileItem, FileVersion, FolderItem, Language } from '../lib/types';
import { formatBytes, formatDate } from '../lib/types';
import { getCategoryLabel, type Translations } from '../lib/i18n';
import { CategoryIconBadge, FolderIconBadge } from './FileIcon';

interface FileInspectorProps {
  file: FileItem | null;
  folder: FolderItem | null;
  locationName: string;
  streamToken?: string;
  t: Translations;
  lang: Language;
  onClose: () => void;
  onPreview?: (file: FileItem) => void;
  onDownload?: (file: FileItem) => void;
  onShare?: (file: FileItem) => void;
  onShareFolder?: (folder: FolderItem) => void;
  onToggleStar?: () => void;
  onTrash?: () => void;
  onToast?: (msg: string) => void;
}

export function FileInspector({
  file,
  folder,
  locationName,
  streamToken,
  t,
  lang,
  onClose,
  onPreview,
  onDownload,
  onShare,
  onShareFolder,
  onToggleStar,
  onTrash,
  onToast,
}: FileInspectorProps) {
  const [versions, setVersions] = useState<FileVersion[]>([]);
  const [versionToken, setVersionToken] = useState<string>('');
  const [versionBusy, setVersionBusy] = useState(false);
  const versionInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) {
      setVersions([]);
      setVersionToken('');
      return;
    }
    let cancelled = false;
    getAuthToken()
      .then((tok) =>
        fetch(`/api/files/${encodeURIComponent(file.storageKey)}/versions`, {
          headers: { Authorization: `Bearer ${tok}` },
        })
      )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setVersions(Array.isArray(data.versions) ? data.versions : []);
          setVersionToken(String(data.token || ''));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [file?.storageKey]);

  if (!file && !folder) return null;

  const isFile = Boolean(file);
  const title = file ? file.name : folder?.name || '';
  const thumbUrl =
    file && file.category === 'image' && streamToken
      ? `/api/files/${encodeURIComponent(file.storageKey)}/stream?token=${encodeURIComponent(streamToken)}`
      : null;

  const handleUploadVersion = async (newFile: File) => {
    if (!file || versionBusy) return;
    setVersionBusy(true);
    try {
      const tok = await getAuthToken();
      const form = new FormData();
      form.append('file', newFile);
      form.append('note', newFile.name);
      const resp = await fetch(`/api/files/${encodeURIComponent(file.storageKey)}/versions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}` },
        body: form,
      });
      if (!resp.ok) throw new Error('Failed');
      const data = (await resp.json()) as { versions: FileVersion[] };
      setVersions(data.versions || []);
      onToast?.(t.toastVersionUploaded);
    } catch {
      onToast?.(t.toastErrorGeneric);
    } finally {
      setVersionBusy(false);
    }
  };

  const handleRestoreVersion = async (versionId: string) => {
    if (!file || versionBusy) return;
    setVersionBusy(true);
    try {
      const tok = await getAuthToken();
      const resp = await fetch(
        `/api/files/${encodeURIComponent(file.storageKey)}/versions/${encodeURIComponent(versionId)}/restore`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${tok}` },
        }
      );
      if (!resp.ok) throw new Error('Failed');
      const data = (await resp.json()) as { versions: FileVersion[] };
      setVersions(data.versions || []);
      onToast?.(t.toastVersionRestored);
    } catch {
      onToast?.(t.toastErrorGeneric);
    } finally {
      setVersionBusy(false);
    }
  };

  return (
    <aside className="w-76 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full overflow-y-auto">
      <div className="h-14 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <span className="text-sm font-semibold text-slate-900 dark:text-white">{t.inspectorTitle}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
          className="w-7 h-7 rounded-md flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-5 space-y-6">
        <div className="space-y-3">
          {thumbUrl ? (
            <div className="aspect-[16/10] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800">
              <img
                src={thumbUrl}
                alt={title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          ) : (
            <div className="aspect-[16/10] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 flex items-center justify-center">
              {file ? (
                <CategoryIconBadge category={file.category} size="lg" />
              ) : folder ? (
                <FolderIconBadge color={folder.color} size="lg" />
              ) : null}
            </div>
          )}
          <p className="text-sm font-semibold text-slate-900 dark:text-white break-words">{title}</p>
        </div>

        {/* Quick actions */}
        <div className="grid grid-cols-2 gap-2">
          {isFile && file && onPreview && (
            <button
              type="button"
              onClick={() => onPreview(file)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              {t.preview}
            </button>
          )}
          {isFile && file && onDownload && (
            <button
              type="button"
              onClick={() => onDownload(file)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {t.download}
            </button>
          )}
          {isFile && file && onShare && (
            <button
              type="button"
              onClick={() => onShare(file)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              {t.share}
            </button>
          )}
          {!isFile && folder && onShareFolder && (
            <button
              type="button"
              onClick={() => onShareFolder(folder)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              {t.share}
            </button>
          )}
          {onToggleStar && (
            <button
              type="button"
              onClick={onToggleStar}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <Star className="w-3.5 h-3.5" fill={(file?.isStarred || folder?.isStarred) ? 'currentColor' : 'none'} />
              {(file?.isStarred || folder?.isStarred) ? t.unstar : t.star}
            </button>
          )}
        </div>

        <dl className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div>
            <dt className="text-slate-500 dark:text-slate-400 mb-0.5">{t.colType}</dt>
            <dd className="text-slate-900 dark:text-slate-100 font-medium">
              {file ? getCategoryLabel(file.category, t) : t.folders}
            </dd>
          </div>
          {file && (
            <>
              <div>
                <dt className="text-slate-500 dark:text-slate-400 mb-0.5">{t.sizeLabel}</dt>
                <dd className="text-slate-900 dark:text-slate-100 font-medium tabular-nums">
                  {formatBytes(file.sizeBytes)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400 mb-0.5">{t.mimeLabel}</dt>
                <dd className="text-slate-700 dark:text-slate-300 font-mono break-all">{file.mimeType}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400 mb-0.5">{t.shareStatusLabel}</dt>
                <dd className="text-slate-900 dark:text-slate-100 font-medium">
                  {file.hasActiveShare ? t.sharedActive : t.notShared}
                </dd>
              </div>
            </>
          )}
          <div>
            <dt className="text-slate-500 dark:text-slate-400 mb-0.5">{t.locationLabel}</dt>
            <dd className="text-slate-900 dark:text-slate-100 font-medium truncate">{locationName}</dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400 mb-0.5">{t.createdLabel}</dt>
            <dd className="text-slate-900 dark:text-slate-100 tabular-nums">
              {formatDate(file?.createdAt || folder?.createdAt, lang)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400 mb-0.5">{t.modifiedLabel}</dt>
            <dd className="text-slate-900 dark:text-slate-100 tabular-nums">
              {formatDate(file?.updatedAt || folder?.updatedAt, lang)}
            </dd>
          </div>
        </dl>

        {/* Version History for Files */}
        {isFile && file && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" />
                {t.versionHistoryTitle}
              </span>
              <input
                ref={versionInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) void handleUploadVersion(chosen);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={versionBusy}
                onClick={() => versionInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3 h-3" />
                {t.uploadNewVersion}
              </button>
            </div>

            {versions.length === 0 ? (
              <p className="text-[11px] text-slate-400">{t.noVersions}</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {versions.map((ver) => (
                  <div
                    key={ver.versionId}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        v{ver.versionNumber} · {formatBytes(ver.sizeBytes)}
                      </span>
                      <div className="flex items-center gap-1">
                        {versionToken && (
                          <a
                            href={`/api/files/${encodeURIComponent(file.storageKey)}/versions/${encodeURIComponent(ver.versionId)}/download?token=${encodeURIComponent(versionToken)}`}
                            className="p-1 text-slate-500 hover:text-blue-600"
                            title={t.download}
                          >
                            <Download className="w-3 h-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          disabled={versionBusy}
                          onClick={() => void handleRestoreVersion(ver.versionId)}
                          className="p-1 text-slate-500 hover:text-emerald-600 cursor-pointer"
                          title={t.restoreVersion}
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[10px] text-slate-400 tabular-nums">
                      {formatDate(ver.createdAt, lang)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {onTrash && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onTrash}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {(file?.isTrashed || folder?.isTrashed) ? t.deleteForever : t.moveToTrash}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
