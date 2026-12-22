import crypto from 'crypto';

export type UsageEventSource = 'drive' | 's3_api' | 'cdn' | 'r2_sdk' | 'share' | 'system';

export type UsageOperationType =
  | 'upload'
  | 'download'
  | 'delete'
  | 'preview'
  | 'share'
  | 'list'
  | 'head'
  | 'copy'
  | 'quota'
  | 'api_put'
  | 'api_get'
  | 'api_delete'
  | 'api_list'
  | 'r2_put'
  | 'r2_get'
  | 'r2_head'
  | 'r2_copy'
  | 'r2_delete'
  | 'rate_limit';

export type UsageDataSource = 'app_tracked' | 'app_tracked_r2_sdk' | 'provider_actual' | 'reconciled';

export interface UsageEventRecord {
  id: string;
  idempotencyKey: string;
  ownerId: string | null;
  source: UsageEventSource;
  operationType: UsageOperationType;
  dataSource: UsageDataSource;
  isBillableR2Op: boolean;
  r2OpClass: 'class_a' | 'class_b' | 'free' | 'none';
  bytes: number;
  success: boolean;
  statusCode: number;
  storageKey?: string;
  bucketTag?: string;
  apiKeyId?: string;
  apiKeyPrefix?: string;
  endpoint?: string;
  errorCode?: string;
  timestamp: string;
  dayKey: string;
  monthKey: string;
}

export interface DailyUsageAggregate {
  dayKey: string;
  monthKey: string;
  driveUploads: number;
  driveDownloads: number;
  driveDeletes: number;
  drivePreviews: number;
  driveShares: number;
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
  r2DeleteOps: number;
  r2FailedOps: number;
  systemR2Ops: number;
  storageBytesSnapshot: number;
  storageGrowthBytes: number;
  updatedAt: string;
}

export interface CustomerUsageStats {
  ownerId: string;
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
  r2DeleteOps: number;
  bucketUsage: Record<string, { files: number; bytes: number; requests: number }>;
  lastActivityAt: string | null;
  lastApiActivityAt: string | null;
}

export interface InfrastructurePricingConfig {
  r2StoragePricePerGbMonth: number;
  r2ClassAPricePerMillion: number;
  r2ClassBPricePerMillion: number;
  r2EgressPricePerGb: number;
  freeStorageGbMonth: number;
  freeClassAOpsMonthly: number;
  freeClassBOpsMonthly: number;
  monthlyHostingCostUsd: number;
  monthlyDatabaseCostUsd: number;
  paymentFeePercent: number;
  paymentFixedFeeUsd: number;
  otherMonthlyExpensesUsd: number;
  otherExpenseLabel: string;
  effectiveFrom: string;
  updatedBy: string;
  updatedAt: string;
}

export interface PricingHistoryEntry {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  note: string;
  updatedBy: string;
  createdAt: string;
  pricing: Omit<InfrastructurePricingConfig, 'effectiveFrom' | 'updatedBy' | 'updatedAt'>;
}

export interface InfrastructureCostExpense {
  id: string;
  monthKey: string;
  category: 'hosting' | 'database' | 'cdn' | 'domain' | 'email' | 'monitoring' | 'other';
  description: string;
  amountUsd: number;
  createdBy: string;
  createdAt: string;
}

export type AlertSeverity = 'info' | 'warning' | 'critical';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';

export interface MonitoringAlertRecord {
  id: string;
  dedupeKey: string;
  type:
    | 'storage_quota_80'
    | 'storage_quota_95'
    | 'storage_quota_100'
    | 'api_threshold'
    | 'traffic_spike'
    | 'cost_increase'
    | 'api_abuse'
    | 'storage_growth'
    | 'subscription_expired';
  severity: AlertSeverity;
  status: AlertStatus;
  ownerId: string | null;
  ownerEmail?: string;
  title: string;
  message: string;
  metricValue: number;
  thresholdValue: number;
  unit: string;
  createdAt: string;
  updatedAt: string;
  acknowledgedBy?: string;
}

export interface AlertThresholdsConfig {
  quotaWarningPct: number;
  quotaCriticalPct: number;
  apiDailyRequestsThreshold: number;
  apiFailureRatePctThreshold: number;
  trafficDailyGbThreshold: number;
  monthlyInfraCostUsdThreshold: number;
  dailyStorageGrowthGbThreshold: number;
  updatedBy: string;
  updatedAt: string;
}

export interface BillingUsageSnapshot {
  monthKey: string;
  source: 'application_estimated' | 'provider_actual' | 'reconciled';
  appEstimatedStorageGb: number;
  appEstimatedClassAOps: number;
  appEstimatedClassBOps: number;
  appEstimatedR2CostUsd: number;
  providerBilledStorageGb: number | null;
  providerBilledClassAOps: number | null;
  providerBilledClassBOps: number | null;
  providerBilledTotalUsd: number | null;
  invoiceRef: string;
  notes: string;
  reconciledBy: string | null;
  reconciledAt: string | null;
  updatedAt: string;
}

export interface MonitoringPersistedState {
  events: UsageEventRecord[];
  dailyAggregates: Record<string, DailyUsageAggregate>;
  customerStats: Record<string, CustomerUsageStats>;
  pricing: InfrastructurePricingConfig;
  pricingHistory: PricingHistoryEntry[];
  infraCosts: InfrastructureCostExpense[];
  alerts: MonitoringAlertRecord[];
  alertThresholds: AlertThresholdsConfig;
  billingSnapshots: Record<string, BillingUsageSnapshot>;
}

const GB_BYTES = 1024 * 1024 * 1024;
const MAX_STORED_EVENTS = 12000;
const MAX_STORED_ALERTS = 300;
const MAX_IDEMPOTENCY_CACHE = 30000;

export function toDayKey(dateOrIso?: Date | string): string {
  const d = dateOrIso ? (dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso)) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

export function toMonthKey(dateOrIso?: Date | string): string {
  return toDayKey(dateOrIso).slice(0, 7);
}

