import { useCallback, useEffect, useState } from 'react';
import { useAutoRefresh } from '../../lib/useAutoRefresh';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Info, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  DateRangeToolbar,
  buildDateQuery,
  formatUsd,
  type MonitoringDateFilterState,
} from './monitoringTypes';

/* ---------------- Upload / Download / Growth / API Charts ---------------- */

interface ChartsResponse {
  range: { preset: string; label: string; startDay: string; endDay: string };
  series: Array<{
    date: string;
    shortDate: string;
    uploads: number;
    downloads: number;
    driveUploads: number;
    driveDownloads: number;
    uploadTrafficMb: number;
    downloadTrafficMb: number;
    storageUsedGb: number;
    storageGrowthMb: number;
    apiRequests: number;
    apiFailed: number;
    r2ClassAOps: number;
    r2ClassBOps: number;
  }>;
}

export function TrafficChartsView({
  authHeaders,
  dateFilter,
  onDateFilterChange,
  onAuthError,
}: {
  authHeaders: () => Promise<Record<string, string>>;
  dateFilter: MonitoringDateFilterState;
  onDateFilterChange: (next: MonitoringDateFilterState) => void;
  onAuthError: () => void;
}) {
  const [data, setData] = useState<ChartsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/monitoring/charts?${buildDateQuery(dateFilter)}`, {
        headers,
      });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to load charts');
      setData((await resp.json()) as ChartsResponse);
    } catch {
      setError('Could not load upload/download analytics.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, dateFilter, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep this panel live: re-fetch on an interval while it is open.
  useAutoRefresh(() => void load());

  const series = data?.series || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
            Upload & Download Analytics
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Interactive daily trends for file transfers, bandwidth volume, storage growth, and API traffic.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangeToolbar value={dateFilter} onChange={onDateFilterChange} />
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-20 flex items-center justify-center">
          <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* 1. Daily Uploads vs Downloads */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
              Daily Uploads vs Downloads (Count)
            </h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="shortDate" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="uploads" name="Uploads" fill="#2563eb" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="downloads" name="Downloads" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 2. Upload / Download Traffic (MB) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
              Transfer Traffic Over Time (MB)
            </h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="shortDate" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Area
                    type="monotone"
                    dataKey="uploadTrafficMb"
                    name="Upload (MB)"
                    stroke="#2563eb"
                    fill="#2563eb"
                    fillOpacity={0.18}
                  />
                  <Area
                    type="monotone"
                    dataKey="downloadTrafficMb"
                    name="Download (MB)"
                    stroke="#0d9488"
                    fill="#0d9488"
                    fillOpacity={0.16}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 3. Storage Growth */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
              Storage Footprint Over Time (GB)
            </h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="shortDate" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Line
                    type="monotone"
                    dataKey="storageUsedGb"
                    name="Total Storage (GB)"
                    stroke="#6366f1"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 4. API Request Trends */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
              API Request Trends
            </h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="shortDate" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="apiRequests" name="API Requests" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                  <Line type="monotone" dataKey="apiFailed" name="Failed Requests" stroke="#e11d48" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Revenue & Profit Analytics ---------------- */

interface RevenueResponse {
  range: { preset: string; label: string; startDay: string; endDay: string };
  summary: {
    actualCashRevenueUsd: number;
    normalizedRevenueUsd: number;
    paidOrdersCount: number;
    estimatedR2CostUsd: number;
    estimatedTotalCostUsd: number;
    estimatedProfitUsd: number;
    profitMarginPct: number;
    providerBilledR2Usd: number | null;
    providerBilledSource: string;
  };
  costComponents: {
    r2Storage: number;
    r2Operations: number;
    hosting: number;
    database: number;
    paymentFees: number;
    otherFixed: number;
    customExpenses: number;
  };
  expenses: Array<{
    id: string;
    monthKey: string;
    category: string;
    description: string;
    amountUsd: number;
    createdBy: string;
    createdAt: string;
  }>;
  monthlyTrend: Array<{
    month: string;
    actualRevenueUsd: number;
    estimatedR2CostUsd: number;
    estimatedTotalCostUsd: number;
    estimatedProfitUsd: number;
    providerBilledUsd: number | null;
  }>;
  disclaimer: string;
}

export function RevenueProfitView({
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
  const [data, setData] = useState<RevenueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const defaultMonth = new Date().toISOString().slice(0, 7);
  const [monthKey, setMonthKey] = useState(defaultMonth);
  const [category, setCategory] = useState('hosting');
  const [description, setDescription] = useState('');
  const [amountUsd, setAmountUsd] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/monitoring/revenue?${buildDateQuery(dateFilter)}`, {
        headers,
      });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to load revenue analytics');
      setData((await resp.json()) as RevenueResponse);
    } catch {
      setError('Could not load revenue & profit metrics.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, dateFilter, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep this panel live: re-fetch on an interval while it is open.
  useAutoRefresh(() => void load());

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amountUsd);
    if (!Number.isFinite(num) || num < 0) return;
    setSaving(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/monitoring/expenses', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthKey, category, description, amountUsd: num }),
      });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to add expense');
      setDescription('');
      setAmountUsd('');
      onToast('Infrastructure expense recorded.');
      await load();
    } catch {
      onToast('Could not save expense.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/monitoring/expenses/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
      });
      if (resp.ok) {
        onToast('Expense removed.');
        await load();
      }
    } catch {
      onToast('Could not remove expense.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
            Revenue & Profit Analytics
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Compare actual Payoza subscription revenue against estimated infrastructure costs and profit margins.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangeToolbar value={dateFilter} onChange={onDateFilterChange} />
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {data?.disclaimer && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1321] p-3.5 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <span>{data.disclaimer}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-20 flex items-center justify-center">
          <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
              <p className="text-[11px] text-slate-500">Actual Revenue (Cash)</p>
              <p className="text-xl font-semibold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                {formatUsd(data.summary.actualCashRevenueUsd)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                {data.summary.paidOrdersCount} paid orders
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
              <p className="text-[11px] text-slate-500">Normalized Revenue</p>
              <p className="text-xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatUsd(data.summary.normalizedRevenueUsd)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">Prorated active plans</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
              <p className="text-[11px] text-slate-500">Estimated Total Cost</p>
              <p className="text-xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatUsd(data.summary.estimatedTotalCostUsd)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                R2 est: {formatUsd(data.summary.estimatedR2CostUsd)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
              <p className="text-[11px] text-slate-500">Estimated Profit</p>
              <p
                className={`text-xl font-semibold mt-1 tabular-nums ${
                  data.summary.estimatedProfitUsd >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatUsd(data.summary.estimatedProfitUsd)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                Margin: {data.summary.profitMarginPct.toFixed(1)}%
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
              <p className="text-[11px] text-slate-500">Provider-Billed R2</p>
              <p className="text-xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {data.summary.providerBilledR2Usd !== null
                  ? formatUsd(data.summary.providerBilledR2Usd)
                  : 'Unreconciled'}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {data.summary.providerBilledSource === 'reconciled' ||
                data.summary.providerBilledSource === 'provider_actual'
                  ? 'Invoice verified'
                  : 'Enter in Cloudflare R2'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* 6-month chart */}
            <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
                6-Month Actual Revenue vs Estimated Infrastructure Cost
              </h3>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={data.monthlyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                        color: '#f8fafc',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="actualRevenueUsd" name="Actual Revenue ($)" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="estimatedTotalCostUsd" name="Est. Total Cost ($)" fill="#64748b" radius={[4, 4, 0, 0]} />
                    <Line type="monotone" dataKey="estimatedProfitUsd" name="Est. Profit ($)" stroke="#2563eb" strokeWidth={2} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Cost breakdown */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Estimated Cost Components
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {[
                  { label: 'R2 Storage', value: data.costComponents.r2Storage },
                  { label: 'R2 Operations (Class A + B)', value: data.costComponents.r2Operations },
                  { label: 'Hosting', value: data.costComponents.hosting },
                  { label: 'Database', value: data.costComponents.database },
                  { label: 'Payment Gateway Fees', value: data.costComponents.paymentFees },
                  { label: 'Other Fixed Expenses', value: data.costComponents.otherFixed },
                  { label: 'Custom Monthly Expenses', value: data.costComponents.customExpenses },
                ].map((c) => (
                  <div key={c.label} className="py-2 flex items-center justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">{c.label}</span>
                    <span className="font-medium text-slate-900 dark:text-white">{formatUsd(c.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Custom monthly expenses */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Additional Monthly Infrastructure Expenses
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Record one-off or recurring monthly costs (CDN, domain, email, monitoring, etc.) included in estimated profit.
              </p>
            </div>

            <form
              onSubmit={(e) => void handleAddExpense(e)}
              className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-5 gap-2.5"
            >
              <input
                type="month"
                value={monthKey}
                onChange={(e) => setMonthKey(e.target.value)}
                required
                aria-label="Expense month"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="Expense category"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                <option value="hosting">Hosting</option>
                <option value="database">Database</option>
                <option value="cdn">CDN</option>
                <option value="domain">Domain</option>
                <option value="email">Email</option>
                <option value="monitoring">Monitoring</option>
                <option value="other">Other</option>
              </select>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Description (e.g. Render Standard)"
                required
                className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={amountUsd}
                  onChange={(e) => setAmountUsd(e.target.value)}
                  placeholder="USD"
                  required
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </form>

            {data.expenses.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No custom infrastructure expenses recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {data.expenses.map((exp) => (
                  <div key={exp.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div>
                      <span className="font-medium text-slate-900 dark:text-white">{exp.description}</span>
                      <div className="text-[11px] text-slate-500 capitalize">
                        {exp.category} · {exp.monthKey} · added by {exp.createdBy}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                        ${exp.amountUsd.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteExpense(exp.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        aria-label="Delete expense"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
