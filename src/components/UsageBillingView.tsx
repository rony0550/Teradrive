import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Calendar,
  Code2,
  CreditCard,
  HardDrive,
  Loader2,
  RefreshCw,
} from 'lucide-react';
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
import { getAuthToken, supabase } from '../lib/supabase';
import { formatBytes, formatDate, formatShortDate } from '../lib/types';

interface CustomerUsageResponse {
  plan: {
    id: string;
    name: string;
    monthlyUsd: number;
    quotaBytes: number;
    maxUploadBytes: number;
  };
  subscription: {
    status: 'active' | 'expired' | 'free';
    billingCycle: 'monthly' | 'yearly';
    renewalDate: string | null;
    expiresAt: string | null;
  };
  usedBytes: number;
  quotaBytes: number;
  remainingBytes: number;
  usagePct: number;
  driveStorageBytes: number;
  driveFileCount: number;
  s3StorageBytes: number;
  s3ObjectCount: number;
  fileCount: number;
  driveActivity: {
    uploads: number;
    downloads: number;
    deletes: number;
    previews: number;
    shares: number;
    uploadBytes: number;
    downloadBytes: number;
  };
  apiActivity: {
    requests: number;
    success: number;
    failed: number;
  };
  monthlyHistory: Array<{
    month: string;
    uploads: number;
    downloads: number;
    uploadBytes: number;
    downloadBytes: number;
    apiRequests: number;
  }>;
  alerts: Array<{
    severity: 'warning' | 'critical';
    title: string;
    message: string;
  }>;
  recentActivity: Array<{
    id: string;
    source: string;
    operationType: string;
    bytes: number;
    statusCode: number;
    success: boolean;
    bucketTag: string | null;
    timestamp: string;
  }>;
}

function formatMonthLabel(monthKey: string): string {
  const parts = monthKey.split('-');
  if (parts.length !== 2) return monthKey;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(monthIdx)) return monthKey;
  return new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit' }).format(
    new Date(Date.UTC(year, monthIdx, 1))
  );
}

function formatOpLabel(op: string): string {
  switch (op) {
    case 'upload':
      return 'File upload';
    case 'download':
      return 'File download';
    case 'delete':
      return 'File delete';
    case 'preview':
      return 'File preview';
    case 'share':
      return 'Share created';
    case 'api_put':
      return 'API PUT';
    case 'api_get':
      return 'API GET';
    case 'api_list':
      return 'API LIST';
    case 'api_delete':
      return 'API DELETE';
    case 'rate_limit':
      return 'Rate limit (429)';
    default:
      return op.replace(/_/g, ' ');
  }
}

