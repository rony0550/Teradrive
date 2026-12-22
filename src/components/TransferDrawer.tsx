import { useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Loader2, X } from 'lucide-react';
import type { UploadTask } from '../lib/types';
import { formatBytes } from '../lib/types';
import type { Translations } from '../lib/i18n';

export function TransferDrawer({
  tasks,
  t,
  onDismissAll,
  onRemoveTask,
}: {
  tasks: UploadTask[];
  t: Translations;
  onDismissAll: () => void;
  onRemoveTask: (id: string) => void;
}) {
  const [minimized, setMinimized] = useState(false);

  if (tasks.length === 0) return null;

  const activeCount = tasks.filter((x) => x.status === 'uploading' || x.status === 'saving').length;

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[330px] max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg overflow-hidden animate-td-in">
      <div className="flex items-center justify-between px-4 py-3 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800">
        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
          {t.transfersTitle}{' '}
          <span className="text-slate-500 dark:text-slate-400 font-normal tabular-nums">
            ({activeCount > 0 ? `${activeCount}/${tasks.length}` : tasks.length})
          </span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setMinimized((v) => !v)}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
            aria-label="Toggle"
          >
            {minimized ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onDismissAll}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
            aria-label={t.dismissAll}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {tasks.map((task) => (
            <div key={task.id} className="px-4 py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                  {task.fileName}
                </p>
                <div className="flex items-center gap-1.5 shrink-0">
                  {task.status === 'uploading' || task.status === 'saving' ? (
                    <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin" />
                  ) : task.status === 'done' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveTask(task.id)}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    aria-label="Remove"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {(task.status === 'uploading' || task.status === 'saving') && (
                <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-all duration-150"
                    style={{ width: `${Math.max(4, task.progress)}%` }}
                  />
                </div>
              )}

              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span>{formatBytes(task.sizeBytes)}</span>
                <span>
                  {task.status === 'uploading' && `${t.uploading} · ${task.progress}%`}
                  {task.status === 'saving' && t.savingMeta}
                  {task.status === 'done' && t.completed}
                  {task.status === 'error' && (task.error || t.failed)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
