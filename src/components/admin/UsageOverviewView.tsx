import { useCallback, useEffect, useState } from 'react';
import { useAutoRefresh } from '../../lib/useAutoRefresh';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import {
  DateRangeToolbar,
  buildDateQuery,
  formatCompactNumber,
  formatStorageGb,
  formatUsd,
  type MonitoringDateFilterState,
} from './monitoringTypes';

interface OverviewResponse {
  range: { preset: string; label: string; startDay: string; endDay: string; periodDays: number };
  dataSources: {
    users: string;
    storage: string;
    operations: string;
    revenue: string;
    costs: string;
  };
  kpis: {
    totalRegisteredUsers: number;
    activePaidSubscribers: number;
    totalFreeUsers: number;
    totalStorageUsedBytes: number;
    totalStorageUsedGb: number;
    totalAvailableQuotaBytes: number;
    totalAvailableQuotaGb: number;
    totalFilesStored: number;
    totalUploadTrafficBytes: number;
    totalDownloadTrafficBytes: number;
    totalApiRequests: number;
    totalR2ClassAOps: number;
    totalR2ClassBOps: number;
    totalR2StorageCostUsd: number;
    totalR2OperationsCostUsd: number;
    totalMonthlyRevenueUsd: number;
    cashRevenueInPeriodUsd: number;
    paidOrdersInPeriod: number;
    totalEstimatedInfraCostUsd: number;
    totalEstimatedProfitUsd: number;
    profitMarginPct: number;
  };
  costBreakdown: {
    r2StorageCostUsd: number;
    r2ClassACostUsd: number;
    r2ClassBCostUsd: number;
    r2EgressCostUsd: number;
    hostingCostUsd: number;
    databaseCostUsd: number;
    paymentFeesUsd: number;
    otherFixedUsd: number;
    customExpensesUsd: number;
  };
  freeTierApplied: {
    freeStorageGbApplied: number;
    freeStorageGbAllowance: number;
    freeClassAOpsApplied: number;
    freeClassAOpsAllowance: number;
    freeClassBOpsApplied: number;
    freeClassBOpsAllowance: number;
    scope: string;
  };
  driveVsS3?: {
    driveBytes: number;
    driveFiles: number;
    s3Bytes: number;
    s3Objects: number;
  };
  storageByPlan?: Array<{
    planId: string;
    planName: string;
    users: number;
    usedBytes: number;
    quotaBytes: number;
  }>;
  alertsSummary: { open: number; critical: number; warning: number; info: number };
  pricingEffectiveFrom: string;
}

