export type DateRangePreset = 'today' | '7d' | '30d' | 'this_month' | 'last_month' | 'custom';

export interface MonitoringDateFilterState {
  preset: DateRangePreset;
  start: string;
  end: string;
}

export function buildDateQuery(filter: MonitoringDateFilterState): string {
  const params = new URLSearchParams();
  params.set('range', filter.preset);
  if (filter.preset === 'custom' && filter.start && filter.end) {
    params.set('start', filter.start);
    params.set('end', filter.end);
  }
  return params.toString();
}

export function formatUsd(val: number, digits = 4): string {
  const num = Number.isFinite(val) ? val : 0;
  const abs = Math.abs(num);
  if (abs >= 1) return `${num < 0 ? '-' : ''}$${abs.toFixed(2)}`;
  if (abs === 0) return '$0.00';
  return `${num < 0 ? '-' : ''}$${abs.toFixed(digits)}`;
}

export function formatCompactNumber(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return Math.round(val).toLocaleString();
}

export function formatStorageGb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.00 GB';
  const tb = bytes / (1024 * 1024 * 1024 * 1024);
  if (tb >= 1) return `${tb.toFixed(2)} TB`;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 0.01) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 0.01) return `${mb.toFixed(2)} MB`;
  const kb = bytes / 1024;
  return `${Math.max(0, kb).toFixed(1)} KB`;
}

export function DateRangeToolbar({
  value,
  onChange,
}: {
  value: MonitoringDateFilterState;
  onChange: (next: MonitoringDateFilterState) => void;
}) {
  const presets: Array<{ id: DateRangePreset; label: string }> = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: '7 Days' },
    { id: '30d', label: '30 Days' },
    { id: 'this_month', label: 'This Month' },
    { id: 'last_month', label: 'Last Month' },
    { id: 'custom', label: 'Custom' },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 overflow-x-auto">
        {presets.map((p) => {
          const active = value.preset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onChange({ ...value, preset: p.id })}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {value.preset === 'custom' && (
        <div className="flex items-center gap-1.5 text-xs">
          <input
            type="date"
            value={value.start}
            onChange={(e) => onChange({ ...value, start: e.target.value })}
            aria-label="Start date"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white tabular-nums"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={value.end}
            onChange={(e) => onChange({ ...value, end: e.target.value })}
            aria-label="End date"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white tabular-nums"
          />
        </div>
      )}
    </div>
  );
}
