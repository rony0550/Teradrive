import { useEffect, useState } from 'react';
import { Folder, Link2, X } from 'lucide-react';
import type { FolderColor, FolderItem } from '../lib/types';
import { getFolderColorStyle } from '../lib/types';
import type { Translations } from '../lib/i18n';

const FOLDER_COLORS: FolderColor[] = ['blue', 'emerald', 'amber', 'rose', 'indigo', 'slate'];

function ModalFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden animate-td-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

export function NewFolderDialog({
  t,
  onClose,
  onSubmit,
}: {
  t: Translations;
  onClose: () => void;
  onSubmit: (name: string, color: FolderColor) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<FolderColor>('blue');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onSubmit(trimmed.slice(0, 180), color);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame title={t.newFolder} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
            {t.folderNameLabel}
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={180}
            autoFocus
            placeholder={t.newFolder}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
          />
        </div>

        <div>
          <span className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2.5">
            {t.folderColorLabel}
          </span>
          <div className="flex items-center gap-3">
            {FOLDER_COLORS.map((c) => {
              const st = getFolderColorStyle(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={c}
                  className={`w-7 h-7 rounded-full ${st.swatch} transition-transform cursor-pointer ${
                    color === c ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-slate-900 scale-110' : 'opacity-80 hover:opacity-100'
                  }`}
                />
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            {t.cancel}
          </button>
          <button
            type="submit"
            disabled={!name.trim() || busy}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            {t.create}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function RenameDialog({
  t,
  currentName,
  onClose,
  onSubmit,
}: {
  t: Translations;
  currentName: string;
  onClose: () => void;
  onSubmit: (newName: string) => Promise<void>;
}) {
  const [name, setName] = useState(currentName);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onSubmit(trimmed.slice(0, 220));
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame title={t.rename} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-5">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={220}
          autoFocus
          className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
        />
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            {t.cancel}
          </button>
          <button
            type="submit"
            disabled={!name.trim() || name.trim() === currentName || busy}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            {t.save}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function MoveDialog({
  t,
  folders,
  excludedIds,
  currentParentId,
  onClose,
  onSubmit,
}: {
  t: Translations;
  folders: FolderItem[];
  excludedIds: Set<string>;
  currentParentId: string;
  onClose: () => void;
  onSubmit: (targetFolderId: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState(currentParentId);
  const [busy, setBusy] = useState(false);

  const available = folders.filter((f) => !f.isTrashed && !excludedIds.has(f.id));

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onSubmit(selected);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame title={t.move} onClose={onClose}>
      <div className="space-y-4">
        <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800/80">
          <button
            type="button"
            onClick={() => setSelected('root')}
            className={`w-full flex items-center gap-3 px-4 py-3 text-left text-sm transition-colors cursor-pointer ${
              selected === 'root'
                ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-medium'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-800 dark:text-slate-200'
            }`}
          >
            <Folder className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.rootFolder}</span>
          </button>
          {available.map((folder) => {
            const st = getFolderColorStyle(folder.color);
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => setSelected(folder.id)}
                className={`w-full flex items-center gap-3 px-4 py-3 text-left text-sm transition-colors cursor-pointer ${
                  selected === folder.id
                    ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-medium'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-800 dark:text-slate-200'
                }`}
              >
                <Folder className={`w-4 h-4 shrink-0 ${st.icon}`} fill="currentColor" fillOpacity={0.22} />
                <span className="truncate">{folder.name}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            {t.moveHere}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function RemoteUploadDialog({
  t,
  onClose,
  onSubmit,
}: {
  t: Translations;
  onClose: () => void;
  onSubmit: (url: string, name: string) => Promise<void>;
}) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed || busy) return;
    setError(null);
    setBusy(true);
    try {
      await onSubmit(trimmed, name.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.toastErrorGeneric);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame title={t.remoteUpload} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          {t.remoteUploadHelp}
        </p>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            {t.remoteUrlLabel}
          </label>
          <div className="relative">
            <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={t.remoteUrlPlaceholder}
              className="w-full pl-9 pr-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            {t.remoteNameLabel}
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
            placeholder={t.remoteNamePlaceholder}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
          />
        </div>

        {error && (
          <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            {t.cancel}
          </button>
          <button
            type="submit"
            disabled={!url.trim() || busy}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            {busy ? t.uploading + '...' : t.remoteUploadSubmit}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = true,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame title={title} onClose={onClose}>
      <div className="space-y-5">
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{description}</p>
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className={`px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors disabled:opacity-50 cursor-pointer ${
              destructive ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}
