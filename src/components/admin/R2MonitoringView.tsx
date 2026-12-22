import { useCallback, useEffect, useState } from 'react';
import { useAutoRefresh } from '../../lib/useAutoRefresh';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Loader2, RefreshCw, Save } from 'lucide-react';
import {
  DateRangeToolbar,
  buildDateQuery,
  formatCompactNumber,
  formatStorageGb,
  formatUsd,
  type MonitoringDateFilterState,
} from './monitoringTypes';

interface R2MonitoringData {
  range: { preset: string; label: string; startDay: string; endDay: string; periodDays: number };
  r2Status: { enabled: boolean; bucket: string | null; accountIdMasked: string | null };
  cloudflareTokenConfigured: boolean;
  providerMetrics: {
    available: boolean;
    source: string;
    reason?: string;
    storage?: { payloadSizeBytes: number; metadataSizeBytes: number; objectCount: number; averageGb: number };
    operations?: { classA: number; classB: number; total: number; byAction: Record<string, number> };
  };
  appTracked: {
    r2ObjectCount: number;
    totalR2Bytes: number;
    totalR2Gb: number;
    averageStorageBytes: number;
    averageStorageGb: number;
    dailyStorageGrowthBytes: number;
    classAOps: number;
    classBOps: number;
    deleteOps: number;
    failedOps: number;
    systemBackgroundOps: number;
    uploadTrafficBytes: number;
    downloadTrafficBytes: number;
    totalRequests: number;
    actionBreakdown: Record<string, { class: string; count: number; failed: number }>;
  };
  pricingAssumptions: {
    r2StoragePricePerGbMonth: number;
    r2ClassAPricePerMillion: number;
    r2ClassBPricePerMillion: number;
    r2EgressPricePerGb: number;
    freeStorageGbMonth: number;
    freeClassAOpsMonthly: number;
    freeClassBOpsMonthly: number;
  };
  costBreakdown: {
    totalStorageGb: number;
    freeStorageGbApplied: number;
    billableStorageGb: number;
    storageCostUsd: number;
    totalClassAOps: number;
    freeClassAOpsApplied: number;
    billableClassAOps: number;
    classACostUsd: number;
    totalClassBOps: number;
    freeClassBOpsApplied: number;
    billableClassBOps: number;
    classBCostUsd: number;
    totalOperationsCostUsd: number;
    totalR2CostUsd: number;
  };
  snapshots: Array<{
    monthKey: string;
    source: string;
    appEstimatedStorageGb: number;
    appEstimatedClassAOps: number;
    appEstimatedClassBOps: number;
    appEstimatedR2CostUsd: number;
    providerBilledTotalUsd: number | null;
    invoiceRef: string;
    reconciledAt: string | null;
  }>;
  series: Array<{
    dayKey: string;
    storageGb: number;
    growthMb: number;
    classAOps: number;
    classBOps: number;
    failedOps: number;
  }>;
}

