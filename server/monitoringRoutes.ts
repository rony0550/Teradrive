import type { Express, Request, RequestHandler, Response } from 'express';
import {
  computeAccountLevelR2Cost,
  enumerateDayKeys,
  resolveDateRange,
  resolvePricingForPeriod,
  sanitizeAlertThresholdsPatch,
  toDayKey,
  toMonthKey,
  type InfrastructureCostExpense,
  type UsageMonitoringEngine,
} from './monitoring.ts';
import { fetchCloudflareR2Metrics, isCloudflareAnalyticsConfigured } from './cloudflareMetrics.ts';
import type { PayozaOrderRecord, StoragePlanSpec } from './payments.ts';
import type { ApiKeyRecord } from './externalApi.ts';
import { getActiveStorageBackend, getR2Status } from './storage.ts';
import { bearerTokenFromRequest, isSupabaseConfigured, supabaseRest } from './supabase.ts';

const GB_BYTES = 1024 * 1024 * 1024;

export interface MonitoringUserRecord {
  uid: string;
  email: string;
  displayName: string;
  quotaBytes: number;
  usedBytes: number;
  isSuspended?: boolean;
  createdAt?: string;
}

export interface MonitoringFileRecord {
  storageKey: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  category: string;
  sizeBytes: number;
  storageBackend?: 'r2' | 'local';
  source?: 'drive' | 'api';
  apiKeyId?: string;
  folderTag?: string;
  publicAccess?: boolean;
  createdAt: string;
}

export interface MonitoringRouteDeps {
  app: Express;
  engine: UsageMonitoringEngine;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  getFiles: () => MonitoringFileRecord[];
  getOrders: () => PayozaOrderRecord[];
  getApiKeys: () => ApiKeyRecord[];
  getPlans: () => StoragePlanSpec[];
  getFreeQuotaBytes: () => number;
  getUserQuotaOverride: (uid: string) => number | undefined;
  isOrderActive: (order: PayozaOrderRecord) => boolean;
  recordAudit: (adminEmail: string, action: string, target: string, details: string) => void;
  persistMonitoringNow: () => void;
}

interface AuthedReq extends Request {
  user?: {
    uid: string;
    email: string;
    name: string;
    emailVerified: boolean;
  };
}

let cachedUsersList: { expiresAt: number; users: MonitoringUserRecord[] } | null = null;

async function fetchAdminUsers(req: Request): Promise<MonitoringUserRecord[]> {
  if (cachedUsersList && Date.now() < cachedUsersList.expiresAt) {
    return cachedUsersList.users;
  }
  if (!isSupabaseConfigured()) return [];
  const token = bearerTokenFromRequest(req);
  if (!token) return [];

  const rows = await supabaseRest<
    Array<{
      uid?: string;
      email?: string;
      displayName?: string;
      quotaBytes?: number | string;
      usedBytes?: number | string;
      isSuspended?: boolean;
      createdAt?: string;
    }>
  >('userProfiles?select=uid,email,displayName,quotaBytes,usedBytes,isSuspended,createdAt&limit=300', { token });
  if (!rows) return [];

  const users: MonitoringUserRecord[] = [];
  for (const row of rows) {
    const uid = String(row.uid || '');
    if (!uid) continue;
    users.push({
      uid,
      email: String(row.email || ''),
      displayName: String(row.displayName || '') || 'User',
      quotaBytes: Number(row.quotaBytes) || 0,
      usedBytes: Number(row.usedBytes) || 0,
      isSuspended: Boolean(row.isSuspended),
      createdAt: row.createdAt ? String(row.createdAt) : undefined,
    });
  }
  cachedUsersList = { expiresAt: Date.now() + 30_000, users };
  return users;
}