export function UsageBillingView({
  onOpenPlans,
  onOpenDeveloper,
}: {
  onOpenPlans: () => void;
  onOpenDeveloper?: () => void;
}) {
  const [data, setData] = useState<CustomerUsageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await getAuthToken();
      if (!token) {
        setError('Please sign in again to view your usage.');
        return;
      }
      const fetchUsage = (accessToken: string) =>
        fetch('/api/me/usage', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
      let resp = await fetchUsage(token);
      if (resp.status === 401) {
        const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
        const refreshedToken = refreshed.session?.access_token;
        if (refreshError || !refreshedToken) {
          throw new Error('Your session expired. Please sign in again.');
        }
        resp = await fetchUsage(refreshedToken);
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      setData((await resp.json()) as CustomerUsageResponse);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      setError(
        message === 'Your session expired. Please sign in again.'
          ? message
          : `Could not load your usage and billing details. Please try again.${message ? ` (${message})` : ''}`
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="py-20 flex items-center justify-center text-slate-500 dark:text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2 text-blue-600" />
        <span className="text-sm">Loading your usage &amp; billing overview...</span>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="max-w-xl mx-auto mt-10 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-6 text-center space-y-3">
        <AlertTriangle className="w-6 h-6 text-rose-600 dark:text-rose-400 mx-auto" />
        <p className="text-sm text-rose-800 dark:text-rose-200">{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const drivePct = data.quotaBytes > 0 ? Math.min(100, (data.driveStorageBytes / data.quotaBytes) * 100) : 0;
  const apiPct =
    data.quotaBytes > 0
      ? Math.min(Math.max(0, 100 - drivePct), (data.s3StorageBytes / data.quotaBytes) * 100)
      : 0;
  const totalPct = Math.min(100, Math.max(0, data.usagePct));
  const chartData = data.monthlyHistory.map((m) => ({
    month: formatMonthLabel(m.month),
    Uploads: m.uploads,
    Downloads: m.downloads,
    'API Requests': m.apiRequests,
  }));
  const hasHistory = data.monthlyHistory.some(
    (m) => m.uploads > 0 || m.downloads > 0 || m.apiRequests > 0
  );

  const statusText =
    data.subscription.status === 'active'
      ? 'Active'
      : data.subscription.status === 'expired'
        ? 'Expired'
        : 'Free tier';
  const statusColor =
    data.subscription.status === 'active'
      ? 'text-emerald-600 dark:text-emerald-400'
      : data.subscription.status === 'expired'
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-slate-600 dark:text-slate-300';

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Usage &amp; Billing
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Track your combined Cloud Drive and Developer API storage quota, traffic, and subscription status.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={onOpenPlans}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5" />
            Manage / Upgrade Plan
          </button>
        </div>
      </div>

      {/* Warning / Critical / Expiration Banners */}
      {data.alerts.length > 0 && (
        <div className="space-y-2.5">
          {data.alerts.map((alert, idx) => {
            const isCrit = alert.severity === 'critical';
            return (
              <div
                key={`${alert.title}-${idx}`}
                className={`rounded-xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isCrit
                    ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-100'
                    : 'border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-100'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      isCrit ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
                    }`}
                  />
                  <div className="text-xs sm:text-sm">
                    <span className="font-semibold">{alert.title}</span>
                    <span className="mx-1.5 opacity-50">·</span>
                    <span className="opacity-90">{alert.message}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenPlans}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg text-white whitespace-nowrap shrink-0 cursor-pointer ${
                    isCrit ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  Upgrade Plan
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Top Row: Current Plan + Shared Storage Quota */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Plan Card */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Current Subscription
              </span>
              <span className={`text-xs font-semibold ${statusColor}`}>{statusText}</span>
            </div>
            <div>
              <div className="text-2xl font-bold text-slate-900 dark:text-white">
                {data.plan.name}
              </div>
              <div className="text-sm text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {data.plan.monthlyUsd === 0 ? '$0 / month' : `$${data.plan.monthlyUsd} / month`}
                {' · '}
                {formatBytes(data.quotaBytes)} shared storage
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                {data.subscription.status === 'active'
                  ? 'Renewal date'
                  : data.subscription.status === 'expired'
                    ? 'Expired on'
                    : 'Billing cycle'}
              </span>
              <span className="font-medium text-slate-900 dark:text-white tabular-nums">
                {data.subscription.renewalDate
                  ? formatShortDate(data.subscription.renewalDate)
                  : data.subscription.expiresAt
                    ? formatShortDate(data.subscription.expiresAt)
                    : 'No expiration'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Max single upload</span>
              <span className="font-medium text-slate-900 dark:text-white tabular-nums">
                {formatBytes(data.plan.maxUploadBytes)}
              </span>
            </div>
          </div>
        </div>

        {/* Shared Quota Breakdown Card */}
        <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 flex flex-col justify-between gap-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Shared Storage Quota
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Cloud Drive and Developer API draw from the same storage pool.
              </p>
            </div>
            <div className="text-right tabular-nums">
              <span className="text-2xl font-bold text-slate-900 dark:text-white">
                {formatBytes(data.usedBytes)}
              </span>
              <span className="text-sm text-slate-500 dark:text-slate-400">
                {' '}
                / {formatBytes(data.quotaBytes)}
              </span>
            </div>
          </div>

          {/* Stacked Bar */}
          <div className="space-y-2">
            <div className="h-3.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              {drivePct > 0 && (
                <div
                  className="h-full bg-blue-600 dark:bg-blue-500 transition-all duration-300"
                  style={{ width: `${Math.max(drivePct, data.driveStorageBytes > 0 ? 1.5 : 0)}%` }}
                  title={`Cloud Drive: ${formatBytes(data.driveStorageBytes)}`}
                />
              )}
              {apiPct > 0 && (
                <div
                  className="h-full bg-teal-500 dark:bg-teal-400 transition-all duration-300"
                  style={{ width: `${Math.max(apiPct, data.s3StorageBytes > 0 ? 1.5 : 0)}%` }}
                  title={`Developer API: ${formatBytes(data.s3StorageBytes)}`}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 dark:bg-blue-500" />
                  Cloud Drive: <strong className="font-semibold">{formatBytes(data.driveStorageBytes)}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-teal-500 dark:bg-teal-400" />
                  Developer API: <strong className="font-semibold">{formatBytes(data.s3StorageBytes)}</strong>
                </span>
              </div>
              <span
                className={`font-semibold ${
                  totalPct >= 95
                    ? 'text-rose-600 dark:text-rose-400'
                    : totalPct >= 80
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {data.usagePct.toFixed(1)}% used · {formatBytes(data.remainingBytes)} remaining
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div>
              <p className="text-slate-500 dark:text-slate-400">Available</p>
              <p className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {formatBytes(data.remainingBytes)}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Total Stored Items</p>
              <p className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {data.fileCount.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Drive Share</p>
              <p className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {drivePct.toFixed(1)}% of quota
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">API Share</p>
              <p className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {apiPct.toFixed(1)}% of quota
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 5 Activity KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
        {[
          {
            label: 'Cloud Drive Files',
            value: data.driveFileCount.toLocaleString(),
            sub: formatBytes(data.driveStorageBytes),
            icon: HardDrive,
          },
          {
            label: 'Developer API Objects',
            value: data.s3ObjectCount.toLocaleString(),
            sub: formatBytes(data.s3StorageBytes),
            icon: Code2,
          },
          {
            label: 'Upload Traffic',
            value: formatBytes(data.driveActivity.uploadBytes),
            sub: `${data.driveActivity.uploads.toLocaleString()} uploads`,
            icon: ArrowUpFromLine,
          },
          {
            label: 'Download Traffic',
            value: formatBytes(data.driveActivity.downloadBytes),
            sub: `${data.driveActivity.downloads.toLocaleString()} downloads`,
            icon: ArrowDownToLine,
          },
          {
            label: 'API Requests',
            value: data.apiActivity.requests.toLocaleString(),
            sub: `${data.apiActivity.success} ok · ${data.apiActivity.failed} failed`,
            icon: Activity,
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4"
            >
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span className="text-xs truncate">{card.label}</span>
                <Icon className="w-4 h-4 shrink-0 opacity-75" />
              </div>
              <p className="text-xl font-semibold text-slate-900 dark:text-white mt-2 tabular-nums">
                {card.value}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums truncate">
                {card.sub}
              </p>
            </div>
          );
        })}
      </div>

      {/* 6-Month Usage History Chart */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              6-Month Usage History
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Combined uploads, downloads, and Developer API requests recorded on your account.
            </p>
          </div>
          {onOpenDeveloper && (
            <button
              type="button"
              onClick={onOpenDeveloper}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline self-start sm:self-auto cursor-pointer"
            >
              Open Developer API Console
            </button>
          )}
        </div>

        {!hasHistory ? (
          <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            No monthly activity recorded yet. Upload files in Cloud Drive or via the Developer API to populate your usage chart.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid rgba(148,163,184,0.25)',
                    backgroundColor: '#0f172a',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="Uploads" fill="#2563eb" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Downloads" fill="#14b8a6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="API Requests" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Recent Activity */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Recent Account Activity
          </h2>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Last {data.recentActivity.length} events
          </span>
        </div>

        {data.recentActivity.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            No recent file or API activity found for your account.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Timestamp</th>
                  <th className="px-3 py-2.5 font-medium">Service</th>
                  <th className="px-3 py-2.5 font-medium">Operation</th>
                  <th className="px-3 py-2.5 font-medium">Bucket</th>
                  <th className="px-3 py-2.5 font-medium text-right">Size</th>
                  <th className="px-5 py-2.5 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {data.recentActivity.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="px-5 py-2.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDate(ev.timestamp)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {ev.source === 'drive'
                        ? 'Cloud Drive'
                        : ev.source === 's3_api'
                          ? 'Developer API'
                          : 'CDN'}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                      {formatOpLabel(ev.operationType)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {ev.bucketTag || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {ev.bytes > 0 ? formatBytes(ev.bytes) : '—'}
                    </td>
                    <td
                      className={`px-5 py-2.5 text-right font-medium tabular-nums ${
                        ev.success
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {ev.statusCode}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
