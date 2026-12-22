import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  RotateCw,
  Share2,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { FileItem, Language } from '../lib/types';
import { formatBytes, formatDate, isTextPreviewable } from '../lib/types';
import type { Translations } from '../lib/i18n';
import { CategoryIconBadge } from './FileIcon';

interface FilePreviewModalProps {
  file: FileItem;
  files: FileItem[];
  streamToken: string | undefined;
  t: Translations;
  lang: Language;
  onClose: () => void;
  onSelectFile: (file: FileItem) => void;
  onDownload: (file: FileItem) => void;
  onShare: (file: FileItem) => void;
  onToggleStar: (file: FileItem) => void;
}

export function FilePreviewModal({
  file,
  files,
  streamToken,
  t,
  lang,
  onClose,
  onSelectFile,
  onDownload,
  onShare,
  onToggleStar,
}: FilePreviewModalProps) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textTruncated, setTextTruncated] = useState(false);
  const [textLoading, setTextLoading] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const currentIdx = files.findIndex((f) => f.id === file.id);
  const hasPrev = currentIdx > 0;
  const hasNext = currentIdx >= 0 && currentIdx < files.length - 1;

  const isImage = file.category === 'image';
  const isVideo = file.category === 'video';
  const isAudio = file.category === 'audio';
  const isPdf = file.mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const isText = isTextPreviewable(file.mimeType, file.name);

  const streamUrl = streamToken
    ? `/api/files/${encodeURIComponent(file.storageKey)}/stream?token=${encodeURIComponent(streamToken)}`
    : '';

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setImgFailed(false);
    setTextContent(null);
    setTextTruncated(false);
  }, [file.id]);

  useEffect(() => {
    if (!isText || !streamToken) return;
    let cancelled = false;
    setTextLoading(true);
    fetch(`/api/files/${encodeURIComponent(file.storageKey)}/text?token=${encodeURIComponent(streamToken)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Failed'))))
      .then((data) => {
        if (!cancelled) {
          setTextContent(String(data.text || ''));
          setTextTruncated(Boolean(data.truncated));
        }
      })
      .catch(() => {
        if (!cancelled) setTextContent(null);
      })
      .finally(() => {
        if (!cancelled) setTextLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [file.storageKey, isText, streamToken]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && hasPrev) onSelectFile(files[currentIdx - 1]);
      if (e.key === 'ArrowRight' && hasNext) onSelectFile(files[currentIdx + 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentIdx, files, hasNext, hasPrev, onClose, onSelectFile]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-sm flex flex-col">
      {/* Top Preview Bar */}
      <div className="h-16 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <p className="text-sm font-medium text-white truncate">{file.name}</p>
            <p className="text-xs text-slate-400 tabular-nums truncate">
              {formatBytes(file.sizeBytes)} · {formatDate(file.updatedAt, lang)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isImage && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Zoom out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs text-slate-300 tabular-nums w-11 text-center hidden sm:inline">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Zoom in"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Rotate"
              >
                <RotateCw className="w-4 h-4" />
              </button>
              <div className="w-px h-5 bg-white/15 mx-1 hidden sm:block" />
            </>
          )}

          <button
            type="button"
            onClick={() => onToggleStar(file)}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              file.isStarred ? 'text-amber-400 bg-white/10' : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
            aria-label={file.isStarred ? t.unstar : t.star}
          >
            <Star className="w-4 h-4" fill={file.isStarred ? 'currentColor' : 'none'} />
          </button>

          <button
            type="button"
            onClick={() => onShare(file)}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label={t.share}
          >
            <Share2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onDownload(file)}
            className="ml-1 inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.download}</span>
          </button>
        </div>
      </div>

      {/* Preview Stage */}
      <div className="relative flex-1 flex items-center justify-center overflow-hidden p-4 sm:p-8">
        {hasPrev && (
          <button
            type="button"
            onClick={() => onSelectFile(files[currentIdx - 1])}
            aria-label="Previous"
            className="absolute left-3 sm:left-5 z-10 w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center border border-white/15 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {hasNext && (
          <button
            type="button"
            onClick={() => onSelectFile(files[currentIdx + 1])}
            aria-label="Next"
            className="absolute right-3 sm:right-5 z-10 w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center border border-white/15 transition-colors cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}

        {!streamToken ? (
          <p className="text-sm text-slate-400">Loading preview...</p>
        ) : isImage && !imgFailed ? (
          <img
            src={streamUrl}
            alt={file.name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="max-h-full max-w-full object-contain rounded-lg transition-transform duration-150 select-none"
            style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
          />
        ) : isVideo ? (
          <div className="w-full max-w-4xl space-y-3">
            <video
              key={streamUrl}
              src={streamUrl}
              controls
              autoPlay
              ref={(el) => {
                if (el) el.playbackRate = playbackRate;
              }}
              className="w-full max-h-[70vh] rounded-xl bg-black border border-white/10"
            />
            <div className="flex items-center justify-end gap-2 text-xs text-slate-400">
              <span>Speed:</span>
              {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setPlaybackRate(rate)}
                  className={`px-2 py-1 rounded-md tabular-nums transition-colors cursor-pointer ${
                    playbackRate === rate ? 'bg-blue-600 text-white' : 'hover:bg-white/10 text-slate-300'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>
        ) : isAudio ? (
          <div className="w-full max-w-md bg-slate-900 border border-white/10 rounded-2xl p-8 text-center space-y-6">
            <div className="flex justify-center">
              <CategoryIconBadge category="audio" size="lg" />
            </div>
            <div>
              <p className="text-base font-medium text-white truncate">{file.name}</p>
              <p className="text-xs text-slate-400 mt-1 tabular-nums">{formatBytes(file.sizeBytes)}</p>
            </div>
            <audio key={streamUrl} src={streamUrl} controls className="w-full" />
          </div>
        ) : isPdf ? (
          <iframe
            title={file.name}
            src={streamUrl}
            className="w-full max-w-5xl h-[80vh] rounded-xl bg-white border border-white/10"
          />
        ) : isText ? (
          <div className="w-full max-w-4xl max-h-[78vh] bg-slate-900 border border-white/10 rounded-xl overflow-hidden flex flex-col">
            {textTruncated && (
              <div className="px-4 py-2 text-xs text-amber-300 bg-amber-500/10 border-b border-white/10">
                {t.truncatedNote}
              </div>
            )}
            <pre className="flex-1 overflow-auto p-6 text-xs sm:text-sm font-mono text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
              {textLoading ? '...' : textContent ?? t.noPreviewDesc}
            </pre>
          </div>
        ) : (
          <div className="max-w-sm text-center space-y-4 bg-slate-900/80 border border-white/10 rounded-2xl p-8">
            <div className="flex justify-center">
              <CategoryIconBadge category={file.category} size="lg" />
            </div>
            <h3 className="text-base font-semibold text-white">{t.noPreviewTitle}</h3>
            <p className="text-sm text-slate-400">{t.noPreviewDesc}</p>
            <button
              type="button"
              onClick={() => onDownload(file)}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {t.download}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
