import { useCallback, useEffect, useState } from 'react';
import { useAutoRefresh } from '../../lib/useAutoRefresh';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { formatBytes, formatDate } from '../../lib/types';
import {
  DateRangeToolbar,
  buildDateQuery,
  formatCompactNumber,
  formatStorageGb,
  type MonitoringDateFilterState,
} from './monitoringTypes';

/* ---------------- Cloud Drive Monitoring ---------------- */

interface DriveMonitoringResponse {
  range: { preset: string; label: string; startDay: string; endDay: string };
  summary: {
    uploads: number;
    downloads: number;
    deletes: number;
    previews: number;
    shares: number;
    uploadBytes: number;
    downloadBytes: number;
  };
  users: Array<{
    uid: string;
    email: string;
    displayName: string;
    planName: string;
    quotaBytes: number;
    usedBytes: number;
    usagePct: number;
    driveFiles: number;
    uploads: number;
    downloads: number;
    deletes: number;
    previews: number;
    shares: number;
    uploadBytes: number;
    downloadBytes: number;
    lifetimeUploads: number;
    lifetimeDownloads: number;
    lastActivityAt: string | null;
  }>;
}

export function DriveMonitoringView({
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
  const [data, setData] = useState<DriveMonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/monitoring/drive?${buildDateQuery(dateFilter)}`, {
        headers,
      });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to load drive metrics');
      setData((await resp.json()) as DriveMonitoringResponse);
    } catch {
      setError('Could not load Cloud Drive monitoring data.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, dateFilter, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep this panel live: re-fetch on an interval while it is open.
  useAutoRefresh(() => void load());

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
            Cloud Drive Monitoring
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Per-user Drive uploads, downloads, deletions, previews, shares, and storage quota utilization.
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

      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {[
            { label: 'Uploads', value: formatCompactNumber(data.summary.uploads) },
            { label: 'Downloads', value: formatCompactNumber(data.summary.downloads) },
            { label: 'Deletions', value: formatCompactNumber(data.summary.deletes) },
            { label: 'Previews', value: formatCompactNumber(data.summary.previews) },
            { label: 'Shares Created', value: formatCompactNumber(data.summary.shares) },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4"
            >
              <p className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</p>
              <p className="text-xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
        {loading && !data ? (
          <div className="py-16 flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
          </div>
        ) : !data || data.users.length === 0 ? (
          <div className="py-14 text-center text-xs text-slate-500">
            No Cloud Drive user activity recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-3 py-3 font-medium min-w-[210px]">Storage Consumption</th>
                  <th className="px-3 py-3 font-medium text-right">Files</th>
                  <th className="px-3 py-3 font-medium text-right">Up / Down</th>
                  <th className="px-3 py-3 font-medium text-right">Del / Prev / Share</th>
                  <th className="px-4 py-3 font-medium text-right">Last Active</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {data.users.map((u) => {
                  const pct = Math.min(100, Math.max(0, u.usagePct));
                  const barColor =
                    pct >= 95
                      ? 'bg-rose-500'
                      : pct >= 80
                      ? 'bg-amber-500'
                      : 'bg-blue-600 dark:bg-blue-500';
                  return (
                    <tr key={u.uid} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-white">{u.displayName}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {u.email} · {u.planName}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center justify-between text-[11px] tabular-nums mb-1">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {formatStorageGb(u.usedBytes)} / {formatStorageGb(u.quotaBytes)}
                          </span>
                          <span
                            className={
                              pct >= 95
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : pct >= 80
                                ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                : 'text-slate-500'
                            }
                          >
                            {u.usagePct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-800 dark:text-slate-200">
                        {u.driveFiles}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {u.uploads} / {u.downloads}
                        <div className="text-[10px] text-slate-400">
                          {formatBytes(u.uploadBytes)} / {formatBytes(u.downloadBytes)}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-600 dark:text-slate-400">
                        {u.deletes} / {u.previews} / {u.shares}
                      </td>
                      <td className="px-4 py-3 text-right text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                        {u.lastActivityAt ? formatDate(u.lastActivityAt) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------- S3 API Monitoring ---------------- */

interface S3ApiMonitoringResponse {
  range: { preset: string; label: string; startDay: string; endDay: string };
  summary: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    putOps: number;
    getOps: number;
    deleteOps: number;
    listOps: number;
    rateLimitViolations?: number;
    activeApiKeys: number;
    unusualCustomers: number;
  };
  byEndpoint?: Array<{ endpoint: string; requests: number; failed: number; rateLimited: number }>;
  buckets: Array<{ bucket: string; files: number; bytes: number; requests: number; owners: number }>;
  perCustomer: Array<{
    uid: string;
    email: string;
    displayName: string;
    activeKeys: number;
    apiFiles: number;
    requests: number;
    success: number;
    failed: number;
    failRatePct: number;
    putOps: number;
    getOps: number;
    deleteOps: number;
    listOps: number;
    unusual: boolean;
  }>;
  history: {
    pagination: { page: number; pageSize: number; total: number; totalPages: number };
    items: Array<{
      id: string;
      timestamp: string;
      ownerId: string | null;
      customerEmail: string;
      source: string;
      operationType: string;
      bucketTag: string;
      storageKey: string | null;
      apiKeyPrefix: string | null;
      bytes: number;
      statusCode: number;
      success: boolean;
      errorCode: string | null;
    }>;
  };
}

export function S3ApiMonitoringView({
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
  const [data, setData] = useState<S3ApiMonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [opFilter, setOpFilter] = useState('all');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const params = new URLSearchParams(buildDateQuery(dateFilter));
      if (search.trim()) params.set('q', search.trim());
      if (opFilter !== 'all') params.set('op', opFilter);
      params.set('page', String(page));
      params.set('pageSize', '25');
      const resp = await fetch(`/api/admin/monitoring/api?${params.toString()}`, { headers });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to load API monitoring');
      setData((await resp.json()) as S3ApiMonitoringResponse);
    } catch {
      setError('Could not load S3 API monitoring data.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, dateFilter, onAuthError, opFilter, page, search]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep this panel live: re-fetch on an interval while it is open.
  useAutoRefresh(() => void load());

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
            S3 API Monitoring
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Track developer API operations, bucket usage, failures, and unusual request spikes without logging keys or tokens.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangeToolbar
            value={dateFilter}
            onChange={(next) => {
              setPage(1);
              onDateFilterChange(next);
            }}
          />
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

      {/* Zero-secret safeguard note */}
      <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/20 px-4 py-2.5 flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
        <ShieldCheck className="w-4 h-4 shrink-0" />
        <span>
          Privacy & security safeguard active: only key prefixes are recorded. Secret keys, bearer tokens, and auth headers are never logged.
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {[
            { label: 'Total Requests', value: formatCompactNumber(data.summary.totalRequests) },
            { label: 'Successful', value: formatCompactNumber(data.summary.successfulRequests), cls: 'text-emerald-600 dark:text-emerald-400' },
            { label: 'Failed', value: formatCompactNumber(data.summary.failedRequests), cls: data.summary.failedRequests > 0 ? 'text-rose-600 dark:text-rose-400' : '' },
            { label: 'Rate Limited', value: formatCompactNumber(data.summary.rateLimitViolations || 0), cls: (data.summary.rateLimitViolations || 0) > 0 ? 'text-amber-600 dark:text-amber-400' : '' },
            { label: 'PUT', value: formatCompactNumber(data.summary.putOps) },
            { label: 'GET', value: formatCompactNumber(data.summary.getOps) },
            { label: 'DELETE', value: formatCompactNumber(data.summary.deleteOps) },
            { label: 'LIST', value: formatCompactNumber(data.summary.listOps) },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-3.5"
            >
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</p>
              <p className={`text-lg font-semibold mt-1 tabular-nums ${item.cls || 'text-slate-900 dark:text-white'}`}>
                {item.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Per-customer API usage */}
          <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                API Usage by Customer
              </h3>
              {data.summary.unusualCustomers > 0 && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {data.summary.unusualCustomers} flagged
                </span>
              )}
            </div>
            {data.perCustomer.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No developer API accounts active in this period.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-100 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Customer</th>
                      <th className="px-3 py-2.5 font-medium text-right">Keys</th>
                      <th className="px-3 py-2.5 font-medium text-right">Requests</th>
                      <th className="px-3 py-2.5 font-medium text-right">PUT / GET / DEL / LIST</th>
                      <th className="px-4 py-2.5 font-medium text-right">Fail Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {data.perCustomer.map((c) => (
                      <tr key={c.uid}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                            <span>{c.displayName}</span>
                            {c.unusual && (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" aria-label="Unusual pattern" />
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">{c.email}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {c.activeKeys}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-medium text-slate-900 dark:text-white">
                          {formatCompactNumber(c.requests)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-400">
                          {c.putOps} / {c.getOps} / {c.deleteOps} / {c.listOps}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right tabular-nums font-medium ${
                            c.failRatePct >= 15 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {c.failRatePct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Bucket usage */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Bucket / Prefix Usage</h3>
            </div>
            {data.buckets.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">No API buckets used yet.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {data.buckets.map((b) => (
                  <div key={b.bucket} className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-medium text-slate-900 dark:text-white truncate">
                        {b.bucket}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {b.files} objects · {b.owners} accounts
                      </div>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <div className="font-medium text-slate-900 dark:text-white">
                        {formatStorageGb(b.bytes)}
                      </div>
                      <div className="text-[11px] text-slate-500">{b.requests} req</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Requests by Endpoint */}
      {data && data.byEndpoint && data.byEndpoint.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Requests by Endpoint
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Endpoint</th>
                  <th className="px-3 py-2.5 font-medium text-right">Requests</th>
                  <th className="px-3 py-2.5 font-medium text-right">Failed</th>
                  <th className="px-4 py-2.5 font-medium text-right">Rate Limited (429)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {data.byEndpoint.map((ep) => (
                  <tr key={ep.endpoint}>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-900 dark:text-white">
                      {ep.endpoint}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-medium text-slate-900 dark:text-white">
                      {formatCompactNumber(ep.requests)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right tabular-nums ${
                        ep.failed > 0 ? 'text-rose-600 dark:text-rose-400 font-medium' : 'text-slate-500'
                      }`}
                    >
                      {formatCompactNumber(ep.failed)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right tabular-nums ${
                        ep.rateLimited > 0 ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-slate-500'
                      }`}
                    >
                      {formatCompactNumber(ep.rateLimited)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Request history table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">API Request History</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search email, bucket, prefix..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              />
            </div>
            <select
              value={opFilter}
              onChange={(e) => {
                setOpFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter operation"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
            >
              <option value="all">All operations</option>
              <option value="api_put">PUT</option>
              <option value="api_get">GET</option>
              <option value="api_list">LIST</option>
              <option value="api_delete">DELETE</option>
            </select>
          </div>
        </div>

        {loading && !data ? (
          <div className="py-14 flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
          </div>
        ) : !data || data.history.items.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            No API request records match the selected range and filters.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Timestamp</th>
                    <th className="px-3 py-2.5 font-medium">Customer</th>
                    <th className="px-3 py-2.5 font-medium">Operation</th>
                    <th className="px-3 py-2.5 font-medium">Bucket</th>
                    <th className="px-3 py-2.5 font-medium">Key Prefix</th>
                    <th className="px-3 py-2.5 font-medium text-right">Size</th>
                    <th className="px-4 py-2.5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {data.history.items.map((ev) => (
                    <tr key={ev.id}>
                      <td className="px-4 py-2.5 tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                        {formatDate(ev.timestamp)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200 max-w-[180px] truncate">
                        {ev.customerEmail}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-900 dark:text-white">
                        {ev.operationType}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {ev.bucketTag}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                        {ev.apiKeyPrefix || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-400">
                        {ev.bytes > 0 ? formatBytes(ev.bytes) : '—'}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right tabular-nums font-medium ${
                          ev.success ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {ev.statusCode}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
              <span className="tabular-nums">
                Page {data.history.pagination.page} of {data.history.pagination.totalPages} ·{' '}
                {data.history.pagination.total} events
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={data.history.pagination.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={data.history.pagination.page >= data.history.pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
