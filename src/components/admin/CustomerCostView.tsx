import { useCallback, useEffect, useState } from 'react';
import { useAutoRefresh } from '../../lib/useAutoRefresh';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { formatBytes, formatDate } from '../../lib/types';
import {
  DateRangeToolbar,
  buildDateQuery,
  formatCompactNumber,
  formatStorageGb,
  formatUsd,
  type MonitoringDateFilterState,
} from './monitoringTypes';

interface CustomerCostRow {
  customerId: string;
  customerName: string;
  email: string;
  subscriptionPlan: string;
  planId: string;
  isPaid: boolean;
  isSuspended: boolean;
  allocatedQuotaBytes: number;
  actualStorageUsedBytes: number;
  storageUsagePct: number;
  fileCount: number;
  storageCostUsd: number;
  classAOps: number;
  classBOps: number;
  estimatedApiOpsCostUsd: number;
  uploadTrafficBytes: number;
  downloadTrafficBytes: number;
  apiRequests: number;
  monthlyRevenueUsd: number;
  allocatedSharedCostUsd: number;
  estimatedTotalCostUsd: number;
  estimatedProfitUsd: number;
  profitMarginPct: number;
  lastActivityAt: string | null;
}

interface CustomersResponse {
  range: { preset: string; label: string; startDay: string; endDay: string };
  allocationMethod: {
    freeTier: string;
    r2Storage: string;
    r2Operations: string;
    sharedFixedInfra: string;
    disclaimer: string;
  };
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  items: CustomerCostRow[];
}

interface CustomerDetailResponse {
  customer: {
    uid: string;
    email: string;
    displayName: string;
    quotaBytes: number;
    storedBytes: number;
    planName: string;
    isPaid: boolean;
    fileCount: number;
    driveFileCount: number;
    apiFileCount: number;
  };
  stats: {
    uploads: number;
    downloads: number;
    deletes: number;
    previews: number;
    shares: number;
    uploadBytes: number;
    downloadBytes: number;
    apiRequests: number;
    apiSuccess: number;
    apiFailed: number;
    r2ClassAOps: number;
    r2ClassBOps: number;
  } | null;
  files: Array<{
    storageKey: string;
    originalName: string;
    sizeBytes: number;
    source?: string;
    folderTag?: string;
    createdAt: string;
  }>;
  orders: Array<{
    orderId: string;
    planId: string;
    amountUsd: number;
    status: string;
    billingCycle?: string;
    paidAt?: string;
    createdAt: string;
  }>;
  apiKeys: Array<{
    keyId: string;
    name: string;
    keyPrefix: string;
    isActive: boolean;
    requestCount: number;
    uploadBytes: number;
    lastUsedAt: string | null;
  }>;
  recentEvents: Array<{
    id: string;
    source: string;
    operationType: string;
    bytes: number;
    success: boolean;
    statusCode: number;
    timestamp: string;
    bucketTag?: string;
  }>;
}

type SortKey = 'storage' | 'cost' | 'revenue' | 'profit' | 'margin' | 'traffic' | 'ops' | 'name';