export function buildMergedCustomers(
  fsUsers: MonitoringUserRecord[],
  deps: MonitoringRouteDeps
): Array<{
  uid: string;
  email: string;
  displayName: string;
  quotaBytes: number;
  isSuspended: boolean;
  createdAt: string | null;
  activePaidOrder: PayozaOrderRecord | null;
  planId: string;
  planName: string;
  isPaid: boolean;
  storedBytes: number;
  fileCount: number;
  apiFileCount: number;
  driveFileCount: number;
}> {
  const files = deps.getFiles();
  const orders = deps.getOrders();
  const apiKeys = deps.getApiKeys();
  const plans = deps.getPlans();
  const freeQuota = deps.getFreeQuotaBytes();

  const filesByOwner = new Map<string, { bytes: number; total: number; api: number; drive: number }>();
  const ownerIds = new Set<string>();

  for (const u of fsUsers) ownerIds.add(u.uid);
  for (const f of files) {
    ownerIds.add(f.ownerId);
    const agg = filesByOwner.get(f.ownerId) || { bytes: 0, total: 0, api: 0, drive: 0 };
    agg.bytes += f.sizeBytes || 0;
    agg.total += 1;
    if (f.source === 'api') agg.api += 1;
    else agg.drive += 1;
    filesByOwner.set(f.ownerId, agg);
  }
  for (const o of orders) ownerIds.add(o.uid);
  for (const k of apiKeys) ownerIds.add(k.ownerId);
  for (const uid of Object.keys(deps.engine.customerStats)) ownerIds.add(uid);

  const fsMap = new Map(fsUsers.map((u) => [u.uid, u]));
  const ordersByUid = new Map<string, PayozaOrderRecord[]>();
  for (const o of orders) {
    const arr = ordersByUid.get(o.uid) || [];
    arr.push(o);
    ordersByUid.set(o.uid, arr);
  }
  const keyEmailByUid = new Map<string, string>();
  for (const k of apiKeys) {
    if (k.ownerEmail) keyEmailByUid.set(k.ownerId, k.ownerEmail);
  }

  const out: ReturnType<typeof buildMergedCustomers> = [];
  for (const uid of ownerIds) {
    if (!uid || uid === 'system') continue;
    const fsUser = fsMap.get(uid);
    const userOrders = (ordersByUid.get(uid) || []).sort(
      (a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime()
    );
    const activePaid = userOrders.find((o) => deps.isOrderActive(o)) || null;
    const latestOrder = userOrders[0] || null;

    const quotaOverride = deps.getUserQuotaOverride(uid);
    const quotaBytes = Math.max(
      freeQuota,
      activePaid?.quotaBytes || 0,
      quotaOverride || 0,
      fsUser?.quotaBytes || 0
    );

    const planSpec = activePaid
      ? plans.find((p) => p.id === activePaid.planId)
      : plans.find((p) => p.id === 'free');
    const fileAgg = filesByOwner.get(uid) || { bytes: 0, total: 0, api: 0, drive: 0 };

    out.push({
      uid,
      email: fsUser?.email || latestOrder?.email || keyEmailByUid.get(uid) || `${uid.slice(0, 10)}@account`,
      displayName: fsUser?.displayName || latestOrder?.name || 'TeraDrive User',
      quotaBytes,
      isSuspended: Boolean(fsUser?.isSuspended),
      createdAt: fsUser?.createdAt || latestOrder?.createdAt || null,
      activePaidOrder: activePaid,
      planId: activePaid?.planId || 'free',
      planName: planSpec?.nameEn || (activePaid ? activePaid.planId.toUpperCase() : 'Free Starter'),
      isPaid: Boolean(activePaid),
      storedBytes: fileAgg.bytes,
      fileCount: fileAgg.total,
      apiFileCount: fileAgg.api,
      driveFileCount: fileAgg.drive,
    });
  }
  return out;
}

function computeOrderRevenueUsdInPeriod(
  orders: PayozaOrderRecord[],
  startMs: number,
  endMs: number,
  periodDays: number
): { cashRevenueUsd: number; normalizedMonthlyUsd: number; paidOrdersCount: number } {
  let cashRevenueUsd = 0;
  let normalizedMonthlyUsd = 0;
  let paidOrdersCount = 0;
  for (const o of orders) {
    if (o.status !== 'paid') continue;
    const paidMs = new Date(o.paidAt || o.createdAt).getTime();
    if (Number.isNaN(paidMs)) continue;
    if (paidMs >= startMs && paidMs <= endMs) {
      cashRevenueUsd += Number(o.amountUsd || 0);
      paidOrdersCount += 1;
    }
    const monthlyRate = o.billingCycle === 'yearly' ? Number(o.amountUsd || 0) / 12 : Number(o.amountUsd || 0);
    const expMs = o.subscriptionExpiresAt
      ? new Date(o.subscriptionExpiresAt).getTime()
      : paidMs + (o.billingCycle === 'yearly' ? 365 : 30) * 86_400_000;
    if (paidMs <= endMs && expMs >= startMs) {
      normalizedMonthlyUsd += monthlyRate * Math.min(12, periodDays / 30);
    }
  }
  return {
    cashRevenueUsd: Number(cashRevenueUsd.toFixed(4)),
    normalizedMonthlyUsd: Number(normalizedMonthlyUsd.toFixed(4)),
    paidOrdersCount,
  };
}

function computeCustomExpensesInPeriod(
  expenses: InfrastructureCostExpense[],
  startDay: string,
  endDay: string
): number {
  const startMonth = startDay.slice(0, 7);
  const endMonth = endDay.slice(0, 7);
  let total = 0;
  for (const e of expenses) {
    if (e.monthKey >= startMonth && e.monthKey <= endMonth) {
      total += Number(e.amountUsd || 0);
    }
  }
  return Number(total.toFixed(4));
}

function computeCustomerPeriodTelemetry(
  engine: UsageMonitoringEngine,
  startDay: string,
  endDay: string
): Map<
  string,
  {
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
    apiPut: number;
    apiGet: number;
    apiDelete: number;
    apiList: number;
    r2ClassAOps: number;
    r2ClassBOps: number;
  }
> {
  const map = new Map<
    string,
    {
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
      apiPut: number;
      apiGet: number;
      apiDelete: number;
      apiList: number;
      r2ClassAOps: number;
      r2ClassBOps: number;
    }
  >();

  const get = (uid: string) => {
    let cur = map.get(uid);
    if (!cur) {
      cur = {
        uploads: 0,
        downloads: 0,
        deletes: 0,
        previews: 0,
        shares: 0,
        uploadBytes: 0,
        downloadBytes: 0,
        apiRequests: 0,
        apiSuccess: 0,
        apiFailed: 0,
        apiPut: 0,
        apiGet: 0,
        apiDelete: 0,
        apiList: 0,
        r2ClassAOps: 0,
        r2ClassBOps: 0,
      };
      map.set(uid, cur);
    }
    return cur;
  };

  for (const ev of engine.events) {
    if (!ev.ownerId) continue;
    if (ev.dayKey < startDay || ev.dayKey > endDay) continue;
    const c = get(ev.ownerId);
    if (ev.isBillableR2Op) {
      if (ev.r2OpClass === 'class_a') c.r2ClassAOps += 1;
      else if (ev.r2OpClass === 'class_b') c.r2ClassBOps += 1;
    }
    if (ev.source === 'drive' || ev.source === 'share') {
      if (ev.operationType === 'upload' && ev.success) {
        c.uploads += 1;
        c.uploadBytes += ev.bytes;
      } else if (ev.operationType === 'download' && ev.success) {
        c.downloads += 1;
        c.downloadBytes += ev.bytes;
      } else if (ev.operationType === 'delete' && ev.success) {
        c.deletes += 1;
      } else if (ev.operationType === 'preview' && ev.success) {
        c.previews += 1;
      } else if (ev.operationType === 'share' && ev.success) {
        c.shares += 1;
      }
    } else if (ev.source === 's3_api' || ev.source === 'cdn') {
      c.apiRequests += 1;
      if (ev.success) c.apiSuccess += 1;
      else c.apiFailed += 1;
      if (ev.operationType === 'api_put') {
        c.apiPut += 1;
        if (ev.success) c.uploadBytes += ev.bytes;
      } else if (ev.operationType === 'api_get' || ev.operationType === 'download') {
        c.apiGet += 1;
        if (ev.success) c.downloadBytes += ev.bytes;
      } else if (ev.operationType === 'api_delete') {
        c.apiDelete += 1;
      } else if (ev.operationType === 'api_list') {
        c.apiList += 1;
      }
    }
  }
  return map;
}

export function registerMonitoringRoutes(deps: MonitoringRouteDeps): void {
  const { app, engine, requireAdmin, requireAuth } = deps;

  // ---- Backfill helper (idempotent on existing real files & orders) ----
  const runMonitoringRecompute = (customersForAlerts?: Array<{ uid: string; email: string; quotaBytes: number; storedBytes: number }>) => {
    const files = deps.getFiles();
    let totalBytes = 0;
    for (const f of files) {
      totalBytes += f.sizeBytes || 0;
      // Ensure pre-existing files appear in historical storage/upload aggregates idempotently
      const fileDay = toDayKey(f.createdAt);
      const bucket = f.folderTag || 'default';
      if (f.ownerId) {
        const cs = (engine.customerStats[f.ownerId] ||= {
          ownerId: f.ownerId,
          uploads: 0,
          downloads: 0,
          deletes: 0,
          previews: 0,
          shares: 0,
          uploadBytes: 0,
          downloadBytes: 0,
          apiRequests: 0,
          apiSuccess: 0,
          apiFailed: 0,
          apiPut: 0,
          apiGet: 0,
          apiDelete: 0,
          apiList: 0,
          r2ClassAOps: 0,
          r2ClassBOps: 0,
          r2DeleteOps: 0,
          bucketUsage: {},
          lastActivityAt: f.createdAt,
          lastApiActivityAt: f.source === 'api' ? f.createdAt : null,
        });
        cs.bucketUsage[bucket] ||= { files: 0, bytes: 0, requests: 0 };
      }
      // Record historical backfill only once by deterministic idempotencyKey
      engine.recordEvent({
        idempotencyKey: `backfill_file:${f.storageKey}`,
        ownerId: f.ownerId,
        source: f.source === 'api' ? 's3_api' : 'drive',
        operationType: f.source === 'api' ? 'api_put' : 'upload',
        dataSource: 'app_tracked',
        isBillableR2Op: false,
        r2OpClass: 'none',
        bytes: f.sizeBytes || 0,
        success: true,
        statusCode: 201,
        storageKey: f.storageKey,
        bucketTag: bucket,
        apiKeyId: f.apiKeyId,
        timestamp: f.createdAt || `${fileDay}T00:00:00.000Z`,
      });
    }

    // Recalculate live bucket file/byte totals accurately
    for (const cs of Object.values(engine.customerStats)) {
      for (const b of Object.values(cs.bucketUsage)) {
        b.files = 0;
        b.bytes = 0;
      }
    }
    for (const f of files) {
      if (!f.ownerId || !engine.customerStats[f.ownerId]) continue;
      const bKey = f.folderTag || 'default';
      const entry = (engine.customerStats[f.ownerId].bucketUsage[bKey] ||= { files: 0, bytes: 0, requests: 0 });
      entry.files += 1;
      entry.bytes += f.sizeBytes || 0;
    }

    engine.recordStorageSnapshot(totalBytes);

    // Evaluate alerts
    const today = toDayKey();
    const thisMonth = toMonthKey();
    const monthRange = resolveDateRange('this_month');
    const { totals: monthTotals } = engine.getPeriodAggregates(monthRange.startDay, monthRange.endDay);
    const activePricing = resolvePricingForPeriod(monthRange.endDate.toISOString(), engine.pricing, engine.pricingHistory);
    const r2Month = computeAccountLevelR2Cost(
      {
        storageGb: totalBytes / GB_BYTES,
        classAOps: monthTotals.r2ClassAOps,
        classBOps: monthTotals.r2ClassBOps,
        egressGb: monthTotals.downloadBytes / GB_BYTES,
        periodDays: Math.max(1, monthRange.periodDays),
      },
      activePricing
    );
    const fixedInfraMonth =
      activePricing.monthlyHostingCostUsd +
      activePricing.monthlyDatabaseCostUsd +
      activePricing.otherMonthlyExpensesUsd +
      computeCustomExpensesInPeriod(engine.infraCosts, monthRange.startDay, monthRange.endDay);
    const monthlyInfraCostUsd = r2Month.totalR2CostUsd + fixedInfraMonth;

    // Persist current month's application-estimated snapshot
    engine.upsertBillingSnapshot({
      monthKey: thisMonth,
      appEstimatedStorageGb: totalBytes / GB_BYTES,
      appEstimatedClassAOps: monthTotals.r2ClassAOps,
      appEstimatedClassBOps: monthTotals.r2ClassBOps,
      appEstimatedR2CostUsd: r2Month.totalR2CostUsd,
    });

    const todayTelemetry = computeCustomerPeriodTelemetry(engine, today, today);
    const allOrders = deps.getOrders();
    const alertCandidates = customersForAlerts || buildMergedCustomers([], deps);
    const triggered = engine.evaluateAlerts({
      customers: alertCandidates.map((c) => {
        const td = todayTelemetry.get(c.uid);
        const userPaidOrders = allOrders
          .filter((o) => o.uid === c.uid && o.status === 'paid')
          .sort((a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime());
        const hasActivePaid = userPaidOrders.some((o) => deps.isOrderActive(o));
        const latestPaid = userPaidOrders[0] || null;
        const subscriptionExpired = Boolean(latestPaid && !hasActivePaid);
        return {
          uid: c.uid,
          email: c.email,
          usedBytes: c.storedBytes,
          quotaBytes: c.quotaBytes,
          apiRequestsToday: td?.apiRequests || 0,
          apiFailedToday: td?.apiFailed || 0,
          uploadBytesToday: td?.uploadBytes || 0,
          downloadBytesToday: td?.downloadBytes || 0,
          subscriptionExpired,
          expiredPlanName: latestPaid ? latestPaid.planId.toUpperCase() : undefined,
        };
      }),
      monthlyInfraCostUsd,
      dailyStorageGrowthBytes: engine.dailyAggregates[today]?.storageGrowthBytes || 0,
    });

    deps.persistMonitoringNow();
    return { totalBytes, filesCount: files.length, triggeredAlerts: triggered };
  };

  // Expose startup/interval recompute hook
  (app.locals as Record<string, unknown>).runMonitoringRecompute = runMonitoringRecompute;

  // ---- 1. Global Overview Dashboard ----
  app.get('/api/admin/monitoring/overview', requireAdmin, async (req: AuthedReq, res: Response) => {
    const range = resolveDateRange(
      typeof req.query.range === 'string' ? req.query.range : undefined,
      typeof req.query.start === 'string' ? req.query.start : undefined,
      typeof req.query.end === 'string' ? req.query.end : undefined
    );
    const fsUsers = await fetchAdminUsers(req);
    const customers = buildMergedCustomers(fsUsers, deps);
    const files = deps.getFiles();
    const orders = deps.getOrders();

    const totalStorageBytes = files.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
    const totalQuotaBytes = customers.reduce((acc, c) => acc + c.quotaBytes, 0);
    const activePaidSubscribers = customers.filter((c) => c.isPaid).length;
    const freeUsers = Math.max(0, customers.length - activePaidSubscribers);

    const { totals } = engine.getPeriodAggregates(range.startDay, range.endDay);
    const pricing = resolvePricingForPeriod(range.endDate.toISOString(), engine.pricing, engine.pricingHistory);
    const r2Cost = computeAccountLevelR2Cost(
      {
        storageGb: totalStorageBytes / GB_BYTES,
        classAOps: totals.r2ClassAOps,
        classBOps: totals.r2ClassBOps,
        egressGb: totals.downloadBytes / GB_BYTES,
        periodDays: range.periodDays,
      },
      pricing
    );

    const revenue = computeOrderRevenueUsdInPeriod(
      orders,
      range.startDate.getTime(),
      range.endDate.getTime(),
      range.periodDays
    );
    const proration = Math.min(12, range.periodDays / 30);
    const hostingCostUsd = Number((pricing.monthlyHostingCostUsd * proration).toFixed(4));
    const databaseCostUsd = Number((pricing.monthlyDatabaseCostUsd * proration).toFixed(4));
    const otherFixedUsd = Number((pricing.otherMonthlyExpensesUsd * proration).toFixed(4));
    const customExpensesUsd = computeCustomExpensesInPeriod(engine.infraCosts, range.startDay, range.endDay);
    const paymentFeesUsd = Number(
      (
        (revenue.cashRevenueUsd * (pricing.paymentFeePercent / 100)) +
        revenue.paidOrdersCount * pricing.paymentFixedFeeUsd
      ).toFixed(4)
    );

    const totalEstimatedInfraCostUsd = Number(
      (
        r2Cost.totalR2CostUsd +
        hostingCostUsd +
        databaseCostUsd +
        otherFixedUsd +
        customExpensesUsd +
        paymentFeesUsd
      ).toFixed(4)
    );
    const totalEstimatedProfitUsd = Number((revenue.normalizedMonthlyUsd - totalEstimatedInfraCostUsd).toFixed(4));
    const profitMarginPct =
      revenue.normalizedMonthlyUsd > 0
        ? Number(((totalEstimatedProfitUsd / revenue.normalizedMonthlyUsd) * 100).toFixed(2))
        : 0;

    const driveFiles = files.filter((f) => f.source !== 'api');
    const apiFiles = files.filter((f) => f.source === 'api');
    const driveBytes = driveFiles.reduce((a, f) => a + (f.sizeBytes || 0), 0);
    const s3Bytes = apiFiles.reduce((a, f) => a + (f.sizeBytes || 0), 0);

    const planBuckets = new Map<string, { planId: string; planName: string; users: number; usedBytes: number; quotaBytes: number }>();
    for (const c of customers) {
      const entry = planBuckets.get(c.planId) || {
        planId: c.planId,
        planName: c.planName,
        users: 0,
        usedBytes: 0,
        quotaBytes: 0,
      };
      entry.users += 1;
      entry.usedBytes += c.storedBytes;
      entry.quotaBytes += c.quotaBytes;
      planBuckets.set(c.planId, entry);
    }

    const openAlerts = engine.alerts.filter((a) => a.status === 'open');
    res.json({
      range: {
        preset: range.preset,
        label: range.label,
        startDay: range.startDay,
        endDay: range.endDay,
        periodDays: range.periodDays,
      },
      dataSources: {
        users: fsUsers.length > 0 ? 'supabase_live' : 'orders_and_files_fallback',
        storage: getActiveStorageBackend() === 'r2' ? 'app_tracked_r2' : 'local_disk',
        operations: isCloudflareAnalyticsConfigured() ? 'cloudflare_api_available' : 'app_tracked_r2_sdk',
        revenue: 'verified_payoza_orders',
        costs: 'estimated_from_configured_rates',
      },
      kpis: {
        totalRegisteredUsers: customers.length,
        activePaidSubscribers,
        totalFreeUsers: freeUsers,
        totalStorageUsedBytes: totalStorageBytes,
        totalStorageUsedGb: Number((totalStorageBytes / GB_BYTES).toFixed(6)),
        totalAvailableQuotaBytes: totalQuotaBytes,
        totalAvailableQuotaGb: Number((totalQuotaBytes / GB_BYTES).toFixed(2)),
        totalFilesStored: files.length,
        totalUploadTrafficBytes: totals.uploadBytes,
        totalDownloadTrafficBytes: totals.downloadBytes,
        totalApiRequests: totals.apiRequests,
        totalR2ClassAOps: totals.r2ClassAOps,
        totalR2ClassBOps: totals.r2ClassBOps,
        totalR2StorageCostUsd: r2Cost.storageCostUsd,
        totalR2OperationsCostUsd: r2Cost.totalOperationsCostUsd,
        totalMonthlyRevenueUsd: revenue.normalizedMonthlyUsd,
        cashRevenueInPeriodUsd: revenue.cashRevenueUsd,
        paidOrdersInPeriod: revenue.paidOrdersCount,
        totalEstimatedInfraCostUsd,
        totalEstimatedProfitUsd,
        profitMarginPct,
      },
      driveVsS3: {
        driveBytes,
        driveFiles: driveFiles.length,
        s3Bytes,
        s3Objects: apiFiles.length,
      },
      storageByPlan: Array.from(planBuckets.values()).sort((a, b) => b.usedBytes - a.usedBytes),
      costBreakdown: {
        r2StorageCostUsd: r2Cost.storageCostUsd,
        r2ClassACostUsd: r2Cost.classACostUsd,
        r2ClassBCostUsd: r2Cost.classBCostUsd,
        r2EgressCostUsd: r2Cost.egressCostUsd,
        hostingCostUsd,
        databaseCostUsd,
        paymentFeesUsd,
        otherFixedUsd,
        customExpensesUsd,
      },
      freeTierApplied: {
        freeStorageGbApplied: r2Cost.freeStorageGbApplied,
        freeStorageGbAllowance: pricing.freeStorageGbMonth,
        freeClassAOpsApplied: r2Cost.freeClassAOpsApplied,
        freeClassAOpsAllowance: pricing.freeClassAOpsMonthly,
        freeClassBOpsApplied: r2Cost.freeClassBOpsApplied,
        freeClassBOpsAllowance: pricing.freeClassBOpsMonthly,
        scope: 'account_level',
      },
      alertsSummary: {
        open: openAlerts.length,
        critical: openAlerts.filter((a) => a.severity === 'critical').length,
        warning: openAlerts.filter((a) => a.severity === 'warning').length,
        info: openAlerts.filter((a) => a.severity === 'info').length,
      },
      pricingEffectiveFrom: engine.pricing.effectiveFrom,
    });
  });

  // ---- 2. Dedicated Cloudflare R2 Monitoring ----
  app.get('/api/admin/monitoring/r2', requireAdmin, async (req: AuthedReq, res: Response) => {
    const range = resolveDateRange(
      typeof req.query.range === 'string' ? req.query.range : undefined,
      typeof req.query.start === 'string' ? req.query.start : undefined,
      typeof req.query.end === 'string' ? req.query.end : undefined
    );
    const files = deps.getFiles();
    const r2Files = files.filter((f) => (f.storageBackend || 'local') === 'r2');
    const totalR2Bytes = r2Files.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
    const totalAllBytes = files.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
    const { series, totals } = engine.getPeriodAggregates(range.startDay, range.endDay);
    const pricing = resolvePricingForPeriod(range.endDate.toISOString(), engine.pricing, engine.pricingHistory);

    const avgStorageBytes =
      series.length > 0
        ? series.reduce((acc, d) => acc + (d.storageBytesSnapshot || totalAllBytes), 0) / series.length
        : totalAllBytes;

    const costBreakdown = computeAccountLevelR2Cost(
      {
        storageGb: avgStorageBytes / GB_BYTES,
        classAOps: totals.r2ClassAOps,
        classBOps: totals.r2ClassBOps,
        egressGb: totals.downloadBytes / GB_BYTES,
        periodDays: range.periodDays,
      },
      pricing
    );

    // Count exact R2 action breakdown from stored events in period
    const actionBreakdown: Record<string, { class: string; count: number; failed: number }> = {
      PutObject: { class: 'Class A', count: 0, failed: 0 },
      CopyObject: { class: 'Class A', count: 0, failed: 0 },
      ListObjects: { class: 'Class A', count: 0, failed: 0 },
      GetObject: { class: 'Class B', count: 0, failed: 0 },
      HeadObject: { class: 'Class B', count: 0, failed: 0 },
      DeleteObject: { class: 'Free', count: 0, failed: 0 },
    };
    for (const ev of engine.events) {
      if (!ev.isBillableR2Op || ev.dayKey < range.startDay || ev.dayKey > range.endDay) continue;
      let key = '';
      if (ev.operationType === 'r2_put') key = 'PutObject';
      else if (ev.operationType === 'r2_copy') key = 'CopyObject';
      else if (ev.operationType === 'r2_get') key = 'GetObject';
      else if (ev.operationType === 'r2_head') key = 'HeadObject';
      else if (ev.operationType === 'r2_delete') key = 'DeleteObject';
      else if (ev.operationType === 'api_list' || ev.operationType === 'list') key = 'ListObjects';
      if (key && actionBreakdown[key]) {
        actionBreakdown[key].count += 1;
        if (!ev.success) actionBreakdown[key].failed += 1;
      }
    }

    const providerMetrics = await fetchCloudflareR2Metrics(
      range.startDate.toISOString(),
      range.endDate.toISOString()
    );

    const snapshots = Object.values(engine.billingSnapshots).sort((a, b) =>
      b.monthKey.localeCompare(a.monthKey)
    );

    res.json({
      range: {
        preset: range.preset,
        label: range.label,
        startDay: range.startDay,
        endDay: range.endDay,
        periodDays: range.periodDays,
      },
      r2Status: getR2Status(),
      cloudflareTokenConfigured: isCloudflareAnalyticsConfigured(),
      providerMetrics,
      appTracked: {
        r2ObjectCount: r2Files.length,
        totalR2Bytes,
        totalR2Gb: Number((totalR2Bytes / GB_BYTES).toFixed(6)),
        averageStorageBytes: Math.round(avgStorageBytes),
        averageStorageGb: Number((avgStorageBytes / GB_BYTES).toFixed(6)),
        dailyStorageGrowthBytes: totals.storageGrowthBytes,
        classAOps: totals.r2ClassAOps,
        classBOps: totals.r2ClassBOps,
        deleteOps: totals.r2DeleteOps,
        failedOps: totals.r2FailedOps,
        systemBackgroundOps: totals.systemR2Ops,
        uploadTrafficBytes: totals.uploadBytes,
        downloadTrafficBytes: totals.downloadBytes,
        totalRequests: totals.r2ClassAOps + totals.r2ClassBOps + totals.r2DeleteOps,
        actionBreakdown,
      },
      pricingAssumptions: pricing,
      costBreakdown,
      snapshots,
      series: series.map((d) => ({
        dayKey: d.dayKey,
        storageGb: Number(((d.storageBytesSnapshot || 0) / GB_BYTES).toFixed(5)),
        growthMb: Number(((d.storageGrowthBytes || 0) / (1024 * 1024)).toFixed(2)),
        classAOps: d.r2ClassAOps,
        classBOps: d.r2ClassBOps,
        failedOps: d.r2FailedOps,
      })),
    });
  });

  app.post('/api/admin/monitoring/r2/reconcile', requireAdmin, (req: AuthedReq, res: Response) => {
    const monthKey = typeof req.body?.monthKey === 'string' ? req.body.monthKey.trim() : toMonthKey();
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      res.status(400).json({ error: 'Valid monthKey (YYYY-MM) is required.' });
      return;
    }
    const totalUsd = Number(req.body?.providerBilledTotalUsd);
    if (!Number.isFinite(totalUsd) || totalUsd < 0) {
      res.status(400).json({ error: 'Valid non-negative providerBilledTotalUsd is required.' });
      return;
    }
    const existing = engine.billingSnapshots[monthKey];
    const snap = engine.upsertBillingSnapshot({
      monthKey,
      appEstimatedStorageGb: existing?.appEstimatedStorageGb || 0,
      appEstimatedClassAOps: existing?.appEstimatedClassAOps || 0,
      appEstimatedClassBOps: existing?.appEstimatedClassBOps || 0,
      appEstimatedR2CostUsd: existing?.appEstimatedR2CostUsd || 0,
      providerBilledStorageGb:
        req.body?.providerBilledStorageGb !== undefined && req.body?.providerBilledStorageGb !== ''
          ? Math.max(0, Number(req.body.providerBilledStorageGb))
          : null,
      providerBilledClassAOps:
        req.body?.providerBilledClassAOps !== undefined && req.body?.providerBilledClassAOps !== ''
          ? Math.max(0, Math.round(Number(req.body.providerBilledClassAOps)))
          : null,
      providerBilledClassBOps:
        req.body?.providerBilledClassBOps !== undefined && req.body?.providerBilledClassBOps !== ''
          ? Math.max(0, Math.round(Number(req.body.providerBilledClassBOps)))
          : null,
      providerBilledTotalUsd: totalUsd,
      invoiceRef: typeof req.body?.invoiceRef === 'string' ? req.body.invoiceRef : '',
      notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
      reconciledBy: req.user?.email || 'admin',
    });
    deps.persistMonitoringNow();
    deps.recordAudit(
      req.user!.email,
      'r2_billing_reconciled',
      monthKey,
      `Reconciled $${totalUsd.toFixed(4)} actual Cloudflare R2 bill (ref: ${snap.invoiceRef || 'n/a'})`
    );
    res.json({ snapshot: snap });
  });

  // ---- 3. Customer-wise Cost Analysis ----
  app.get('/api/admin/monitoring/customers', requireAdmin, async (req: AuthedReq, res: Response) => {
    const range = resolveDateRange(
      typeof req.query.range === 'string' ? req.query.range : undefined,
      typeof req.query.start === 'string' ? req.query.start : undefined,
      typeof req.query.end === 'string' ? req.query.end : undefined
    );
    const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const planFilter = typeof req.query.plan === 'string' ? req.query.plan.trim().toLowerCase() : 'all';
    const sortBy = typeof req.query.sort === 'string' ? req.query.sort : 'storage';
    const sortDir = req.query.dir === 'asc' ? 1 : -1;
    const page = Math.max(1, Math.floor(Number(req.query.page || 1) || 1));
    const pageSize = Math.min(100, Math.max(5, Math.floor(Number(req.query.pageSize || 20) || 20)));

    const fsUsers = await fetchAdminUsers(req);
    const customers = buildMergedCustomers(fsUsers, deps);
    const periodTelemetry = computeCustomerPeriodTelemetry(engine, range.startDay, range.endDay);
    const { totals } = engine.getPeriodAggregates(range.startDay, range.endDay);
    const pricing = resolvePricingForPeriod(range.endDate.toISOString(), engine.pricing, engine.pricingHistory);
    const proration = Math.min(12, range.periodDays / 30);

    const totalStorageBytes = customers.reduce((a, c) => a + c.storedBytes, 0);
    const totalClassA = totals.r2ClassAOps;
    const totalClassB = totals.r2ClassBOps;

    const accountR2 = computeAccountLevelR2Cost(
      {
        storageGb: totalStorageBytes / GB_BYTES,
        classAOps: totalClassA,
        classBOps: totalClassB,
        egressGb: totals.downloadBytes / GB_BYTES,
        periodDays: range.periodDays,
      },
      pricing
    );

    const sharedHostingTotal = pricing.monthlyHostingCostUsd * proration;
    const sharedDbTotal = pricing.monthlyDatabaseCostUsd * proration;
    const sharedOtherTotal =
      pricing.otherMonthlyExpensesUsd * proration +
      computeCustomExpensesInPeriod(engine.infraCosts, range.startDay, range.endDay);
    const customerCount = Math.max(1, customers.length);

    let rows = customers.map((c) => {
      const td = periodTelemetry.get(c.uid);
      const storageShare = totalStorageBytes > 0 ? c.storedBytes / totalStorageBytes : 1 / customerCount;
      const classAShare = totalClassA > 0 ? (td?.r2ClassAOps || 0) / totalClassA : 0;
      const classBShare = totalClassB > 0 ? (td?.r2ClassBOps || 0) / totalClassB : 0;

      // Clearly documented proportional allocation of account-level billable costs
      const allocatedStorageCost = accountR2.storageCostUsd * storageShare;
      const allocatedClassACost = accountR2.classACostUsd * classAShare;
      const allocatedClassBCost = accountR2.classBCostUsd * classBShare;
      const allocatedOpsCost = allocatedClassACost + allocatedClassBCost;

      // Shared fixed infrastructure costs split equally across registered accounts
      const allocatedHostingCost = sharedHostingTotal / customerCount;
      const allocatedDatabaseCost = sharedDbTotal / customerCount;
      const allocatedOtherCost = sharedOtherTotal / customerCount;

      const revenue = computeOrderRevenueUsdInPeriod(
        deps.getOrders().filter((o) => o.uid === c.uid),
        range.startDate.getTime(),
        range.endDate.getTime(),
        range.periodDays
      );
      const paymentFee =
        revenue.cashRevenueUsd * (pricing.paymentFeePercent / 100) +
        revenue.paidOrdersCount * pricing.paymentFixedFeeUsd;

      const estimatedTotalCost =
        allocatedStorageCost +
        allocatedOpsCost +
        allocatedHostingCost +
        allocatedDatabaseCost +
        allocatedOtherCost +
        paymentFee;
      const estimatedProfit = revenue.normalizedMonthlyUsd - estimatedTotalCost;
      const profitMarginPct =
        revenue.normalizedMonthlyUsd > 0
          ? (estimatedProfit / revenue.normalizedMonthlyUsd) * 100
          : 0;

      return {
        customerId: c.uid,
        customerName: c.displayName,
        email: c.email,
        subscriptionPlan: c.planName,
        planId: c.planId,
        isPaid: c.isPaid,
        isSuspended: c.isSuspended,
        allocatedQuotaBytes: c.quotaBytes,
        actualStorageUsedBytes: c.storedBytes,
        storageUsagePct: c.quotaBytes > 0 ? Number(((c.storedBytes / c.quotaBytes) * 100).toFixed(2)) : 0,
        fileCount: c.fileCount,
        storageCostUsd: Number(allocatedStorageCost.toFixed(6)),
        classAOps: td?.r2ClassAOps || 0,
        classBOps: td?.r2ClassBOps || 0,
        estimatedApiOpsCostUsd: Number(allocatedOpsCost.toFixed(6)),
        uploadTrafficBytes: td?.uploadBytes || 0,
        downloadTrafficBytes: td?.downloadBytes || 0,
        apiRequests: td?.apiRequests || 0,
        monthlyRevenueUsd: Number(revenue.normalizedMonthlyUsd.toFixed(4)),
        allocatedSharedCostUsd: Number((allocatedHostingCost + allocatedDatabaseCost + allocatedOtherCost + paymentFee).toFixed(4)),
        estimatedTotalCostUsd: Number(estimatedTotalCost.toFixed(4)),
        estimatedProfitUsd: Number(estimatedProfit.toFixed(4)),
        profitMarginPct: Number(profitMarginPct.toFixed(2)),
        lastActivityAt: engine.customerStats[c.uid]?.lastActivityAt || c.createdAt,
      };
    });

    if (search) {
      rows = rows.filter(
        (r) =>
          r.email.toLowerCase().includes(search) ||
          r.customerName.toLowerCase().includes(search) ||
          r.customerId.toLowerCase().includes(search)
      );
    }
    if (planFilter === 'paid') rows = rows.filter((r) => r.isPaid);
    else if (planFilter === 'free') rows = rows.filter((r) => !r.isPaid);
    else if (planFilter !== 'all') rows = rows.filter((r) => r.planId === planFilter);

    rows.sort((a, b) => {
      switch (sortBy) {
        case 'cost':
          return (a.estimatedTotalCostUsd - b.estimatedTotalCostUsd) * sortDir;
        case 'revenue':
          return (a.monthlyRevenueUsd - b.monthlyRevenueUsd) * sortDir;
        case 'profit':
          return (a.estimatedProfitUsd - b.estimatedProfitUsd) * sortDir;
        case 'margin':
          return (a.profitMarginPct - b.profitMarginPct) * sortDir;
        case 'traffic':
          return (a.uploadTrafficBytes + a.downloadTrafficBytes - (b.uploadTrafficBytes + b.downloadTrafficBytes)) * sortDir;
        case 'ops':
          return (a.classAOps + a.classBOps - (b.classAOps + b.classBOps)) * sortDir;
        case 'name':
          return a.customerName.localeCompare(b.customerName) * sortDir;
        case 'storage':
        default:
          return (a.actualStorageUsedBytes - b.actualStorageUsedBytes) * sortDir;
      }
    });

    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

    res.json({
      range: { preset: range.preset, label: range.label, startDay: range.startDay, endDay: range.endDay },
      allocationMethod: {
        freeTier: 'Applied ONCE at account level before allocation (never per-customer).',
        r2Storage: 'Proportional to each customer’s actual stored bytes share.',
        r2Operations: 'Proportional to each customer’s tracked billable Class A and Class B operation share.',
        sharedFixedInfra: 'Hosting, database, and other shared expenses divided equally across registered accounts.',
        disclaimer: 'Per-customer costs are internal estimates, not provider-issued invoices.',
      },
      pagination: { page: safePage, pageSize, total, totalPages },
      items,
    });
  });

  app.get('/api/admin/monitoring/customers/:uid', requireAdmin, async (req: AuthedReq, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'Invalid customer ID' });
      return;
    }
    const fsUsers = await fetchAdminUsers(req);
    const merged = buildMergedCustomers(fsUsers, deps).find((c) => c.uid === uid);
    if (!merged) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    const files = deps.getFiles()
      .filter((f) => f.ownerId === uid)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const orders = deps.getOrders()
      .filter((o) => o.uid === uid)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const apiKeys = deps.getApiKeys()
      .filter((k) => k.ownerId === uid)
      .map((k) => ({
        keyId: k.keyId,
        name: k.name,
        keyPrefix: k.keyPrefix,
        scopes: k.scopes,
        isActive: k.isActive,
        requestCount: k.requestCount,
        uploadBytes: k.uploadBytes,
        lastUsedAt: k.lastUsedAt,
      }));
    const recentEvents = engine.events
      .filter((ev) => ev.ownerId === uid)
      .slice(-120)
      .reverse();
    const stats = engine.customerStats[uid] || null;
    res.json({
      customer: merged,
      stats,
      files: files.slice(0, 100),
      orders: orders.slice(0, 50),
      apiKeys,
      recentEvents,
    });
  });

  // ---- 4. Cloud Drive Monitoring ----
  app.get('/api/admin/monitoring/drive', requireAdmin, async (req: AuthedReq, res: Response) => {
    const range = resolveDateRange(
      typeof req.query.range === 'string' ? req.query.range : undefined,
      typeof req.query.start === 'string' ? req.query.start : undefined,
      typeof req.query.end === 'string' ? req.query.end : undefined
    );
    const fsUsers = await fetchAdminUsers(req);
    const customers = buildMergedCustomers(fsUsers, deps);
    const periodTelemetry = computeCustomerPeriodTelemetry(engine, range.startDay, range.endDay);
    const { totals } = engine.getPeriodAggregates(range.startDay, range.endDay);

    const rows = customers
      .map((c) => {
        const td = periodTelemetry.get(c.uid);
        const lifetime = engine.customerStats[c.uid];
        return {
          uid: c.uid,
          email: c.email,
          displayName: c.displayName,
          planName: c.planName,
          quotaBytes: c.quotaBytes,
          usedBytes: c.storedBytes,
          usagePct: c.quotaBytes > 0 ? Number(((c.storedBytes / c.quotaBytes) * 100).toFixed(2)) : 0,
          driveFiles: c.driveFileCount,
          uploads: td?.uploads || 0,
          downloads: td?.downloads || 0,
          deletes: td?.deletes || 0,
          previews: td?.previews || 0,
          shares: td?.shares || 0,
          uploadBytes: td?.uploadBytes || 0,
          downloadBytes: td?.downloadBytes || 0,
          lifetimeUploads: lifetime?.uploads || 0,
          lifetimeDownloads: lifetime?.downloads || 0,
          lastActivityAt: lifetime?.lastActivityAt || c.createdAt,
        };
      })
      .sort((a, b) => b.usedBytes - a.usedBytes);

    res.json({
      range: { preset: range.preset, label: range.label, startDay: range.startDay, endDay: range.endDay },
      summary: {
        uploads: totals.driveUploads,
        downloads: totals.driveDownloads,
        deletes: totals.driveDeletes,
        previews: totals.drivePreviews,
        shares: totals.driveShares,
        uploadBytes: totals.uploadBytes,
        downloadBytes: totals.downloadBytes,
      },
      users: rows,
    });
  });

  // ---- 5. S3 API Monitoring (Zero secret/token logging) ----
  app.get('/api/admin/monitoring/api', requireAdmin, async (req: AuthedReq, res: Response) => {
    const range = resolveDateRange(
      typeof req.query.range === 'string' ? req.query.range : undefined,
      typeof req.query.start === 'string' ? req.query.start : undefined,
      typeof req.query.end === 'string' ? req.query.end : undefined
    );
    const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const opFilter = typeof req.query.op === 'string' ? req.query.op.trim().toLowerCase() : 'all';
    const page = Math.max(1, Math.floor(Number(req.query.page || 1) || 1));
    const pageSize = Math.min(100, Math.max(10, Math.floor(Number(req.query.pageSize || 25) || 25)));

    const fsUsers = await fetchAdminUsers(req);
    const customers = buildMergedCustomers(fsUsers, deps);
    const customerMap = new Map(customers.map((c) => [c.uid, c]));
    const apiKeys = deps.getApiKeys();
    const periodTelemetry = computeCustomerPeriodTelemetry(engine, range.startDay, range.endDay);
    const { totals } = engine.getPeriodAggregates(range.startDay, range.endDay);

    const bucketMap = new Map<string, { bucket: string; files: number; bytes: number; requests: number; ownerCount: Set<string> }>();
    for (const f of deps.getFiles()) {
      if (f.source !== 'api') continue;
      const bKey = f.folderTag || 'default';
      const entry = bucketMap.get(bKey) || { bucket: bKey, files: 0, bytes: 0, requests: 0, ownerCount: new Set<string>() };
      entry.files += 1;
      entry.bytes += f.sizeBytes || 0;
      entry.ownerCount.add(f.ownerId);
      bucketMap.set(bKey, entry);
    }

    let apiEvents = engine.events
      .filter((ev) => (ev.source === 's3_api' || ev.source === 'cdn') && ev.dayKey >= range.startDay && ev.dayKey <= range.endDay)
      .reverse();

    for (const ev of apiEvents) {
      const bKey = ev.bucketTag || 'default';
      const entry = bucketMap.get(bKey);
      if (entry) entry.requests += 1;
    }

    if (opFilter !== 'all') {
      apiEvents = apiEvents.filter((ev) => ev.operationType === opFilter);
    }
    if (search) {
      apiEvents = apiEvents.filter((ev) => {
        const cust = ev.ownerId ? customerMap.get(ev.ownerId) : undefined;
        return (
          (ev.ownerId || '').toLowerCase().includes(search) ||
          (cust?.email || '').toLowerCase().includes(search) ||
          (ev.bucketTag || '').toLowerCase().includes(search) ||
          (ev.apiKeyPrefix || '').toLowerCase().includes(search) ||
          (ev.storageKey || '').toLowerCase().includes(search)
        );
      });
    }

    const totalEvents = apiEvents.length;
    const totalPages = Math.max(1, Math.ceil(totalEvents / pageSize));
    const safePage = Math.min(page, totalPages);

    const perCustomer = customers
      .map((c) => {
        const td = periodTelemetry.get(c.uid);
        const keyCount = apiKeys.filter((k) => k.ownerId === c.uid && k.isActive).length;
        const reqs = td?.apiRequests || 0;
        const failed = td?.apiFailed || 0;
        const failRatePct = reqs > 0 ? Number(((failed / reqs) * 100).toFixed(1)) : 0;
        return {
          uid: c.uid,
          email: c.email,
          displayName: c.displayName,
          activeKeys: keyCount,
          apiFiles: c.apiFileCount,
          requests: reqs,
          success: td?.apiSuccess || 0,
          failed,
          failRatePct,
          putOps: td?.apiPut || 0,
          getOps: td?.apiGet || 0,
          deleteOps: td?.apiDelete || 0,
          listOps: td?.apiList || 0,
          unusual:
            reqs >= engine.alertThresholds.apiDailyRequestsThreshold ||
            (reqs >= 20 && failRatePct >= engine.alertThresholds.apiFailureRatePctThreshold),
        };
      })
      .filter((r) => r.activeKeys > 0 || r.requests > 0 || r.apiFiles > 0)
      .sort((a, b) => b.requests - a.requests);

    const endpointCounts = new Map<string, { endpoint: string; requests: number; failed: number; rateLimited: number }>();
    let rateLimitViolations = 0;
    for (const ev of engine.events) {
      if ((ev.source !== 's3_api' && ev.source !== 'cdn') || ev.dayKey < range.startDay || ev.dayKey > range.endDay) {
        continue;
      }
      const epKey =
        ev.endpoint ||
        (ev.source === 'cdn'
          ? 'GET /api/cdn/:key'
          : ev.operationType === 'api_put'
            ? 'POST /api/v1/upload'
            : ev.operationType === 'api_get'
              ? 'GET /api/v1/files/:id'
              : ev.operationType === 'api_list'
                ? 'GET /api/v1/files'
                : ev.operationType === 'api_delete'
                  ? 'DELETE /api/v1/files/:id'
                  : ev.operationType === 'rate_limit'
                    ? '429 rate-limited'
                    : ev.operationType);
      const entry = endpointCounts.get(epKey) || { endpoint: epKey, requests: 0, failed: 0, rateLimited: 0 };
      entry.requests += 1;
      if (!ev.success) entry.failed += 1;
      if (ev.operationType === 'rate_limit' || ev.statusCode === 429) {
        entry.rateLimited += 1;
        rateLimitViolations += 1;
      }
      endpointCounts.set(epKey, entry);
    }

    res.json({
      range: { preset: range.preset, label: range.label, startDay: range.startDay, endDay: range.endDay },
      summary: {
        totalRequests: totals.apiRequests,
        successfulRequests: totals.apiSuccess,
        failedRequests: totals.apiFailed,
        putOps: totals.apiPut,
        getOps: totals.apiGet,
        deleteOps: totals.apiDelete,
        listOps: totals.apiList,
        rateLimitViolations,
        activeApiKeys: apiKeys.filter((k) => k.isActive).length,
        unusualCustomers: perCustomer.filter((c) => c.unusual).length,
      },
      byEndpoint: Array.from(endpointCounts.values()).sort((a, b) => b.requests - a.requests),
      buckets: Array.from(bucketMap.values())
        .map((b) => ({
          bucket: b.bucket,
          files: b.files,
          bytes: b.bytes,
          requests: b.requests,
          owners: b.ownerCount.size,
        }))
        .sort((a, b) => b.bytes - a.bytes),
      perCustomer,
      history: {
        pagination: { page: safePage, pageSize, total: totalEvents, totalPages },
        items: apiEvents.slice((safePage - 1) * pageSize, safePage * pageSize).map((ev) => ({
          id: ev.id,
          timestamp: ev.timestamp,
          ownerId: ev.ownerId,
          customerEmail: ev.ownerId ? customerMap.get(ev.ownerId)?.email || ev.ownerId : 'public',
          source: ev.source,
          operationType: ev.operationType,
          bucketTag: ev.bucketTag || 'default',
          storageKey: ev.storageKey || null,
          apiKeyPrefix: ev.apiKeyPrefix || null,
          bytes: ev.bytes,
          statusCode: ev.statusCode,
          success: ev.success,
          errorCode: ev.errorCode || null,
        })),
      },
    });
  });

  // ---- 6. Upload / Download / Growth / API Charts ----
  app.get('/api/admin/monitoring/charts', requireAdmin, (req: AuthedReq, res: Response) => {
    const range = resolveDateRange(
      typeof req.query.range === 'string' ? req.query.range : undefined,
      typeof req.query.start === 'string' ? req.query.start : undefined,
      typeof req.query.end === 'string' ? req.query.end : undefined
    );
    const { series } = engine.getPeriodAggregates(range.startDay, range.endDay);
    res.json({
      range: { preset: range.preset, label: range.label, startDay: range.startDay, endDay: range.endDay },
      series: series.map((d) => ({
        date: d.dayKey,
        shortDate: d.dayKey.slice(5),
        uploads: d.driveUploads + d.apiPut,
        downloads: d.driveDownloads + d.apiGet,
        driveUploads: d.driveUploads,
        driveDownloads: d.driveDownloads,
        uploadTrafficMb: Number((d.uploadBytes / (1024 * 1024)).toFixed(3)),
        downloadTrafficMb: Number((d.downloadBytes / (1024 * 1024)).toFixed(3)),
        storageUsedGb: Number((d.storageBytesSnapshot / GB_BYTES).toFixed(5)),
        storageGrowthMb: Number((d.storageGrowthBytes / (1024 * 1024)).toFixed(3)),
        apiRequests: d.apiRequests,
        apiFailed: d.apiFailed,
        r2ClassAOps: d.r2ClassAOps,
        r2ClassBOps: d.r2ClassBOps,
      })),
    });
  });

  // ---- 7. Revenue & Profit Analytics + Custom Infra Expenses ----
  app.get('/api/admin/monitoring/revenue', requireAdmin, (req: AuthedReq, res: Response) => {
    const range = resolveDateRange(
      typeof req.query.range === 'string' ? req.query.range : undefined,
      typeof req.query.start === 'string' ? req.query.start : undefined,
      typeof req.query.end === 'string' ? req.query.end : undefined
    );
    const orders = deps.getOrders();
    const files = deps.getFiles();
    const totalBytes = files.reduce((a, f) => a + (f.sizeBytes || 0), 0);
    const { totals } = engine.getPeriodAggregates(range.startDay, range.endDay);
    const pricing = resolvePricingForPeriod(range.endDate.toISOString(), engine.pricing, engine.pricingHistory);
    const proration = Math.min(12, range.periodDays / 30);

    const rev = computeOrderRevenueUsdInPeriod(
      orders,
      range.startDate.getTime(),
      range.endDate.getTime(),
      range.periodDays
    );
    const r2 = computeAccountLevelR2Cost(
      {
        storageGb: totalBytes / GB_BYTES,
        classAOps: totals.r2ClassAOps,
        classBOps: totals.r2ClassBOps,
        egressGb: totals.downloadBytes / GB_BYTES,
        periodDays: range.periodDays,
      },
      pricing
    );
    const hostingCostUsd = Number((pricing.monthlyHostingCostUsd * proration).toFixed(4));
    const databaseCostUsd = Number((pricing.monthlyDatabaseCostUsd * proration).toFixed(4));
    const otherFixedUsd = Number((pricing.otherMonthlyExpensesUsd * proration).toFixed(4));
    const customExpensesUsd = computeCustomExpensesInPeriod(engine.infraCosts, range.startDay, range.endDay);
    const paymentFeesUsd = Number(
      (rev.cashRevenueUsd * (pricing.paymentFeePercent / 100) + rev.paidOrdersCount * pricing.paymentFixedFeeUsd).toFixed(4)
    );
    const totalEstimatedCostUsd = Number(
      (r2.totalR2CostUsd + hostingCostUsd + databaseCostUsd + otherFixedUsd + customExpensesUsd + paymentFeesUsd).toFixed(4)
    );
    const estimatedProfitUsd = Number((rev.normalizedMonthlyUsd - totalEstimatedCostUsd).toFixed(4));
    const profitMarginPct =
      rev.normalizedMonthlyUsd > 0 ? Number(((estimatedProfitUsd / rev.normalizedMonthlyUsd) * 100).toFixed(2)) : 0;

    // 6-month trend (actual revenue vs estimated infra cost)
    const monthlyTrend: Array<{
      month: string;
      actualRevenueUsd: number;
      estimatedR2CostUsd: number;
      estimatedTotalCostUsd: number;
      estimatedProfitUsd: number;
      providerBilledUsd: number | null;
    }> = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const mStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const mEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 0, 23, 59, 59, 999));
      const mKey = toMonthKey(mStart);
      const mDays = enumerateDayKeys(toDayKey(mStart), toDayKey(mEnd)).length;
      const mAgg = engine.getPeriodAggregates(toDayKey(mStart), toDayKey(mEnd)).totals;
      const mPricing = resolvePricingForPeriod(mEnd.toISOString(), engine.pricing, engine.pricingHistory);
      const mRev = computeOrderRevenueUsdInPeriod(orders, mStart.getTime(), mEnd.getTime(), mDays);
      const mR2 = computeAccountLevelR2Cost(
        {
          storageGb: (mAgg.storageBytesSnapshot || 0) / GB_BYTES,
          classAOps: mAgg.r2ClassAOps,
          classBOps: mAgg.r2ClassBOps,
          egressGb: mAgg.downloadBytes / GB_BYTES,
          periodDays: mDays,
        },
        mPricing
      );
      const mExp = computeCustomExpensesInPeriod(engine.infraCosts, toDayKey(mStart), toDayKey(mEnd));
      const mFees = mRev.cashRevenueUsd * (mPricing.paymentFeePercent / 100) + mRev.paidOrdersCount * mPricing.paymentFixedFeeUsd;
      const mTotalCost =
        mR2.totalR2CostUsd +
        mPricing.monthlyHostingCostUsd +
        mPricing.monthlyDatabaseCostUsd +
        mPricing.otherMonthlyExpensesUsd +
        mExp +
        mFees;
      const snap = engine.billingSnapshots[mKey];
      monthlyTrend.push({
        month: mKey,
        actualRevenueUsd: Number(mRev.cashRevenueUsd.toFixed(2)),
        estimatedR2CostUsd: Number(mR2.totalR2CostUsd.toFixed(4)),
        estimatedTotalCostUsd: Number(mTotalCost.toFixed(2)),
        estimatedProfitUsd: Number((mRev.cashRevenueUsd - mTotalCost).toFixed(2)),
        providerBilledUsd: snap?.providerBilledTotalUsd ?? null,
      });
    }

    const latestSnap = engine.billingSnapshots[toMonthKey(range.endDate)];

    res.json({
      range: { preset: range.preset, label: range.label, startDay: range.startDay, endDay: range.endDay },
      summary: {
        actualCashRevenueUsd: rev.cashRevenueUsd,
        normalizedRevenueUsd: rev.normalizedMonthlyUsd,
        paidOrdersCount: rev.paidOrdersCount,
        estimatedR2CostUsd: r2.totalR2CostUsd,
        estimatedTotalCostUsd: totalEstimatedCostUsd,
        estimatedProfitUsd,
        profitMarginPct,
        providerBilledR2Usd: latestSnap?.providerBilledTotalUsd ?? null,
        providerBilledSource: latestSnap?.source || 'application_estimated',
      },
      costComponents: {
        r2Storage: r2.storageCostUsd,
        r2Operations: r2.totalOperationsCostUsd,
        hosting: hostingCostUsd,
        database: databaseCostUsd,
        paymentFees: paymentFeesUsd,
        otherFixed: otherFixedUsd,
        customExpenses: customExpensesUsd,
      },
      expenses: engine.infraCosts.slice(0, 100),
      monthlyTrend,
      disclaimer:
        'Actual Revenue reflects verified Payoza orders. Infrastructure costs and Profit figures are internal estimates unless reconciled against a provider invoice.',
    });
  });

  app.post('/api/admin/monitoring/expenses', requireAdmin, (req: AuthedReq, res: Response) => {
    const allowedCats = new Set(['hosting', 'database', 'cdn', 'domain', 'email', 'monitoring', 'other']);
    const rawCat = String(req.body?.category || 'other').toLowerCase();
    const category = (allowedCats.has(rawCat) ? rawCat : 'other') as InfrastructureCostExpense['category'];
    const amountUsd = Number(req.body?.amountUsd);
    if (!Number.isFinite(amountUsd) || amountUsd < 0 || amountUsd > 1_000_000) {
      res.status(400).json({ error: 'Valid non-negative amountUsd required.' });
      return;
    }
    const expense = engine.addExpense(
      {
        monthKey: typeof req.body?.monthKey === 'string' ? req.body.monthKey : toMonthKey(),
        category,
        description: String(req.body?.description || ''),
        amountUsd,
      },
      req.user!.email
    );
    deps.persistMonitoringNow();
    deps.recordAudit(req.user!.email, 'infra_expense_added', expense.id, `${expense.category}: $${expense.amountUsd} (${expense.monthKey})`);
    res.status(201).json({ expense });
  });

  app.delete('/api/admin/monitoring/expenses/:id', requireAdmin, (req: AuthedReq, res: Response) => {
    const ok = engine.deleteExpense(String(req.params.id || ''));
    if (!ok) {
      res.status(404).json({ error: 'Expense not found' });
      return;
    }
    deps.persistMonitoringNow();
    deps.recordAudit(req.user!.email, 'infra_expense_deleted', String(req.params.id), 'Removed custom infrastructure expense');
    res.json({ deleted: true });
  });

  // ---- 8. Alerts & Threshold Configuration ----
  app.get('/api/admin/monitoring/alerts', requireAdmin, (req: AuthedReq, res: Response) => {
    const severity = typeof req.query.severity === 'string' ? req.query.severity.toLowerCase() : 'all';
    const status = typeof req.query.status === 'string' ? req.query.status.toLowerCase() : 'all';
    let items = engine.alerts;
    if (severity !== 'all') items = items.filter((a) => a.severity === severity);
    if (status !== 'all') items = items.filter((a) => a.status === status);
    res.json({
      items: items.slice(0, 200),
      thresholds: engine.alertThresholds,
      counts: {
        open: engine.alerts.filter((a) => a.status === 'open').length,
        critical: engine.alerts.filter((a) => a.status === 'open' && a.severity === 'critical').length,
        warning: engine.alerts.filter((a) => a.status === 'open' && a.severity === 'warning').length,
        info: engine.alerts.filter((a) => a.status === 'open' && a.severity === 'info').length,
      },
    });
  });

  app.patch('/api/admin/monitoring/alerts/:alertId', requireAdmin, (req: AuthedReq, res: Response) => {
    const alertId = String(req.params.alertId || '');
    const alert = engine.alerts.find((a) => a.id === alertId);
    if (!alert) {
      res.status(404).json({ error: 'Alert not found' });
      return;
    }
    const nextStatus = req.body?.status;
    if (nextStatus === 'open' || nextStatus === 'acknowledged' || nextStatus === 'resolved') {
      alert.status = nextStatus;
      alert.updatedAt = new Date().toISOString();
      if (nextStatus !== 'open') alert.acknowledgedBy = req.user!.email;
      deps.persistMonitoringNow();
    }
    res.json({ alert });
  });

  app.put('/api/admin/monitoring/alert-thresholds', requireAdmin, (req: AuthedReq, res: Response) => {
    engine.alertThresholds = sanitizeAlertThresholdsPatch(
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {},
      engine.alertThresholds,
      req.user!.email
    );
    deps.persistMonitoringNow();
    deps.recordAudit(req.user!.email, 'alert_thresholds_updated', 'monitoring_alerts', 'Updated automated alert thresholds');
    res.json({ thresholds: engine.alertThresholds });
  });

  app.post('/api/admin/monitoring/recompute', requireAdmin, async (req: AuthedReq, res: Response) => {
    const fsUsers = await fetchAdminUsers(req);
    const merged = buildMergedCustomers(fsUsers, deps);
    const result = runMonitoringRecompute(merged);
    deps.recordAudit(
      req.user!.email,
      'monitoring_recomputed',
      'usage_monitoring',
      `Recomputed aggregates across ${result.filesCount} files; ${result.triggeredAlerts} alerts evaluated`
    );
    res.json({ ok: true, ...result });
  });

  // ---- 9. Infrastructure Pricing & Effective-Dated History ----
  app.get('/api/admin/monitoring/pricing', requireAdmin, (_req: AuthedReq, res: Response) => {
    res.json({
      pricing: engine.pricing,
      history: engine.pricingHistory,
    });
  });

  app.put('/api/admin/monitoring/pricing', requireAdmin, (req: AuthedReq, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const note = typeof body.note === 'string' ? body.note : 'Updated infrastructure pricing assumptions';
    const effectiveFrom = typeof body.effectiveFrom === 'string' ? body.effectiveFrom : undefined;
    const updated = engine.updatePricing(body, req.user!.email, note, effectiveFrom);
    deps.persistMonitoringNow();
    deps.recordAudit(
      req.user!.email,
      'infra_pricing_updated',
      'infrastructure_pricing',
      `Storage $${updated.r2StoragePricePerGbMonth}/GB · Class A $${updated.r2ClassAPricePerMillion}/M · Class B $${updated.r2ClassBPricePerMillion}/M`
    );
    res.json({ pricing: updated, history: engine.pricingHistory });
  });

  // ---- 10. Customer Self-Service Usage & Billing Endpoint (NO provider costs or global data!) ----
  app.get('/api/me/usage', requireAuth, (req: AuthedReq, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const files = deps.getFiles().filter((f) => f.ownerId === uid);
    const driveFiles = files.filter((f) => f.source !== 'api');
    const apiFiles = files.filter((f) => f.source === 'api');
    const driveStorageBytes = driveFiles.reduce((a, f) => a + (f.sizeBytes || 0), 0);
    const s3StorageBytes = apiFiles.reduce((a, f) => a + (f.sizeBytes || 0), 0);
    const usedBytes = driveStorageBytes + s3StorageBytes;

    const userPaidOrders = deps
      .getOrders()
      .filter((o) => o.uid === uid && o.status === 'paid')
      .sort((a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime());
    const activeOrder = userPaidOrders.find((o) => deps.isOrderActive(o)) || null;
    const latestPaidOrder = userPaidOrders[0] || null;
    const quotaOverride = deps.getUserQuotaOverride(uid);
    const plans = deps.getPlans();

    const quotaBytes = Math.max(deps.getFreeQuotaBytes(), activeOrder?.quotaBytes || 0, quotaOverride || 0);
    const freePlan = plans.find((p) => p.id === 'free');
    const activePlanSpec = activeOrder
      ? plans.find((p) => p.id === activeOrder.planId)
      : [...plans].sort((a, b) => b.quotaBytes - a.quotaBytes).find((p) => quotaBytes >= p.quotaBytes) || freePlan;

    const remainingBytes = Math.max(0, quotaBytes - usedBytes);
    const usagePct = quotaBytes > 0 ? Number(((usedBytes / quotaBytes) * 100).toFixed(2)) : 0;

    const subscriptionStatus: 'active' | 'expired' | 'free' = activeOrder
      ? 'active'
      : latestPaidOrder
        ? 'expired'
        : 'free';

    // Build 6-month customer-only usage history from real events
    const monthOrder: string[] = [];
    const monthMap = new Map<
      string,
      { month: string; uploads: number; downloads: number; uploadBytes: number; downloadBytes: number; apiRequests: number }
    >();
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const m = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = toMonthKey(m);
      monthOrder.push(key);
      monthMap.set(key, { month: key, uploads: 0, downloads: 0, uploadBytes: 0, downloadBytes: 0, apiRequests: 0 });
    }
    for (const ev of engine.events) {
      if (ev.ownerId !== uid) continue;
      const bucket = monthMap.get(ev.monthKey);
      if (!bucket) continue;
      if ((ev.source === 'drive' && ev.operationType === 'upload' && ev.success) || (ev.source === 's3_api' && ev.operationType === 'api_put' && ev.success)) {
        bucket.uploads += 1;
        bucket.uploadBytes += ev.bytes;
      } else if (((ev.source === 'drive' || ev.source === 'share') && ev.operationType === 'download' && ev.success) || ((ev.source === 's3_api' || ev.source === 'cdn') && ev.operationType === 'api_get' && ev.success)) {
        bucket.downloads += 1;
        bucket.downloadBytes += ev.bytes;
      }
      if (ev.source === 's3_api' || ev.source === 'cdn') {
        bucket.apiRequests += 1;
      }
    }

    // Customer-safe alerts (storage 80% / 95% / 100% + subscription status)
    const customerAlerts: Array<{ severity: 'warning' | 'critical'; title: string; message: string }> = [];
    if (usagePct >= 100) {
      customerAlerts.push({
        severity: 'critical',
        title: 'Storage limit reached (100%)',
        message: 'New uploads across Cloud Drive and Developer API are paused until you delete files or upgrade your plan.',
      });
    } else if (usagePct >= 95) {
      customerAlerts.push({
        severity: 'critical',
        title: `Storage critical (${usagePct.toFixed(1)}%)`,
        message: 'You are almost out of shared storage space. Upgrade now to avoid interrupted uploads.',
      });
    } else if (usagePct >= 80) {
      customerAlerts.push({
        severity: 'warning',
        title: `Storage warning (${usagePct.toFixed(1)}%)`,
        message: 'You have used over 80% of your combined Cloud Drive and Developer API storage quota.',
      });
    }
    if (subscriptionStatus === 'expired' && latestPaidOrder) {
      customerAlerts.push({
        severity: 'warning',
        title: `Subscription expired (${latestPaidOrder.planId.toUpperCase()})`,
        message: 'Your existing files remain safe. Renew your plan to restore expanded storage and resume uploads.',
      });
    }

    const cs = engine.customerStats[uid];
    const recentEvents = engine.events
      .filter((ev) => ev.ownerId === uid && (ev.source === 'drive' || ev.source === 's3_api' || ev.source === 'cdn'))
      .slice(-50)
      .reverse()
      .map((ev) => ({
        id: ev.id,
        source: ev.source,
        operationType: ev.operationType,
        bytes: ev.bytes,
        statusCode: ev.statusCode,
        success: ev.success,
        bucketTag: ev.bucketTag || null,
        timestamp: ev.timestamp,
      }));

    res.json({
      plan: {
        id: activePlanSpec?.id || 'free',
        name: activePlanSpec?.nameEn || 'Free',
        monthlyUsd: activePlanSpec?.monthlyUsd ?? 0,
        quotaBytes,
        maxUploadBytes: activePlanSpec?.maxUploadBytes || 100 * 1024 * 1024,
      },
      subscription: {
        status: subscriptionStatus,
        billingCycle: activeOrder?.billingCycle || latestPaidOrder?.billingCycle || 'monthly',
        renewalDate: activeOrder?.subscriptionExpiresAt || null,
        expiresAt: activeOrder?.subscriptionExpiresAt || latestPaidOrder?.subscriptionExpiresAt || null,
      },
      usedBytes,
      quotaBytes,
      remainingBytes,
      usagePct,
      driveStorageBytes,
      driveFileCount: driveFiles.length,
      s3StorageBytes,
      s3ObjectCount: apiFiles.length,
      fileCount: files.length,
      driveActivity: {
        uploads: cs?.uploads || 0,
        downloads: cs?.downloads || 0,
        deletes: cs?.deletes || 0,
        previews: cs?.previews || 0,
        shares: cs?.shares || 0,
        uploadBytes: cs?.uploadBytes || 0,
        downloadBytes: cs?.downloadBytes || 0,
      },
      apiActivity: {
        requests: cs?.apiRequests || 0,
        success: cs?.apiSuccess || 0,
        failed: cs?.apiFailed || 0,
      },
      monthlyHistory: monthOrder.map((k) => monthMap.get(k)!),
      alerts: customerAlerts,
      recentActivity: recentEvents,
    });
  });
}