export function R2MonitoringView({
  authHeaders,
  dateFilter,
  onDateFilterChange,
  onAuthError,
  onToast,
}: {
  authHeaders: () => Promise<Record<string, string>>;
  dateFilter: MonitoringDateFilterState;
  onDateFilterChange: (next: MonitoringDateFilterState) => void;
  onAuthError: () => void;
  onToast: (msg: string) => void;
}) {
  const [data, setData] = useState<R2MonitoringData | null>(null);
  const [loading, setLoading] = useState(true);
  const [reconciling, setReconciling] = useState(false);
  const [monthKey, setMonthKey] = useState(() => new Date().toISOString().slice(0, 7));
  const [billedTotal, setBilledTotal] = useState('');
  const [billedStorageGb, setBilledStorageGb] = useState('');
  const [invoiceRef, setInvoiceRef] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/monitoring/r2?${buildDateQuery(dateFilter)}`, { headers });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (resp.ok) setData((await resp.json()) as R2MonitoringData);
    } finally {
      setLoading(false);
    }
  }, [authHeaders, dateFilter, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep this panel live: re-fetch on an interval while it is open.
  useAutoRefresh(() => void load());

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    const total = Number(billedTotal);
    if (!Number.isFinite(total) || total < 0) return;
    setReconciling(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/monitoring/r2/reconcile', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          monthKey,
          providerBilledTotalUsd: total,
          providerBilledStorageGb: billedStorageGb ? Number(billedStorageGb) : undefined,
          invoiceRef,
          notes,
        }),
      });
      if (resp.ok) {
        onToast('Cloudflare R2 invoice snapshot reconciled');
        setBilledTotal('');
        setBilledStorageGb('');
        setInvoiceRef('');
        setNotes('');
        void load();
      } else {
        onToast('Could not save reconciliation snapshot');
      }
    } finally {
      setReconciling(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Cloudflare R2 Cost Monitoring
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Billable Class A / Class B SDK operations separated from application events, plus Cloudflare API reconciliation
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangeToolbar value={dateFilter} onChange={onDateFilterChange} />
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="py-16 flex items-center justify-center text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin mr-2" />
          <span className="text-sm">Loading Cloudflare R2 telemetry...</span>
        </div>
      ) : data ? (
        <>
          {/* Provider API status notice */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <p className="font-semibold text-slate-900 dark:text-white">
                Data Source ·{' '}
                {data.providerMetrics.available
                  ? 'Actual Provider Data (Cloudflare GraphQL API)'
                  : 'Application-Tracked R2 SDK Telemetry'}
              </p>
              <p className="text-slate-500 dark:text-slate-400">
                {data.providerMetrics.available
                  ? `Connected to bucket ${data.r2Status.bucket || 'account-wide'} · Provider storage: ${formatStorageGb(data.providerMetrics.storage?.payloadSizeBytes || 0)} · Class A: ${formatCompactNumber(data.providerMetrics.operations?.classA || 0)} · Class B: ${formatCompactNumber(data.providerMetrics.operations?.classB || 0)}`
                  : data.providerMetrics.reason ||
                    'Set CLOUDFLARE_API_TOKEN (read-only Account Analytics) to pull actual provider metrics.'}
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {data.r2Status.enabled ? `Bucket: ${data.r2Status.bucket}` : 'Local Disk Fallback'}
            </span>
          </div>

          {/* Storage & Ops Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total R2 Stored', value: formatStorageGb(data.appTracked.totalR2Bytes), sub: `${data.appTracked.r2ObjectCount} objects · Avg ${data.appTracked.averageStorageGb.toFixed(3)} GB` },
              { label: 'Class A Operations', value: formatCompactNumber(data.appTracked.classAOps), sub: `Billable: ${formatCompactNumber(data.costBreakdown.billableClassAOps)} · ${formatUsd(data.costBreakdown.classACostUsd)}` },
              { label: 'Class B Operations', value: formatCompactNumber(data.appTracked.classBOps), sub: `Billable: ${formatCompactNumber(data.costBreakdown.billableClassBOps)} · ${formatUsd(data.costBreakdown.classBCostUsd)}` },
              { label: 'Total Est. R2 Cost', value: formatUsd(data.costBreakdown.totalR2CostUsd), sub: `Failed ops: ${data.appTracked.failedOps} · System ops: ${data.appTracked.systemBackgroundOps}` },
            ].map((c) => (
              <div key={c.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">{c.label}</p>
                <p className="text-xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">{c.value}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">{c.sub}</p>
              </div>
            ))}
          </div>

          {/* Chart: Daily Class A vs Class B Operations */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Billable R2 SDK Operations by Day
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Class A (${data.pricingAssumptions.r2ClassAPricePerMillion}/M) · Class B (${data.pricingAssumptions.r2ClassBPricePerMillion}/M)
              </span>
            </div>
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                  <XAxis dataKey="dayKey" tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={(v: string) => v.slice(5)} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #334155',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="classAOps" name="Class A (PUT/COPY/LIST)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="classBOps" name="Class B (GET/HEAD)" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Action Breakdown Table + Billing Reconciliation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  R2 Operations Breakdown
                </h3>
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left px-5 py-2.5 font-medium">Operation</th>
                    <th className="text-left px-3 py-2.5 font-medium">Billing Class</th>
                    <th className="text-right px-3 py-2.5 font-medium">Count</th>
                    <th className="text-right px-5 py-2.5 font-medium">Failed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {Object.entries(data.appTracked.actionBreakdown).map(([action, row]) => (
                    <tr key={action} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                      <td className="px-5 py-2.5 font-mono text-slate-900 dark:text-white">{action}</td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{row.class}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 dark:text-white">{row.count.toLocaleString()}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-rose-600 dark:text-rose-400">{row.failed.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form
              onSubmit={(e) => void handleReconcile(e)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Reconcile Actual Cloudflare Invoice
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Record the provider-billed monthly total to compare against estimated usage.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Month (YYYY-MM)</label>
                  <input
                    type="month"
                    value={monthKey}
                    onChange={(e) => setMonthKey(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Billed Total (USD)</label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0"
                    value={billedTotal}
                    onChange={(e) => setBilledTotal(e.target.value)}
                    required
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Billed Storage (GB)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={billedStorageGb}
                    onChange={(e) => setBilledStorageGb(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Invoice Reference</label>
                  <input
                    type="text"
                    value={invoiceRef}
                    onChange={(e) => setInvoiceRef(e.target.value)}
                    placeholder="CF-INV-..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={reconciling}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
              >
                {reconciling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Reconciled Snapshot</span>
              </button>
            </form>
          </div>

          {/* Monthly Snapshots History */}
          {data.snapshots.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-x-auto">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Monthly Billing Snapshots
                </h3>
              </div>
              <table className="w-full text-xs min-w-[640px]">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left px-5 py-2.5 font-medium">Month</th>
                    <th className="text-left px-3 py-2.5 font-medium">Source</th>
                    <th className="text-right px-3 py-2.5 font-medium">Est. Storage</th>
                    <th className="text-right px-3 py-2.5 font-medium">Est. R2 Cost</th>
                    <th className="text-right px-3 py-2.5 font-medium">Provider Billed</th>
                    <th className="text-left px-5 py-2.5 font-medium">Invoice Ref</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {data.snapshots.map((s) => (
                    <tr key={s.monthKey}>
                      <td className="px-5 py-2.5 font-mono text-slate-900 dark:text-white">{s.monthKey}</td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{s.source.replace(/_/g, ' ')}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-900 dark:text-white">{s.appEstimatedStorageGb.toFixed(3)} GB</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-mono text-slate-900 dark:text-white">{formatUsd(s.appEstimatedR2CostUsd)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-mono text-emerald-600 dark:text-emerald-400">
                        {s.providerBilledTotalUsd !== null ? formatUsd(s.providerBilledTotalUsd) : '—'}
                      </td>
                      <td className="px-5 py-2.5 font-mono text-slate-500 dark:text-slate-400">{s.invoiceRef || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