export function CustomerCostView({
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
  const [data, setData] = useState<CustomersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [planFilter, setPlanFilter] = useState<'all' | 'paid' | 'free'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('storage');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const params = new URLSearchParams(buildDateQuery(dateFilter));
      if (search.trim()) params.set('q', search.trim());
      params.set('plan', planFilter);
      params.set('sort', sortBy);
      params.set('dir', sortDir);
      params.set('page', String(page));
      params.set('pageSize', '20');
      const resp = await fetch(`/api/admin/monitoring/customers?${params.toString()}`, { headers });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to load customers');
      setData((await resp.json()) as CustomersResponse);
    } catch {
      setError('Could not load customer cost analysis.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, dateFilter, onAuthError, page, planFilter, search, sortBy, sortDir]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep this panel live: re-fetch on an interval while it is open.
  useAutoRefresh(() => void load());

  const openDetail = useCallback(
    async (uid: string) => {
      setSelectedUid(uid);
      setDetail(null);
      setDetailLoading(true);
      try {
        const headers = await authHeaders();
        const resp = await fetch(`/api/admin/monitoring/customers/${encodeURIComponent(uid)}`, {
          headers,
        });
        if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
          onAuthError();
          return;
        }
        if (resp.ok) {
          setDetail((await resp.json()) as CustomerDetailResponse);
        }
      } finally {
        setDetailLoading(false);
      }
    },
    [authHeaders, onAuthError]
  );

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const SortIndicator = ({ col }: { col: SortKey }) =>
    sortBy === col ? (
      sortDir === 'desc' ? (
        <ArrowDown className="w-3 h-3 inline ml-0.5 text-blue-600 dark:text-blue-400" />
      ) : (
        <ArrowUp className="w-3 h-3 inline ml-0.5 text-blue-600 dark:text-blue-400" />
      )
    ) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
            Customer Cost Analysis
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Estimated unit economics per customer based on proportional R2 usage and shared infrastructure allocation.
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

      {/* Allocation method transparency banner */}
      {data?.allocationMethod && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1321] p-4 flex items-start gap-3 text-xs">
          <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-slate-600 dark:text-slate-300">
            <p className="font-medium text-slate-900 dark:text-white">
              Cost Allocation Methodology (Internal Estimates)
            </p>
            <p>
              <span className="font-medium text-slate-800 dark:text-slate-200">Free tier:</span>{' '}
              {data.allocationMethod.freeTier} ·{' '}
              <span className="font-medium text-slate-800 dark:text-slate-200">Storage:</span>{' '}
              {data.allocationMethod.r2Storage} ·{' '}
              <span className="font-medium text-slate-800 dark:text-slate-200">Operations:</span>{' '}
              {data.allocationMethod.r2Operations} ·{' '}
              <span className="font-medium text-slate-800 dark:text-slate-200">Shared infra:</span>{' '}
              {data.allocationMethod.sharedFixedInfra}
            </p>
          </div>
        </div>
      )}

      {/* Search & filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search name, email, or customer ID..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80">
          {(['all', 'paid', 'free'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => {
                setPlanFilter(f);
                setPage(1);
              }}
              className={`px-3 py-1 text-xs font-medium rounded-md capitalize cursor-pointer ${
                planFilter === f
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {f === 'all' ? 'All Plans' : f === 'paid' ? 'Paid' : 'Free'}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
        {loading && !data ? (
          <div className="py-16 flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="py-14 text-center text-xs text-slate-500 dark:text-slate-400">
            No customers match your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium cursor-pointer" onClick={() => toggleSort('name')}>
                    Customer <SortIndicator col="name" />
                  </th>
                  <th className="px-3 py-3 font-medium">Plan</th>
                  <th className="px-3 py-3 font-medium cursor-pointer text-right" onClick={() => toggleSort('storage')}>
                    Storage Used / Quota <SortIndicator col="storage" />
                  </th>
                  <th className="px-3 py-3 font-medium text-right">Storage Cost</th>
                  <th className="px-3 py-3 font-medium cursor-pointer text-right" onClick={() => toggleSort('ops')}>
                    Class A / B <SortIndicator col="ops" />
                  </th>
                  <th className="px-3 py-3 font-medium text-right">Ops Cost</th>
                  <th className="px-3 py-3 font-medium cursor-pointer text-right" onClick={() => toggleSort('traffic')}>
                    Up / Down Traffic <SortIndicator col="traffic" />
                  </th>
                  <th className="px-3 py-3 font-medium cursor-pointer text-right" onClick={() => toggleSort('revenue')}>
                    Revenue <SortIndicator col="revenue" />
                  </th>
                  <th className="px-3 py-3 font-medium cursor-pointer text-right" onClick={() => toggleSort('cost')}>
                    Est. Cost <SortIndicator col="cost" />
                  </th>
                  <th className="px-3 py-3 font-medium cursor-pointer text-right" onClick={() => toggleSort('profit')}>
                    Est. Profit <SortIndicator col="profit" />
                  </th>
                  <th className="px-4 py-3 font-medium cursor-pointer text-right" onClick={() => toggleSort('margin')}>
                    Margin <SortIndicator col="margin" />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {data.items.map((row) => (
                  <tr
                    key={row.customerId}
                    onClick={() => void openDetail(row.customerId)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 min-w-[200px]">
                      <div className="font-medium text-slate-900 dark:text-white truncate max-w-[200px]">
                        {row.customerName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                        {row.email}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate max-w-[180px]">
                        {row.customerId}
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span
                        className={`text-xs font-medium ${
                          row.isPaid
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {row.subscriptionPlan}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap">
                      <div className="font-medium text-slate-900 dark:text-white">
                        {formatStorageGb(row.actualStorageUsedBytes)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        of {formatStorageGb(row.allocatedQuotaBytes)} ({row.storageUsagePct}%)
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {formatUsd(row.storageCostUsd)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                      {formatCompactNumber(row.classAOps)} / {formatCompactNumber(row.classBOps)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {formatUsd(row.estimatedApiOpsCostUsd)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                      <div>{formatStorageGb(row.uploadTrafficBytes)} up</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatStorageGb(row.downloadTrafficBytes)} down
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums font-medium text-emerald-600 dark:text-emerald-400">
                      {formatUsd(row.monthlyRevenueUsd)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-800 dark:text-slate-200">
                      {formatUsd(row.estimatedTotalCostUsd)}
                    </td>
                    <td
                      className={`px-3 py-3 text-right tabular-nums font-medium ${
                        row.estimatedProfitUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatUsd(row.estimatedProfitUsd)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums font-medium ${
                        row.profitMarginPct >= 0
                          ? 'text-slate-700 dark:text-slate-200'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {row.monthlyRevenueUsd > 0 ? `${row.profitMarginPct.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {data && data.pagination.total > 0 && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="tabular-nums">
              Showing page {data.pagination.page} of {data.pagination.totalPages} ·{' '}
              {data.pagination.total} customers
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={data.pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={data.pagination.page >= data.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Customer Detail Drawer */}
      {selectedUid && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
          onClick={() => setSelectedUid(null)}
        >
          <div
            className="w-full max-w-2xl h-full bg-white dark:bg-[#0D1321] border-l border-slate-200 dark:border-slate-800 overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0D1321]/95 backdrop-blur flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {detail?.customer.displayName || 'Customer Detail'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                  {detail?.customer.email || selectedUid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUid(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-20 flex items-center justify-center">
                <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
              </div>
            ) : !detail ? (
              <div className="p-6 text-xs text-slate-500">Customer details unavailable.</div>
            ) : (
              <div className="p-6 space-y-6">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-[11px] text-slate-500">Plan</p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                      {detail.customer.planName}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-[11px] text-slate-500">Storage</p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                      {formatStorageGb(detail.customer.storedBytes)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-[11px] text-slate-500">Files</p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                      {detail.customer.fileCount} ({detail.customer.driveFileCount}D / {detail.customer.apiFileCount}A)
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-[11px] text-slate-500">API Requests</p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                      {formatCompactNumber(detail.stats?.apiRequests || 0)}
                    </p>
                  </div>
                </div>

                {/* Lifetime telemetry */}
                {detail.stats && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Lifetime Activity Summary
                    </h4>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 text-xs tabular-nums pt-1">
                      <div>
                        <span className="text-slate-500 block text-[11px]">Uploads</span>
                        <span className="font-medium text-slate-900 dark:text-white">{detail.stats.uploads}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[11px]">Downloads</span>
                        <span className="font-medium text-slate-900 dark:text-white">{detail.stats.downloads}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[11px]">Previews</span>
                        <span className="font-medium text-slate-900 dark:text-white">{detail.stats.previews}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[11px]">Shares</span>
                        <span className="font-medium text-slate-900 dark:text-white">{detail.stats.shares}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[11px]">Class A</span>
                        <span className="font-medium text-slate-900 dark:text-white">{detail.stats.r2ClassAOps}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[11px]">Class B</span>
                        <span className="font-medium text-slate-900 dark:text-white">{detail.stats.r2ClassBOps}</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Subscription Orders */}
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                    Billing Orders ({detail.orders.length})
                  </h4>
                  {detail.orders.length === 0 ? (
                    <p className="text-xs text-slate-500">No subscription orders recorded.</p>
                  ) : (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {detail.orders.map((o) => (
                        <div key={o.orderId} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-medium text-slate-900 dark:text-white uppercase">
                              {o.planId}
                            </span>{' '}
                            <span className="text-slate-500">· {o.billingCycle || 'monthly'}</span>
                            <div className="text-[11px] font-mono text-slate-400">{o.orderId}</div>
                          </div>
                          <div className="text-right tabular-nums">
                            <div className="font-medium text-slate-900 dark:text-white">
                              ${Number(o.amountUsd || 0).toFixed(2)}
                            </div>
                            <div
                              className={`text-[11px] capitalize ${
                                o.status === 'paid' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'
                              }`}
                            >
                              {o.status}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* API Keys (prefixes only — never secrets) */}
                {detail.apiKeys.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                      Developer API Keys (prefixes only)
                    </h4>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {detail.apiKeys.map((k) => (
                        <div key={k.keyId} className="px-3 py-2 flex items-center justify-between">
                          <div>
                            <span className="font-medium text-slate-900 dark:text-white">{k.name}</span>
                            <span className="ml-2 font-mono text-[11px] text-slate-500">{k.keyPrefix}</span>
                          </div>
                          <div className="text-right tabular-nums text-slate-600 dark:text-slate-400">
                            {formatCompactNumber(k.requestCount)} req · {k.isActive ? 'Active' : 'Revoked'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Recent Files */}
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                    Recent Files ({detail.files.length})
                  </h4>
                  {detail.files.length === 0 ? (
                    <p className="text-xs text-slate-500">No files stored.</p>
                  ) : (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-56 overflow-y-auto">
                      {detail.files.slice(0, 30).map((f) => (
                        <div key={f.storageKey} className="px-3 py-2 flex items-center justify-between gap-3">
                          <div className="truncate">
                            <span className="font-medium text-slate-900 dark:text-white">{f.originalName}</span>
                            <span className="ml-2 text-[11px] text-slate-500">
                              {f.source === 'api' ? `API (${f.folderTag || 'default'})` : 'Drive'}
                            </span>
                          </div>
                          <span className="tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                            {formatBytes(f.sizeBytes)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Usage Events */}
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                    Recent Usage Events ({detail.recentEvents.length})
                  </h4>
                  {detail.recentEvents.length === 0 ? (
                    <p className="text-xs text-slate-500">No recorded events yet.</p>
                  ) : (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-[11px] max-h-64 overflow-y-auto">
                      {detail.recentEvents.slice(0, 50).map((ev) => (
                        <div key={ev.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono font-medium text-slate-900 dark:text-white">
                              {ev.operationType}
                            </span>{' '}
                            <span className="text-slate-500">· {ev.source}</span>
                            {ev.bucketTag && <span className="text-slate-400"> · {ev.bucketTag}</span>}
                            <div className="text-slate-400 tabular-nums">{formatDate(ev.timestamp)}</div>
                          </div>
                          <div className="text-right tabular-nums shrink-0">
                            <span className={ev.success ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                              {ev.statusCode}
                            </span>
                            {ev.bytes > 0 && <div className="text-slate-500">{formatBytes(ev.bytes)}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