export function getDefaultInfraPricing(): InfrastructurePricingConfig {
  const nowIso = new Date().toISOString();
  return {
    r2StoragePricePerGbMonth: 0.0185,
    r2ClassAPricePerMillion: 4.5,
    r2ClassBPricePerMillion: 0.36,
    r2EgressPricePerGb: 0,
    freeStorageGbMonth: 10,
    freeClassAOpsMonthly: 1_000_000,
    freeClassBOpsMonthly: 10_000_000,
    monthlyHostingCostUsd: 0,
    monthlyDatabaseCostUsd: 0,
    paymentFeePercent: 0,
    paymentFixedFeeUsd: 0,
    otherMonthlyExpensesUsd: 0,
    otherExpenseLabel: '',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    updatedBy: 'system-default',
    updatedAt: nowIso,
  };
}

export function getDefaultAlertThresholds(): AlertThresholdsConfig {
  return {
    quotaWarningPct: 80,
    quotaCriticalPct: 95,
    apiDailyRequestsThreshold: 10_000,
    apiFailureRatePctThreshold: 25,
    trafficDailyGbThreshold: 50,
    monthlyInfraCostUsdThreshold: 50,
    dailyStorageGrowthGbThreshold: 25,
    updatedBy: 'system-default',
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizePricingPatch(
  raw: Record<string, unknown>,
  current: InfrastructurePricingConfig
): Omit<InfrastructurePricingConfig, 'effectiveFrom' | 'updatedBy' | 'updatedAt'> {
  const num = (key: string, fallback: number, min: number, max: number) => {
    if (raw[key] === undefined || raw[key] === null || raw[key] === '') return fallback;
    const v = Number(raw[key]);
    if (!Number.isFinite(v)) return fallback;
    return Math.min(max, Math.max(min, v));
  };
  return {
    r2StoragePricePerGbMonth: Number(num('r2StoragePricePerGbMonth', current.r2StoragePricePerGbMonth, 0, 10).toFixed(6)),
    r2ClassAPricePerMillion: Number(num('r2ClassAPricePerMillion', current.r2ClassAPricePerMillion, 0, 500).toFixed(4)),
    r2ClassBPricePerMillion: Number(num('r2ClassBPricePerMillion', current.r2ClassBPricePerMillion, 0, 500).toFixed(4)),
    r2EgressPricePerGb: Number(num('r2EgressPricePerGb', current.r2EgressPricePerGb, 0, 10).toFixed(6)),
    freeStorageGbMonth: Number(num('freeStorageGbMonth', current.freeStorageGbMonth, 0, 1_000_000).toFixed(2)),
    freeClassAOpsMonthly: Math.round(num('freeClassAOpsMonthly', current.freeClassAOpsMonthly, 0, 1_000_000_000)),
    freeClassBOpsMonthly: Math.round(num('freeClassBOpsMonthly', current.freeClassBOpsMonthly, 0, 10_000_000_000)),
    monthlyHostingCostUsd: Number(num('monthlyHostingCostUsd', current.monthlyHostingCostUsd, 0, 1_000_000).toFixed(2)),
    monthlyDatabaseCostUsd: Number(num('monthlyDatabaseCostUsd', current.monthlyDatabaseCostUsd, 0, 1_000_000).toFixed(2)),
    paymentFeePercent: Number(num('paymentFeePercent', current.paymentFeePercent, 0, 50).toFixed(3)),
    paymentFixedFeeUsd: Number(num('paymentFixedFeeUsd', current.paymentFixedFeeUsd, 0, 100).toFixed(4)),
    otherMonthlyExpensesUsd: Number(num('otherMonthlyExpensesUsd', current.otherMonthlyExpensesUsd, 0, 1_000_000).toFixed(2)),
    otherExpenseLabel:
      typeof raw.otherExpenseLabel === 'string'
        ? raw.otherExpenseLabel.trim().slice(0, 120)
        : current.otherExpenseLabel,
  };
}

export function sanitizeAlertThresholdsPatch(
  raw: Record<string, unknown>,
  current: AlertThresholdsConfig,
  updatedBy: string
): AlertThresholdsConfig {
  const num = (key: string, fallback: number, min: number, max: number) => {
    if (raw[key] === undefined || raw[key] === null || raw[key] === '') return fallback;
    const v = Number(raw[key]);
    if (!Number.isFinite(v)) return fallback;
    return Math.min(max, Math.max(min, v));
  };
  const warn = Math.round(num('quotaWarningPct', current.quotaWarningPct, 10, 98));
  const crit = Math.max(warn + 1, Math.round(num('quotaCriticalPct', current.quotaCriticalPct, 20, 100)));
  return {
    quotaWarningPct: warn,
    quotaCriticalPct: Math.min(100, crit),
    apiDailyRequestsThreshold: Math.round(num('apiDailyRequestsThreshold', current.apiDailyRequestsThreshold, 10, 50_000_000)),
    apiFailureRatePctThreshold: Number(num('apiFailureRatePctThreshold', current.apiFailureRatePctThreshold, 1, 100).toFixed(1)),
    trafficDailyGbThreshold: Number(num('trafficDailyGbThreshold', current.trafficDailyGbThreshold, 0.1, 100_000).toFixed(2)),
    monthlyInfraCostUsdThreshold: Number(num('monthlyInfraCostUsdThreshold', current.monthlyInfraCostUsdThreshold, 0.1, 1_000_000).toFixed(2)),
    dailyStorageGrowthGbThreshold: Number(num('dailyStorageGrowthGbThreshold', current.dailyStorageGrowthGbThreshold, 0.1, 100_000).toFixed(2)),
    updatedBy: updatedBy.slice(0, 120),
    updatedAt: new Date().toISOString(),
  };
}

export function createEmptyDailyAggregate(dayKey: string): DailyUsageAggregate {
  return {
    dayKey,
    monthKey: dayKey.slice(0, 7),
    driveUploads: 0,
    driveDownloads: 0,
    driveDeletes: 0,
    drivePreviews: 0,
    driveShares: 0,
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
    r2FailedOps: 0,
    systemR2Ops: 0,
    storageBytesSnapshot: 0,
    storageGrowthBytes: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function createEmptyCustomerStats(ownerId: string): CustomerUsageStats {
  return {
    ownerId,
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
    lastActivityAt: null,
    lastApiActivityAt: null,
  };
}

export function resolvePricingForPeriod(
  periodEndIso: string,
  active: InfrastructurePricingConfig,
  history: PricingHistoryEntry[]
): Omit<InfrastructurePricingConfig, 'effectiveFrom' | 'updatedBy' | 'updatedAt'> {
  const targetMs = new Date(periodEndIso).getTime();
  const sorted = [...history].sort(
    (a, b) => new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime()
  );
  for (const entry of sorted) {
    const startMs = new Date(entry.effectiveFrom).getTime();
    const endMs = entry.effectiveTo ? new Date(entry.effectiveTo).getTime() : Infinity;
    if (targetMs >= startMs && targetMs <= endMs) {
      return entry.pricing;
    }
  }
  return {
    r2StoragePricePerGbMonth: active.r2StoragePricePerGbMonth,
    r2ClassAPricePerMillion: active.r2ClassAPricePerMillion,
    r2ClassBPricePerMillion: active.r2ClassBPricePerMillion,
    r2EgressPricePerGb: active.r2EgressPricePerGb,
    freeStorageGbMonth: active.freeStorageGbMonth,
    freeClassAOpsMonthly: active.freeClassAOpsMonthly,
    freeClassBOpsMonthly: active.freeClassBOpsMonthly,
    monthlyHostingCostUsd: active.monthlyHostingCostUsd,
    monthlyDatabaseCostUsd: active.monthlyDatabaseCostUsd,
    paymentFeePercent: active.paymentFeePercent,
    paymentFixedFeeUsd: active.paymentFixedFeeUsd,
    otherMonthlyExpensesUsd: active.otherMonthlyExpensesUsd,
    otherExpenseLabel: active.otherExpenseLabel,
  };
}

export interface AccountR2CostBreakdown {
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
  egressGb: number;
  egressCostUsd: number;
  totalOperationsCostUsd: number;
  totalR2CostUsd: number;
  prorationFactor: number;
}

/**
 * Applies Cloudflare R2 free-tier allowances ONCE at the account billing scope
 * (never subtracted separately per customer).
 */
export function computeAccountLevelR2Cost(
  params: {
    storageGb: number;
    classAOps: number;
    classBOps: number;
    egressGb: number;
    periodDays: number;
  },
  pricing: Omit<InfrastructurePricingConfig, 'effectiveFrom' | 'updatedBy' | 'updatedAt'>
): AccountR2CostBreakdown {
  const days = Math.max(1, Math.min(366, params.periodDays));
  const prorationFactor = Math.min(12, days / 30);

  const storageGb = Math.max(0, params.storageGb);
  const freeStorageGbApplied = Math.min(storageGb, Math.max(0, pricing.freeStorageGbMonth));
  const billableStorageGb = Math.max(0, storageGb - pricing.freeStorageGbMonth);
  const storageCostUsd = billableStorageGb * pricing.r2StoragePricePerGbMonth * prorationFactor;

  const classAOps = Math.max(0, params.classAOps);
  const proratedFreeA = Math.round(pricing.freeClassAOpsMonthly * prorationFactor);
  const freeClassAOpsApplied = Math.min(classAOps, proratedFreeA);
  const billableClassAOps = Math.max(0, classAOps - proratedFreeA);
  const classACostUsd = (billableClassAOps / 1_000_000) * pricing.r2ClassAPricePerMillion;

  const classBOps = Math.max(0, params.classBOps);
  const proratedFreeB = Math.round(pricing.freeClassBOpsMonthly * prorationFactor);
  const freeClassBOpsApplied = Math.min(classBOps, proratedFreeB);
  const billableClassBOps = Math.max(0, classBOps - proratedFreeB);
  const classBCostUsd = (billableClassBOps / 1_000_000) * pricing.r2ClassBPricePerMillion;

  const egressGb = Math.max(0, params.egressGb);
  const egressCostUsd = egressGb * pricing.r2EgressPricePerGb;

  const totalOperationsCostUsd = classACostUsd + classBCostUsd;
  const totalR2CostUsd = storageCostUsd + totalOperationsCostUsd + egressCostUsd;

  return {
    totalStorageGb: Number(storageGb.toFixed(6)),
    freeStorageGbApplied: Number(freeStorageGbApplied.toFixed(6)),
    billableStorageGb: Number(billableStorageGb.toFixed(6)),
    storageCostUsd: Number(storageCostUsd.toFixed(6)),
    totalClassAOps: classAOps,
    freeClassAOpsApplied,
    billableClassAOps,
    classACostUsd: Number(classACostUsd.toFixed(6)),
    totalClassBOps: classBOps,
    freeClassBOpsApplied,
    billableClassBOps,
    classBCostUsd: Number(classBCostUsd.toFixed(6)),
    egressGb: Number(egressGb.toFixed(6)),
    egressCostUsd: Number(egressCostUsd.toFixed(6)),
    totalOperationsCostUsd: Number(totalOperationsCostUsd.toFixed(6)),
    totalR2CostUsd: Number(totalR2CostUsd.toFixed(6)),
    prorationFactor: Number(prorationFactor.toFixed(4)),
  };
}

export function resolveDateRange(
  preset: string | undefined,
  customStart?: string,
  customEnd?: string
): {
  preset: string;
  startDate: Date;
  endDate: Date;
  startDay: string;
  endDay: string;
  periodDays: number;
  label: string;
} {
  const now = new Date();
  const utcTodayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const utcTodayEnd = new Date(utcTodayStart.getTime() + 24 * 60 * 60 * 1000 - 1);

  let startDate = utcTodayStart;
  let endDate = utcTodayEnd;
  let normalizedPreset = (preset || '30d').toLowerCase();
  let label = 'Last 30 Days';

  if (normalizedPreset === 'today') {
    startDate = utcTodayStart;
    endDate = utcTodayEnd;
    label = 'Today';
  } else if (normalizedPreset === '7d') {
    startDate = new Date(utcTodayStart.getTime() - 6 * 86_400_000);
    endDate = utcTodayEnd;
    label = 'Last 7 Days';
  } else if (normalizedPreset === 'this_month') {
    startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    endDate = utcTodayEnd;
    label = 'This Month';
  } else if (normalizedPreset === 'last_month') {
    startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999));
    label = 'Last Month';
  } else if (normalizedPreset === 'custom' && customStart && customEnd) {
    const s = new Date(`${customStart.slice(0, 10)}T00:00:00.000Z`);
    const e = new Date(`${customEnd.slice(0, 10)}T23:59:59.999Z`);
    if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && s.getTime() <= e.getTime()) {
      const clampedMs = Math.min(e.getTime() - s.getTime(), 366 * 86_400_000);
      startDate = s;
      endDate = new Date(s.getTime() + clampedMs);
      label = `${toDayKey(startDate)} to ${toDayKey(endDate)}`;
    } else {
      normalizedPreset = '30d';
      startDate = new Date(utcTodayStart.getTime() - 29 * 86_400_000);
      label = 'Last 30 Days';
    }
  } else {
    normalizedPreset = '30d';
    startDate = new Date(utcTodayStart.getTime() - 29 * 86_400_000);
    endDate = utcTodayEnd;
    label = 'Last 30 Days';
  }

  const periodDays = Math.max(1, Math.round((endDate.getTime() - startDate.getTime() + 1) / 86_400_000));
  return {
    preset: normalizedPreset,
    startDate,
    endDate,
    startDay: toDayKey(startDate),
    endDay: toDayKey(endDate),
    periodDays,
    label,
  };
}

export function enumerateDayKeys(startDay: string, endDay: string): string[] {
  const out: string[] = [];
  const s = new Date(`${startDay}T00:00:00.000Z`);
  const e = new Date(`${endDay}T00:00:00.000Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || s > e) return out;
  const cursor = new Date(s.getTime());
  let guard = 0;
  while (cursor <= e && guard < 370) {
    out.push(toDayKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return out;
}

export class UsageMonitoringEngine {
  public events: UsageEventRecord[] = [];
  public dailyAggregates: Record<string, DailyUsageAggregate> = {};
  public customerStats: Record<string, CustomerUsageStats> = {};
  public pricing: InfrastructurePricingConfig;
  public pricingHistory: PricingHistoryEntry[];
  public infraCosts: InfrastructureCostExpense[];
  public alerts: MonitoringAlertRecord[];
  public alertThresholds: AlertThresholdsConfig;
  public billingSnapshots: Record<string, BillingUsageSnapshot>;

  private seenIdempotencyKeys = new Set<string>();
  private onDirty: () => void;

  constructor(initial: Partial<MonitoringPersistedState> | null, onDirty: () => void) {
    this.onDirty = onDirty;
    this.events = Array.isArray(initial?.events) ? initial.events : [];
    this.dailyAggregates =
      initial?.dailyAggregates && typeof initial.dailyAggregates === 'object'
        ? initial.dailyAggregates
        : {};
    this.customerStats =
      initial?.customerStats && typeof initial.customerStats === 'object'
        ? initial.customerStats
        : {};
    this.pricing = initial?.pricing
      ? { ...getDefaultInfraPricing(), ...initial.pricing }
      : getDefaultInfraPricing();
    this.pricingHistory = Array.isArray(initial?.pricingHistory) && initial.pricingHistory.length > 0
      ? initial.pricingHistory
      : [
          {
            id: 'ph_initial',
            effectiveFrom: this.pricing.effectiveFrom,
            effectiveTo: null,
            note: 'Initial configurable Cloudflare R2 pricing assumptions',
            updatedBy: 'system-default',
            createdAt: this.pricing.updatedAt,
            pricing: {
              r2StoragePricePerGbMonth: this.pricing.r2StoragePricePerGbMonth,
              r2ClassAPricePerMillion: this.pricing.r2ClassAPricePerMillion,
              r2ClassBPricePerMillion: this.pricing.r2ClassBPricePerMillion,
              r2EgressPricePerGb: this.pricing.r2EgressPricePerGb,
              freeStorageGbMonth: this.pricing.freeStorageGbMonth,
              freeClassAOpsMonthly: this.pricing.freeClassAOpsMonthly,
              freeClassBOpsMonthly: this.pricing.freeClassBOpsMonthly,
              monthlyHostingCostUsd: this.pricing.monthlyHostingCostUsd,
              monthlyDatabaseCostUsd: this.pricing.monthlyDatabaseCostUsd,
              paymentFeePercent: this.pricing.paymentFeePercent,
              paymentFixedFeeUsd: this.pricing.paymentFixedFeeUsd,
              otherMonthlyExpensesUsd: this.pricing.otherMonthlyExpensesUsd,
              otherExpenseLabel: this.pricing.otherExpenseLabel,
            },
          },
        ];
    this.infraCosts = Array.isArray(initial?.infraCosts) ? initial.infraCosts : [];
    this.alerts = Array.isArray(initial?.alerts) ? initial.alerts : [];
    this.alertThresholds = initial?.alertThresholds
      ? { ...getDefaultAlertThresholds(), ...initial.alertThresholds }
      : getDefaultAlertThresholds();
    this.billingSnapshots =
      initial?.billingSnapshots && typeof initial.billingSnapshots === 'object'
        ? initial.billingSnapshots
        : {};

    for (const ev of this.events) {
      if (ev.idempotencyKey) this.seenIdempotencyKeys.add(ev.idempotencyKey);
    }
  }

  public toPersistedState(): MonitoringPersistedState {
    return {
      events: this.events,
      dailyAggregates: this.dailyAggregates,
      customerStats: this.customerStats,
      pricing: this.pricing,
      pricingHistory: this.pricingHistory,
      infraCosts: this.infraCosts,
      alerts: this.alerts,
      alertThresholds: this.alertThresholds,
      billingSnapshots: this.billingSnapshots,
    };
  }

  public hydrateIfEmpty(remote: Partial<MonitoringPersistedState> | null): boolean {
    if (!remote || typeof remote !== 'object') return false;
    if (this.events.length > 0 || Object.keys(this.dailyAggregates).length > 0) return false;
    let changed = false;
    if (Array.isArray(remote.events) && remote.events.length > 0) {
      this.events = remote.events.slice(-MAX_STORED_EVENTS);
      for (const ev of this.events) {
        if (ev.idempotencyKey) this.seenIdempotencyKeys.add(ev.idempotencyKey);
      }
      changed = true;
    }
    if (remote.dailyAggregates && Object.keys(remote.dailyAggregates).length > 0) {
      this.dailyAggregates = remote.dailyAggregates;
      changed = true;
    }
    if (remote.customerStats && Object.keys(remote.customerStats).length > 0) {
      this.customerStats = remote.customerStats;
      changed = true;
    }
    if (remote.pricing) {
      this.pricing = { ...getDefaultInfraPricing(), ...remote.pricing };
      changed = true;
    }
    if (Array.isArray(remote.pricingHistory) && remote.pricingHistory.length > 0) {
      this.pricingHistory = remote.pricingHistory;
      changed = true;
    }
    if (Array.isArray(remote.infraCosts) && remote.infraCosts.length > 0) {
      this.infraCosts = remote.infraCosts;
      changed = true;
    }
    if (Array.isArray(remote.alerts) && remote.alerts.length > 0) {
      this.alerts = remote.alerts.slice(0, MAX_STORED_ALERTS);
      changed = true;
    }
    if (remote.alertThresholds) {
      this.alertThresholds = { ...getDefaultAlertThresholds(), ...remote.alertThresholds };
      changed = true;
    }
    if (remote.billingSnapshots && Object.keys(remote.billingSnapshots).length > 0) {
      this.billingSnapshots = remote.billingSnapshots;
      changed = true;
    }
    return changed;
  }

  public recordEvent(input: {
    idempotencyKey?: string;
    ownerId?: string | null;
    source: UsageEventSource;
    operationType: UsageOperationType;
    dataSource?: UsageDataSource;
    isBillableR2Op?: boolean;
    r2OpClass?: 'class_a' | 'class_b' | 'free' | 'none';
    bytes?: number;
    success?: boolean;
    statusCode?: number;
    storageKey?: string;
    bucketTag?: string;
    apiKeyId?: string;
    apiKeyPrefix?: string;
    endpoint?: string;
    errorCode?: string;
    timestamp?: string;
  }): { recorded: boolean; event?: UsageEventRecord } {
    const idempotencyKey = (
      input.idempotencyKey ||
      `${input.source}:${input.operationType}:${input.ownerId || 'sys'}:${input.storageKey || ''}:${Date.now()}:${crypto.randomBytes(4).toString('hex')}`
    ).slice(0, 180);

    if (this.seenIdempotencyKeys.has(idempotencyKey)) {
      return { recorded: false };
    }
    this.seenIdempotencyKeys.add(idempotencyKey);
    if (this.seenIdempotencyKeys.size > MAX_IDEMPOTENCY_CACHE) {
      const oldest = this.seenIdempotencyKeys.values().next().value;
      if (oldest) this.seenIdempotencyKeys.delete(oldest);
    }

    const ts = input.timestamp && !Number.isNaN(new Date(input.timestamp).getTime())
      ? new Date(input.timestamp).toISOString()
      : new Date().toISOString();
    const dayKey = toDayKey(ts);
    const monthKey = dayKey.slice(0, 7);
    const bytes = Math.max(0, Math.round(Number(input.bytes || 0)));
    const success = input.success !== false;
    const isBillableR2Op = Boolean(input.isBillableR2Op);
    const r2OpClass = input.r2OpClass || 'none';
    const dataSource: UsageDataSource =
      input.dataSource || (isBillableR2Op ? 'app_tracked_r2_sdk' : 'app_tracked');

    const event: UsageEventRecord = {
      id: `ev_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      idempotencyKey,
      ownerId: input.ownerId || null,
      source: input.source,
      operationType: input.operationType,
      dataSource,
      isBillableR2Op,
      r2OpClass,
      bytes,
      success,
      statusCode: Number(input.statusCode || (success ? 200 : 500)),
      storageKey: input.storageKey ? input.storageKey.slice(0, 128) : undefined,
      bucketTag: input.bucketTag ? input.bucketTag.slice(0, 64) : undefined,
      apiKeyId: input.apiKeyId ? input.apiKeyId.slice(0, 64) : undefined,
      apiKeyPrefix: input.apiKeyPrefix ? input.apiKeyPrefix.slice(0, 32) : undefined,
      endpoint: input.endpoint ? input.endpoint.slice(0, 100) : undefined,
      errorCode: input.errorCode ? input.errorCode.slice(0, 64) : undefined,
      timestamp: ts,
      dayKey,
      monthKey,
    };

    this.events.push(event);
    if (this.events.length > MAX_STORED_EVENTS) {
      this.events.splice(0, this.events.length - MAX_STORED_EVENTS);
    }

    this.applyEventToAggregates(event);
    this.onDirty();
    return { recorded: true, event };
  }

  private applyEventToAggregates(ev: UsageEventRecord): void {
    const day = (this.dailyAggregates[ev.dayKey] ||= createEmptyDailyAggregate(ev.dayKey));
    day.updatedAt = ev.timestamp;

    if (ev.isBillableR2Op) {
      if (ev.r2OpClass === 'class_a') day.r2ClassAOps += 1;
      else if (ev.r2OpClass === 'class_b') day.r2ClassBOps += 1;
      else if (ev.r2OpClass === 'free') day.r2DeleteOps += 1;
      if (!ev.success) day.r2FailedOps += 1;
      if (!ev.ownerId || ev.source === 'system') day.systemR2Ops += 1;
    }

    if (ev.source === 'drive' || ev.source === 'share') {
      if (ev.operationType === 'upload' && ev.success) {
        day.driveUploads += 1;
        day.uploadBytes += ev.bytes;
      } else if (ev.operationType === 'download' && ev.success) {
        day.driveDownloads += 1;
        day.downloadBytes += ev.bytes;
      } else if (ev.operationType === 'delete' && ev.success) {
        day.driveDeletes += 1;
      } else if (ev.operationType === 'preview' && ev.success) {
        day.drivePreviews += 1;
      } else if (ev.operationType === 'share' && ev.success) {
        day.driveShares += 1;
      }
    }

    if (ev.source === 's3_api' || ev.source === 'cdn') {
      day.apiRequests += 1;
      if (ev.success) day.apiSuccess += 1;
      else day.apiFailed += 1;
      if (ev.operationType === 'api_put') {
        day.apiPut += 1;
        if (ev.success) day.uploadBytes += ev.bytes;
      } else if (ev.operationType === 'api_get' || ev.operationType === 'download') {
        day.apiGet += 1;
        if (ev.success) day.downloadBytes += ev.bytes;
      } else if (ev.operationType === 'api_delete') {
        day.apiDelete += 1;
      } else if (ev.operationType === 'api_list') {
        day.apiList += 1;
      }
    }

    if (ev.ownerId) {
      const cs = (this.customerStats[ev.ownerId] ||= createEmptyCustomerStats(ev.ownerId));
      cs.lastActivityAt = ev.timestamp;
      if (ev.isBillableR2Op) {
        if (ev.r2OpClass === 'class_a') cs.r2ClassAOps += 1;
        else if (ev.r2OpClass === 'class_b') cs.r2ClassBOps += 1;
        else if (ev.r2OpClass === 'free') cs.r2DeleteOps += 1;
      }
      if (ev.source === 'drive' || ev.source === 'share') {
        if (ev.operationType === 'upload' && ev.success) {
          cs.uploads += 1;
          cs.uploadBytes += ev.bytes;
        } else if (ev.operationType === 'download' && ev.success) {
          cs.downloads += 1;
          cs.downloadBytes += ev.bytes;
        } else if (ev.operationType === 'delete' && ev.success) {
          cs.deletes += 1;
        } else if (ev.operationType === 'preview' && ev.success) {
          cs.previews += 1;
        } else if (ev.operationType === 'share' && ev.success) {
          cs.shares += 1;
        }
      }
      if (ev.source === 's3_api' || ev.source === 'cdn') {
        cs.lastApiActivityAt = ev.timestamp;
        cs.apiRequests += 1;
        if (ev.success) cs.apiSuccess += 1;
        else cs.apiFailed += 1;
        if (ev.operationType === 'api_put') {
          cs.apiPut += 1;
          if (ev.success) cs.uploadBytes += ev.bytes;
        } else if (ev.operationType === 'api_get' || ev.operationType === 'download') {
          cs.apiGet += 1;
          if (ev.success) cs.downloadBytes += ev.bytes;
        } else if (ev.operationType === 'api_delete') {
          cs.apiDelete += 1;
        } else if (ev.operationType === 'api_list') {
          cs.apiList += 1;
        }
        const bucket = ev.bucketTag || 'default';
        const b = (cs.bucketUsage[bucket] ||= { files: 0, bytes: 0, requests: 0 });
        b.requests += 1;
      }
    }
  }

  public recordStorageSnapshot(totalBytes: number): void {
    const dayKey = toDayKey();
    const day = (this.dailyAggregates[dayKey] ||= createEmptyDailyAggregate(dayKey));
    const prevDays = Object.keys(this.dailyAggregates)
      .filter((k) => k < dayKey)
      .sort();
    const prevBytes = prevDays.length > 0 ? this.dailyAggregates[prevDays[prevDays.length - 1]].storageBytesSnapshot : 0;
    day.storageBytesSnapshot = Math.max(0, Math.round(totalBytes));
    day.storageGrowthBytes = day.storageBytesSnapshot - prevBytes;
    day.updatedAt = new Date().toISOString();
    this.onDirty();
  }

  public updatePricing(
    patch: Record<string, unknown>,
    adminEmail: string,
    note: string,
    effectiveFromIso?: string
  ): InfrastructurePricingConfig {
    const nowIso = new Date().toISOString();
    const effectiveFrom =
      effectiveFromIso && !Number.isNaN(new Date(effectiveFromIso).getTime())
        ? new Date(effectiveFromIso).toISOString()
        : nowIso;
    const cleaned = sanitizePricingPatch(patch, this.pricing);

    // Close previous active history entry
    if (this.pricingHistory.length > 0) {
      const latest = this.pricingHistory[0];
      if (!latest.effectiveTo) {
        const endMs = Math.max(new Date(latest.effectiveFrom).getTime(), new Date(effectiveFrom).getTime() - 1);
        latest.effectiveTo = new Date(endMs).toISOString();
      }
    }

    const entry: PricingHistoryEntry = {
      id: `ph_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      effectiveFrom,
      effectiveTo: null,
      note: (note || 'Updated infrastructure pricing').trim().slice(0, 240),
      updatedBy: adminEmail.slice(0, 120),
      createdAt: nowIso,
      pricing: cleaned,
    };
    this.pricingHistory.unshift(entry);
    if (this.pricingHistory.length > 100) {
      this.pricingHistory = this.pricingHistory.slice(0, 100);
    }

    this.pricing = {
      ...cleaned,
      effectiveFrom,
      updatedBy: adminEmail.slice(0, 120),
      updatedAt: nowIso,
    };
    this.onDirty();
    return this.pricing;
  }

  public upsertAlert(input: {
    dedupeKey: string;
    type: MonitoringAlertRecord['type'];
    severity: AlertSeverity;
    ownerId?: string | null;
    ownerEmail?: string;
    title: string;
    message: string;
    metricValue: number;
    thresholdValue: number;
    unit: string;
  }): MonitoringAlertRecord {
    const nowIso = new Date().toISOString();
    const existing = this.alerts.find(
      (a) => a.dedupeKey === input.dedupeKey && a.status !== 'resolved'
    );
    if (existing) {
      existing.severity = input.severity;
      existing.title = input.title;
      existing.message = input.message;
      existing.metricValue = input.metricValue;
      existing.thresholdValue = input.thresholdValue;
      existing.updatedAt = nowIso;
      this.onDirty();
      return existing;
    }
    const created: MonitoringAlertRecord = {
      id: `al_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      dedupeKey: input.dedupeKey.slice(0, 160),
      type: input.type,
      severity: input.severity,
      status: 'open',
      ownerId: input.ownerId || null,
      ownerEmail: input.ownerEmail,
      title: input.title.slice(0, 120),
      message: input.message.slice(0, 400),
      metricValue: Number(input.metricValue.toFixed(2)),
      thresholdValue: Number(input.thresholdValue.toFixed(2)),
      unit: input.unit.slice(0, 24),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.alerts.unshift(created);
    if (this.alerts.length > MAX_STORED_ALERTS) {
      this.alerts = this.alerts.slice(0, MAX_STORED_ALERTS);
    }
    this.onDirty();
    return created;
  }

  public evaluateAlerts(params: {
    customers: Array<{
      uid: string;
      email: string;
      usedBytes: number;
      quotaBytes: number;
      apiRequestsToday: number;
      apiFailedToday: number;
      uploadBytesToday: number;
      downloadBytesToday: number;
      subscriptionExpired?: boolean;
      expiredPlanName?: string;
    }>;
    monthlyInfraCostUsd: number;
    dailyStorageGrowthBytes: number;
  }): number {
    const t = this.alertThresholds;
    const today = toDayKey();
    const month = today.slice(0, 7);
    let triggered = 0;

    for (const c of params.customers) {
      const pct = c.quotaBytes > 0 ? (c.usedBytes / c.quotaBytes) * 100 : 0;
      if (pct >= 100) {
        this.upsertAlert({
          dedupeKey: `quota100:${c.uid}:${month}`,
          type: 'storage_quota_100',
          severity: 'critical',
          ownerId: c.uid,
          ownerEmail: c.email,
          title: `Storage limit reached (${pct.toFixed(1)}%)`,
          message: `${c.email} has reached 100% of their storage limit. New uploads are paused until space is freed or plan is upgraded.`,
          metricValue: pct,
          thresholdValue: 100,
          unit: '%',
        });
        triggered += 1;
      } else if (pct >= t.quotaCriticalPct) {
        this.upsertAlert({
          dedupeKey: `quota95:${c.uid}:${month}`,
          type: 'storage_quota_95',
          severity: 'critical',
          ownerId: c.uid,
          ownerEmail: c.email,
          title: `Storage quota critical (${pct.toFixed(1)}%)`,
          message: `${c.email} has used ${pct.toFixed(1)}% of their allocated storage quota.`,
          metricValue: pct,
          thresholdValue: t.quotaCriticalPct,
          unit: '%',
        });
        triggered += 1;
      } else if (pct >= t.quotaWarningPct) {
        this.upsertAlert({
          dedupeKey: `quota80:${c.uid}:${month}`,
          type: 'storage_quota_80',
          severity: 'warning',
          ownerId: c.uid,
          ownerEmail: c.email,
          title: `Storage quota approaching limit (${pct.toFixed(1)}%)`,
          message: `${c.email} has used ${pct.toFixed(1)}% of their allocated storage quota.`,
          metricValue: pct,
          thresholdValue: t.quotaWarningPct,
          unit: '%',
        });
        triggered += 1;
      }

      if (c.subscriptionExpired) {
        this.upsertAlert({
          dedupeKey: `sub_exp:${c.uid}:${month}`,
          type: 'subscription_expired',
          severity: 'warning',
          ownerId: c.uid,
          ownerEmail: c.email,
          title: `Subscription expired (${c.expiredPlanName || 'Paid Plan'})`,
          message: `${c.email}'s paid subscription has expired and reverted to Free limits until renewed.`,
          metricValue: 1,
          thresholdValue: 1,
          unit: 'account',
        });
        triggered += 1;
      }

      if (c.apiRequestsToday >= t.apiDailyRequestsThreshold) {
        this.upsertAlert({
          dedupeKey: `api_vol:${c.uid}:${today}`,
          type: 'api_threshold',
          severity: 'warning',
          ownerId: c.uid,
          ownerEmail: c.email,
          title: 'High daily API volume',
          message: `${c.email} sent ${c.apiRequestsToday.toLocaleString()} API requests today.`,
          metricValue: c.apiRequestsToday,
          thresholdValue: t.apiDailyRequestsThreshold,
          unit: 'req/day',
        });
        triggered += 1;
      }

      if (c.apiRequestsToday >= 20) {
        const failPct = (c.apiFailedToday / c.apiRequestsToday) * 100;
        if (failPct >= t.apiFailureRatePctThreshold) {
          this.upsertAlert({
            dedupeKey: `api_abuse:${c.uid}:${today}`,
            type: 'api_abuse',
            severity: 'critical',
            ownerId: c.uid,
            ownerEmail: c.email,
            title: `Elevated API failure rate (${failPct.toFixed(1)}%)`,
            message: `${c.email} had ${c.apiFailedToday}/${c.apiRequestsToday} failed API calls today — check for misconfigured clients or abusive traffic.`,
            metricValue: failPct,
            thresholdValue: t.apiFailureRatePctThreshold,
            unit: '%',
          });
          triggered += 1;
        }
      }

      const trafficGbToday = (c.uploadBytesToday + c.downloadBytesToday) / GB_BYTES;
      if (trafficGbToday >= t.trafficDailyGbThreshold) {
        this.upsertAlert({
          dedupeKey: `traffic:${c.uid}:${today}`,
          type: 'traffic_spike',
          severity: 'warning',
          ownerId: c.uid,
          ownerEmail: c.email,
          title: `Unusual daily traffic (${trafficGbToday.toFixed(2)} GB)`,
          message: `${c.email} transferred ${trafficGbToday.toFixed(2)} GB today across uploads and downloads.`,
          metricValue: trafficGbToday,
          thresholdValue: t.trafficDailyGbThreshold,
          unit: 'GB/day',
        });
        triggered += 1;
      }
    }

    if (params.monthlyInfraCostUsd >= t.monthlyInfraCostUsdThreshold) {
      this.upsertAlert({
        dedupeKey: `cost_month:${month}`,
        type: 'cost_increase',
        severity: 'critical',
        title: `Estimated monthly infrastructure cost reached $${params.monthlyInfraCostUsd.toFixed(2)}`,
        message: `Estimated infrastructure cost exceeds the configured threshold of $${t.monthlyInfraCostUsdThreshold.toFixed(2)}/month.`,
        metricValue: params.monthlyInfraCostUsd,
        thresholdValue: t.monthlyInfraCostUsdThreshold,
        unit: 'USD',
      });
      triggered += 1;
    }

    const growthGb = params.dailyStorageGrowthBytes / GB_BYTES;
    if (growthGb >= t.dailyStorageGrowthGbThreshold) {
      this.upsertAlert({
        dedupeKey: `growth:${today}`,
        type: 'storage_growth',
        severity: 'info',
        title: `Daily storage growth spike (+${growthGb.toFixed(2)} GB)`,
        message: `Total stored volume grew by ${growthGb.toFixed(2)} GB today, exceeding ${t.dailyStorageGrowthGbThreshold} GB/day.`,
        metricValue: growthGb,
        thresholdValue: t.dailyStorageGrowthGbThreshold,
        unit: 'GB/day',
      });
      triggered += 1;
    }

    return triggered;
  }

  public addExpense(
    input: {
      monthKey: string;
      category: InfrastructureCostExpense['category'];
      description: string;
      amountUsd: number;
    },
    adminEmail: string
  ): InfrastructureCostExpense {
    const entry: InfrastructureCostExpense = {
      id: `exp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      monthKey: /^\d{4}-\d{2}$/.test(input.monthKey) ? input.monthKey : toMonthKey(),
      category: input.category,
      description: input.description.trim().slice(0, 180) || 'Infrastructure expense',
      amountUsd: Number(Math.max(0, input.amountUsd).toFixed(2)),
      createdBy: adminEmail.slice(0, 120),
      createdAt: new Date().toISOString(),
    };
    this.infraCosts.unshift(entry);
    if (this.infraCosts.length > 500) this.infraCosts = this.infraCosts.slice(0, 500);
    this.onDirty();
    return entry;
  }

  public deleteExpense(id: string): boolean {
    const idx = this.infraCosts.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.infraCosts.splice(idx, 1);
    this.onDirty();
    return true;
  }

  public upsertBillingSnapshot(input: {
    monthKey: string;
    appEstimatedStorageGb: number;
    appEstimatedClassAOps: number;
    appEstimatedClassBOps: number;
    appEstimatedR2CostUsd: number;
    providerBilledStorageGb?: number | null;
    providerBilledClassAOps?: number | null;
    providerBilledClassBOps?: number | null;
    providerBilledTotalUsd?: number | null;
    invoiceRef?: string;
    notes?: string;
    reconciledBy?: string | null;
  }): BillingUsageSnapshot {
    const monthKey = /^\d{4}-\d{2}$/.test(input.monthKey) ? input.monthKey : toMonthKey();
    const prev = this.billingSnapshots[monthKey];
    const hasProvider =
      input.providerBilledTotalUsd !== undefined &&
      input.providerBilledTotalUsd !== null &&
      Number.isFinite(input.providerBilledTotalUsd);
    const nowIso = new Date().toISOString();
    const snap: BillingUsageSnapshot = {
      monthKey,
      source: hasProvider ? 'reconciled' : prev?.source || 'application_estimated',
      appEstimatedStorageGb: Number(input.appEstimatedStorageGb.toFixed(6)),
      appEstimatedClassAOps: Math.round(input.appEstimatedClassAOps),
      appEstimatedClassBOps: Math.round(input.appEstimatedClassBOps),
      appEstimatedR2CostUsd: Number(input.appEstimatedR2CostUsd.toFixed(4)),
      providerBilledStorageGb:
        input.providerBilledStorageGb !== undefined ? input.providerBilledStorageGb : prev?.providerBilledStorageGb ?? null,
      providerBilledClassAOps:
        input.providerBilledClassAOps !== undefined ? input.providerBilledClassAOps : prev?.providerBilledClassAOps ?? null,
      providerBilledClassBOps:
        input.providerBilledClassBOps !== undefined ? input.providerBilledClassBOps : prev?.providerBilledClassBOps ?? null,
      providerBilledTotalUsd:
        hasProvider ? Number(Number(input.providerBilledTotalUsd).toFixed(4)) : prev?.providerBilledTotalUsd ?? null,
      invoiceRef: typeof input.invoiceRef === 'string' ? input.invoiceRef.trim().slice(0, 80) : prev?.invoiceRef || '',
      notes: typeof input.notes === 'string' ? input.notes.trim().slice(0, 400) : prev?.notes || '',
      reconciledBy: hasProvider ? (input.reconciledBy || null) : prev?.reconciledBy || null,
      reconciledAt: hasProvider ? nowIso : prev?.reconciledAt || null,
      updatedAt: nowIso,
    };
    this.billingSnapshots[monthKey] = snap;
    this.onDirty();
    return snap;
  }

  public getPeriodAggregates(startDay: string, endDay: string): {
    series: DailyUsageAggregate[];
    totals: DailyUsageAggregate;
  } {
    const keys = enumerateDayKeys(startDay, endDay);
    const series: DailyUsageAggregate[] = [];
    const totals = createEmptyDailyAggregate(endDay);
    let lastSnapshot = 0;

    // Seed last known snapshot prior to startDay
    const earlierDays = Object.keys(this.dailyAggregates)
      .filter((k) => k < startDay && this.dailyAggregates[k].storageBytesSnapshot > 0)
      .sort();
    if (earlierDays.length > 0) {
      lastSnapshot = this.dailyAggregates[earlierDays[earlierDays.length - 1]].storageBytesSnapshot;
    }

    for (const dayKey of keys) {
      const existing = this.dailyAggregates[dayKey];
      const row = existing ? { ...existing } : createEmptyDailyAggregate(dayKey);
      if (row.storageBytesSnapshot > 0) {
        lastSnapshot = row.storageBytesSnapshot;
      } else {
        row.storageBytesSnapshot = lastSnapshot;
      }
      series.push(row);

      totals.driveUploads += row.driveUploads;
      totals.driveDownloads += row.driveDownloads;
      totals.driveDeletes += row.driveDeletes;
      totals.drivePreviews += row.drivePreviews;
      totals.driveShares += row.driveShares;
      totals.uploadBytes += row.uploadBytes;
      totals.downloadBytes += row.downloadBytes;
      totals.apiRequests += row.apiRequests;
      totals.apiSuccess += row.apiSuccess;
      totals.apiFailed += row.apiFailed;
      totals.apiPut += row.apiPut;
      totals.apiGet += row.apiGet;
      totals.apiDelete += row.apiDelete;
      totals.apiList += row.apiList;
      totals.r2ClassAOps += row.r2ClassAOps;
      totals.r2ClassBOps += row.r2ClassBOps;
      totals.r2DeleteOps += row.r2DeleteOps;
      totals.r2FailedOps += row.r2FailedOps;
      totals.systemR2Ops += row.systemR2Ops;
      totals.storageGrowthBytes += row.storageGrowthBytes;
    }
    totals.storageBytesSnapshot = lastSnapshot;
    return { series, totals };
  }
}