export function UsageOverviewView({
  authHeaders,
  dateFilter,
  onDateFilterChange,
  onOpenSection,
  onAuthError,
}: {
  authHeaders: () => Promise<Record<string, string>>;
  dateFilter: MonitoringDateFilterState;
  onDateFilterChange: (next: MonitoringDateFilterState) => void;
  onOpenSection: (tab: string) => void;
  onAuthError: () => void;
}) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/monitoring/overview?${buildDateQuery(dateFilter)}`, {
        headers,
      });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to load monitoring overview');
      setData((await resp.json()) as OverviewResponse);
    } catch {
      setError('Could not load usage and cost metrics.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, dateFilter, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep this panel live: re-fetch on an interval while it is open.
  useAutoRefresh(() => void load());

  const k = data?.kpis;
  const storagePct =
    k && k.totalAvailableQuotaBytes > 0
      ? Math.min(100, (k.totalStorageUsedBytes / k.totalAvailableQuotaBytes) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Usage &amp; Cost Monitoring
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Account-level usage, estimated Cloudflare R2 infrastructure costs, and subscription economics
            {data ? ` · ${data.range.startDay} to ${data.range.endDay}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangeToolbar value={dateFilter} onChange={onDateFilterChange} />
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-16 flex items-center justify-center text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin mr-2" />
          <span className="text-sm">Calculating real-time usage and cost metrics...</span>
        </div>
      ) : data && k ? (
        <>
          {data.alertsSummary.open > 0 && (
            <button
              type="button"
              onClick={() => onOpenSection('alerts')}
              className="w-full text-left rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 px-4 py-3 flex items-center justify-between gap-4 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="font-medium">
                  {data.alertsSummary.open} open monitoring alert{data.alertsSummary.open === 1 ? '' : 's'}
                </span>
                <span className="text-amber-700/80 dark:text-amber-400/80 tabular-nums">
                  ({data.alertsSummary.critical} critical · {data.alertsSummary.warning} warning · {data.alertsSummary.info} info)
                </span>
              </div>
              <span className="text-xs font-medium text-amber-800 dark:text-amber-300 whitespace-nowrap">
                View Alerts
              </span>
            </button>
          )}

          {/* 14 Core KPIs Grid */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
            {[
              { label: 'Total Registered Users', value: formatCompactNumber(k.totalRegisteredUsers), sub: `Paid: ${k.activePaidSubscribers} · Free: ${k.totalFreeUsers}` },
              { label: 'Active Paid Subscribers', value: formatCompactNumber(k.activePaidSubscribers), sub: `${k.paidOrdersInPeriod} paid orders in period` },
              { label: 'Total Free Users', value: formatCompactNumber(k.totalFreeUsers), sub: 'Active starter accounts' },
              { label: 'Total Files Stored', value: formatCompactNumber(k.totalFilesStored), sub: `${data.dataSources.storage === 'app_tracked_r2' ? 'R2 backed' : 'Local disk'}` },
              { label: 'Total Storage Used', value: formatStorageGb(k.totalStorageUsedBytes), sub: `${storagePct.toFixed(2)}% of total quota` },
              { label: 'Total Available Quota', value: formatStorageGb(k.totalAvailableQuotaBytes), sub: 'Combined allocated quota' },
              { label: 'Total Upload Traffic', value: formatStorageGb(k.totalUploadTrafficBytes), sub: data.range.label },
              { label: 'Total Download Traffic', value: formatStorageGb(k.totalDownloadTrafficBytes), sub: 'Egress $0 assumption' },
              { label: 'Total API Requests', value: formatCompactNumber(k.totalApiRequests), sub: 'S3 API & public CDN' },
              { label: 'Estimated R2 Storage Cost', value: formatUsd(k.totalR2StorageCostUsd), sub: 'After account free tier' },
              { label: 'Estimated R2 Ops Cost', value: formatUsd(k.totalR2OperationsCostUsd), sub: `A: ${formatCompactNumber(k.totalR2ClassAOps)} · B: ${formatCompactNumber(k.totalR2ClassBOps)}` },
              { label: 'Actual Monthly Revenue', value: formatUsd(k.totalMonthlyRevenueUsd), sub: `Cash received: ${formatUsd(k.cashRevenueInPeriodUsd)}`, accent: 'emerald' },
              { label: 'Estimated Infra Cost', value: formatUsd(k.totalEstimatedInfraCostUsd), sub: 'R2 + Hosting + DB + Fees' },
              {
                label: 'Estimated Profit',
                value: formatUsd(k.totalEstimatedProfitUsd),
                sub: `Margin: ${k.profitMarginPct.toFixed(1)}%`,
                accent: k.totalEstimatedProfitUsd >= 0 ? 'emerald' : 'rose',
              },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4"
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">{card.label}</p>
                <p
                  className={`text-xl font-semibold mt-1 tabular-nums ${
                    card.accent === 'emerald'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : card.accent === 'rose'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {card.value}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums truncate">
                  {card.sub}
                </p>
              </div>
            ))}
          </div>

          {/* Two-column summary: Cost Breakdown & Account-Level Free Tier */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Estimated Cost Breakdown
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Estimated Cost
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {[
                  ['R2 Standard Storage', data.costBreakdown.r2StorageCostUsd],
                  ['R2 Class A Operations', data.costBreakdown.r2ClassACostUsd],
                  ['R2 Class B Operations', data.costBreakdown.r2ClassBCostUsd],
                  ['R2 Internet Egress', data.costBreakdown.r2EgressCostUsd],
                  ['Hosting Expense', data.costBreakdown.hostingCostUsd],
                  ['Database Expense', data.costBreakdown.databaseCostUsd],
                  ['Payment Processing Fees', data.costBreakdown.paymentFeesUsd],
                  ['Other Fixed Expenses', data.costBreakdown.otherFixedUsd],
                  ['Custom Monthly Expenses', data.costBreakdown.customExpensesUsd],
                ].map(([label, amount]) => (
                  <div key={String(label)} className="px-5 py-2.5 flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-300">{label}</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatUsd(Number(amount))}
                    </span>
                  </div>
                ))}
                <div className="px-5 py-3 flex items-center justify-between font-semibold bg-slate-50/70 dark:bg-slate-900/50">
                  <span className="text-slate-900 dark:text-white">Total Estimated Infrastructure Cost</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                    {formatUsd(k.totalEstimatedInfraCostUsd)}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Account-Level R2 Free Tier Allowance
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Applied once globally
                </span>
              </div>

              {[
                {
                  label: 'Standard Storage (GB-month)',
                  used: data.freeTierApplied.freeStorageGbApplied,
                  cap: data.freeTierApplied.freeStorageGbAllowance,
                  fmt: `${data.freeTierApplied.freeStorageGbApplied.toFixed(3)} / ${data.freeTierApplied.freeStorageGbAllowance} GB`,
                },
                {
                  label: 'Class A Operations',
                  used: data.freeTierApplied.freeClassAOpsApplied,
                  cap: data.freeTierApplied.freeClassAOpsAllowance,
                  fmt: `${formatCompactNumber(data.freeTierApplied.freeClassAOpsApplied)} / ${formatCompactNumber(data.freeTierApplied.freeClassAOpsAllowance)}`,
                },
                {
                  label: 'Class B Operations',
                  used: data.freeTierApplied.freeClassBOpsApplied,
                  cap: data.freeTierApplied.freeClassBOpsAllowance,
                  fmt: `${formatCompactNumber(data.freeTierApplied.freeClassBOpsApplied)} / ${formatCompactNumber(data.freeTierApplied.freeClassBOpsAllowance)}`,
                },
              ].map((bar) => {
                const pct = bar.cap > 0 ? Math.min(100, (bar.used / bar.cap) * 100) : 0;
                return (
                  <div key={bar.label} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-300">{bar.label}</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{bar.fmt}</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-blue-600'}`}
                        style={{ width: `${Math.max(pct, bar.used > 0 ? 1.5 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 space-y-1 leading-relaxed">
                <p>
                  Data sources · Revenue: Verified Payoza orders · Operations: {data.dataSources.operations === 'cloudflare_api_available' ? 'Cloudflare API + R2 SDK' : 'Application-tracked R2 SDK'} · Costs: Estimated from rates effective {data.pricingEffectiveFrom.slice(0, 10)}.
                </p>
                <p>
                  Estimated figures are internal projections and not actual provider invoices. Reconcile monthly bills inside Cloudflare R2 Metrics.
                </p>
              </div>
            </div>
          </div>

          {/* Two-column breakdown: Cloud Drive vs S3 & Storage by Subscription Plan */}
          {(data.driveVsS3 || (data.storageByPlan && data.storageByPlan.length > 0)) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {data.driveVsS3 && (() => {
                const combined = data.driveVsS3.driveBytes + data.driveVsS3.s3Bytes;
                const dPct = combined > 0 ? (data.driveVsS3.driveBytes / combined) * 100 : 0;
                const sPct = combined > 0 ? (data.driveVsS3.s3Bytes / combined) * 100 : 0;
                return (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Cloud Drive vs Developer API Storage
                      </h3>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatStorageGb(combined)} total
                      </span>
                    </div>
                    <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                      {dPct > 0 && (
                        <div
                          className="h-full bg-blue-600 dark:bg-blue-500"
                          style={{ width: `${Math.max(dPct, 1.5)}%` }}
                        />
                      )}
                      {sPct > 0 && (
                        <div
                          className="h-full bg-teal-500 dark:bg-teal-400"
                          style={{ width: `${Math.max(sPct, 1.5)}%` }}
                        />
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-4 text-xs">
                      <div className="rounded-lg border border-slate-100 dark:border-slate-800 p-3">
                        <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                          <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 dark:bg-blue-500" />
                          <span>Cloud Drive</span>
                        </div>
                        <p className="text-base font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
                          {formatStorageGb(data.driveVsS3.driveBytes)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {data.driveVsS3.driveFiles.toLocaleString()} files · {dPct.toFixed(1)}%
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-100 dark:border-slate-800 p-3">
                        <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                          <span className="w-2.5 h-2.5 rounded-sm bg-teal-500 dark:bg-teal-400" />
                          <span>Developer API (S3)</span>
                        </div>
                        <p className="text-base font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
                          {formatStorageGb(data.driveVsS3.s3Bytes)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {data.driveVsS3.s3Objects.toLocaleString()} objects · {sPct.toFixed(1)}%
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {data.storageByPlan && data.storageByPlan.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Storage Usage by Subscription Plan
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-5 py-2.5 font-medium">Plan</th>
                          <th className="px-3 py-2.5 font-medium text-right">Users</th>
                          <th className="px-3 py-2.5 font-medium text-right">Used</th>
                          <th className="px-5 py-2.5 font-medium text-right">Allocated</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {data.storageByPlan.map((row) => (
                          <tr key={row.planId}>
                            <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-white">
                              {row.planName}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                              {row.users.toLocaleString()}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-medium text-slate-900 dark:text-white">
                              {formatStorageGb(row.usedBytes)}
                            </td>
                            <td className="px-5 py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                              {formatStorageGb(row.quotaBytes)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
