/**
 * <TeraDriveMediaManager /> — a drop-in media library for a website builder.
 * ---------------------------------------------------------------------------
 * Drag-and-drop upload, a thumbnail gallery, copy-CDN-URL, delete and a live
 * quota bar — all backed by the TeraDrive external storage API.
 *
 * Quick use:
 *   <TeraDriveMediaManager apiKey={user.teradriveKey} folder={`project-${project.id}`} />
 *
 * Styling uses Tailwind CSS utility classes (dark-mode aware). Requires React 18+.
 * If your app does not use Tailwind, delete the `className` strings — the logic is
 * framework-agnostic.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TeraDriveClient,
  TeraDriveError,
  type TeraDriveFile,
  type TeraDriveQuota,
} from './teradrive';

export interface TeraDriveMediaManagerProps {
  /** The end-user's API key ("td_live_..."), fetched from your backend. */
  apiKey: string;
  /** TeraDrive origin, e.g. "https://teradrive.example.com". */
  baseUrl?: string;
  /** Logical folder/project tag every upload is grouped under. */
  folder?: string;
  /** Optional file-type filter, e.g. "image/*,video/*". */
  accept?: string;
  /** Heading shown above the dropzone. */
  title?: string;
  /** Allow deleting files (the key must include the "delete" scope). */
  allowDelete?: boolean;
  /** Called after each successful upload so the parent can persist the URL. */
  onUploaded?: (file: TeraDriveFile) => void;
  className?: string;
}

interface UploadTask {
  id: string;
  name: string;
  percent: number;
  error: string | null;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function smallIcon(path: string) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}

const ICON = {
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14',
  check: 'M20 6L9 17l-5-5',
};

export function TeraDriveMediaManager({
  apiKey,
  baseUrl,
  folder = 'default',
  accept,
  title = 'Project media',
  allowDelete = true,
  onUploaded,
  className = '',
}: TeraDriveMediaManagerProps) {
  const client = useMemo(() => new TeraDriveClient({ baseUrl, apiKey }), [baseUrl, apiKey]);
  const inputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<TeraDriveFile[]>([]);
  const [quota, setQuota] = useState<TeraDriveQuota | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, q] = await Promise.all([
        client.list({ folder, limit: 100 }),
        client.quota().catch(() => null),
      ]);
      setFiles(list);
      if (q) setQuota(q);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load media');
    } finally {
      setLoading(false);
    }
  }, [client, folder]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleFiles = useCallback(
    async (picked: FileList | File[]) => {
      const list = Array.from(picked);
      if (list.length === 0) return;
      setError(null);

      for (const file of list) {
        const taskId = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
        setUploads((prev) => [...prev, { id: taskId, name: file.name, percent: 0, error: null }]);
        try {
          const record = await client.upload(file, {
            folder,
            public: true,
            onProgress: (percent) =>
              setUploads((prev) => prev.map((t) => (t.id === taskId ? { ...t, percent } : t))),
          });
          setFiles((prev) => [record, ...prev]);
          onUploaded?.(record);
        } catch (err) {
          const message = err instanceof TeraDriveError ? err.message : 'Upload failed';
          setUploads((prev) => prev.map((t) => (t.id === taskId ? { ...t, error: message } : t)));
        } finally {
          // Drop the task a moment after it settles so the bar does not linger.
          setTimeout(() => setUploads((prev) => prev.filter((t) => t.id !== taskId)), 1200);
        }
      }
      void client.quota().then(setQuota).catch(() => undefined);
    },
    [client, folder, onUploaded]
  );

  const handleDelete = useCallback(
    async (file: TeraDriveFile) => {
      try {
        await client.remove(file.id);
        setFiles((prev) => prev.filter((f) => f.id !== file.id));
        void client.quota().then(setQuota).catch(() => undefined);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Delete failed');
      }
    },
    [client]
  );

  const copyUrl = useCallback(async (file: TeraDriveFile) => {
    const url = file.cdnUrl || file.streamUrl;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(file.id);
      setTimeout(() => setCopiedId((cur) => (cur === file.id ? null : cur)), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }, []);

  const usedPct = quota && quota.quotaBytes > 0 ? Math.min(100, (quota.usedBytes / quota.quotaBytes) * 100) : 0;

  return (
    <div className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h3>
        {quota && (
          <div className="min-w-[180px]">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>{formatBytes(quota.usedBytes)} used</span>
              <span>{formatBytes(quota.remainingBytes)} free</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${Math.max(quota.usedBytes > 0 ? 3 : 0, usedPct)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          void handleFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        className={`mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
          dragActive
            ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10'
            : 'border-slate-200 dark:border-slate-700 hover:border-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
        }`}
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-white">
          {smallIcon(ICON.upload)}
        </span>
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
          Drag &amp; drop files here, or click to browse
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Images, videos, audio, PDFs, ZIPs and code — up to your plan limit.
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={accept}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {/* Upload progress */}
      {uploads.length > 0 && (
        <div className="mt-3 space-y-2">
          {uploads.map((task) => (
            <div key={task.id} className="text-xs">
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                <span className="truncate">{task.name}</span>
                <span className={task.error ? 'text-rose-500' : ''}>
                  {task.error ? task.error : `${task.percent}%`}
                </span>
              </div>
              {!task.error && (
                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${task.percent}%` }} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {error && <p className="mt-3 text-xs text-rose-600 dark:text-rose-400">{error}</p>}

      {/* Gallery */}
      {loading ? (
        <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">Loading media…</p>
      ) : files.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">No media yet. Upload your first file.</p>
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {files.map((file) => {
            const url = file.cdnUrl || file.streamUrl;
            const isImage = file.category === 'image';
            const isVideo = file.category === 'video';
            return (
              <div
                key={file.id}
                className="group overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40"
              >
                <div className="relative flex h-28 items-center justify-center overflow-hidden bg-slate-100 dark:bg-slate-800">
                  {isImage ? (
                    <img src={url} alt={file.name} className="h-full w-full object-cover" loading="lazy" />
                  ) : isVideo ? (
                    <video src={url} className="h-full w-full object-cover" muted preload="metadata" />
                  ) : (
                    <span className="text-xs font-medium uppercase text-slate-500 dark:text-slate-400">
                      {file.category}
                    </span>
                  )}
                </div>
                <div className="p-2">
                  <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-200" title={file.name}>
                    {file.name}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">{formatBytes(file.sizeBytes)}</p>
                  <div className="mt-1.5 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void copyUrl(file)}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[10px] font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700"
                    >
                      {copiedId === file.id ? smallIcon(ICON.check) : smallIcon(ICON.copy)}
                      <span>{copiedId === file.id ? 'Copied' : 'URL'}</span>
                    </button>
                    {allowDelete && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(file)}
                        className="inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 p-1 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                        title="Delete file"
                      >
                        {smallIcon(ICON.trash)}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default TeraDriveMediaManager;
