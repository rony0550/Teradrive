import type { Language } from './types';

export type PlanId = string;
export type BillingCycle = 'monthly' | 'yearly';
export type PaymentMethod = 'payoza';
export const PAYOZA_LOGO_URL = '/assets/aistudio/payoza_logo_transparent_f670f2c2.png';

const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;
export const FREE_QUOTA_BYTES = 1 * GB; // 1 GB (1073741824 bytes)

export interface StoragePlan {
  id: PlanId;
  quotaBytes: number;
  quotaLabelEn: string;
  nameEn: string;
  audienceEn: string;
  monthlyBdt: number;
  yearlyMonthlyBdt: number;
  monthlyUsd: number;
  yearlyMonthlyUsd: number;
  maxUploadBytes?: number;
  maxUploadLabelEn: string;
  versionLimitEn: string;
  sharingLabelEn: string;
  supportLabelEn: string;
  recommended?: boolean;
  enabled?: boolean;
}

export function parseMaxUploadBytes(label: string, fallback = 250 * MB): number {
  const m = String(label || '').trim().match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
  if (!m) return fallback;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return fallback;
  const unit = m[2].toUpperCase();
  const mult = unit === 'TB' ? 1024 * GB : unit === 'GB' ? GB : unit === 'KB' ? 1024 : MB;
  return Math.max(10 * MB, Math.min(10 * GB, Math.round(val * mult)));
}

export const STORAGE_PLANS: StoragePlan[] = [
  {
    id: 'free',
    quotaBytes: FREE_QUOTA_BYTES,
    quotaLabelEn: '1 GB',
    nameEn: 'Free',
    audienceEn: 'For trying Drive & developer API',
    monthlyBdt: 0,
    yearlyMonthlyBdt: 0,
    monthlyUsd: 0,
    yearlyMonthlyUsd: 0,
    maxUploadBytes: 100 * MB,
    maxUploadLabelEn: '100 MB',
    versionLimitEn: 'Last 3 versions',
    sharingLabelEn: 'Links & team sharing',
    supportLabelEn: 'Community',
    enabled: true,
  },
  {
    id: 'starter',
    quotaBytes: 10 * GB,
    quotaLabelEn: '10 GB',
    nameEn: 'Starter',
    audienceEn: 'For personal files & small apps',
    monthlyBdt: 120,
    yearlyMonthlyBdt: 100,
    monthlyUsd: 1,
    yearlyMonthlyUsd: 0.85,
    maxUploadBytes: 500 * MB,
    maxUploadLabelEn: '500 MB',
    versionLimitEn: 'Last 5 versions',
    sharingLabelEn: 'Links & passcode protection',
    supportLabelEn: 'Email support',
    enabled: true,
  },
  {
    id: 'basic',
    quotaBytes: 50 * GB,
    quotaLabelEn: '50 GB',
    nameEn: 'Basic',
    audienceEn: 'For students & photo backups',
    monthlyBdt: 360,
    yearlyMonthlyBdt: 300,
    monthlyUsd: 3,
    yearlyMonthlyUsd: 2.5,
    maxUploadBytes: 2 * GB,
    maxUploadLabelEn: '2 GB',
    versionLimitEn: 'Last 10 versions',
    sharingLabelEn: 'Passcode & expiry links',
    supportLabelEn: 'Email support',
    enabled: true,
  },
  {
    id: 'pro',
    quotaBytes: 150 * GB,
    quotaLabelEn: '150 GB',
    nameEn: 'Pro',
    audienceEn: 'For creators & growing teams',
    monthlyBdt: 960,
    yearlyMonthlyBdt: 800,
    monthlyUsd: 8,
    yearlyMonthlyUsd: 6.5,
    maxUploadBytes: 5 * GB,
    maxUploadLabelEn: '5 GB',
    versionLimitEn: '30-day version history',
    sharingLabelEn: 'Folder ZIP & team roles',
    supportLabelEn: 'Priority email',
    recommended: true,
    enabled: true,
  },
  {
    id: 'business',
    quotaBytes: 500 * GB,
    quotaLabelEn: '500 GB',
    nameEn: 'Business',
    audienceEn: 'For agencies & production APIs',
    monthlyBdt: 2400,
    yearlyMonthlyBdt: 2000,
    monthlyUsd: 20,
    yearlyMonthlyUsd: 16.5,
    maxUploadBytes: 10 * GB,
    maxUploadLabelEn: '10 GB',
    versionLimitEn: '90-day version history',
    sharingLabelEn: 'Full team & custom shares',
    supportLabelEn: 'Dedicated support',
    enabled: true,
  },
];

export const DEFAULT_STORAGE_PLANS = STORAGE_PLANS;

export function formatQuotaGbLabel(quotaBytes: number): string {
  const gb = quotaBytes / GB;
  if (gb >= 1024 && Math.abs(gb % 1024) < 0.001) {
    return `${Math.round(gb / 1024)} TB`;
  }
  if (gb >= 1024) {
    return `${Number((gb / 1024).toFixed(2))} TB`;
  }
  if (gb >= 1) {
    return `${Number(gb.toFixed(gb % 1 === 0 ? 0 : 2))} GB`;
  }
  return `${Math.max(1, Math.round(quotaBytes / MB))} MB`;
}

export function detectPlanFromQuota(
  quotaBytes: number,
  plans: StoragePlan[] = STORAGE_PLANS
): StoragePlan {
  const pool = plans.length > 0 ? plans : STORAGE_PLANS;
  const sortedDesc = [...pool].sort((a, b) => b.quotaBytes - a.quotaBytes);
  const exactOrTier = sortedDesc.find((p) => quotaBytes >= p.quotaBytes);
  return exactOrTier || sortedDesc[sortedDesc.length - 1] || STORAGE_PLANS[0];
}

export function formatPlanPrice(
  plan: StoragePlan,
  cycle: BillingCycle,
  _lang: Language = 'en'
): string {
  if (plan.monthlyUsd === 0) {
    return '$0';
  }
  const val = cycle === 'yearly' ? plan.yearlyMonthlyUsd : plan.monthlyUsd;
  return `$${val.toFixed(2)}`;
}

export function getPlanAmount(
  plan: StoragePlan,
  cycle: BillingCycle
): { amountBdt: number; amountUsd: number } {
  const mult = cycle === 'yearly' ? 12 : 1;
  return {
    amountBdt: (cycle === 'yearly' ? plan.yearlyMonthlyBdt : plan.monthlyBdt) * mult,
    amountUsd: Number(
      ((cycle === 'yearly' ? plan.yearlyMonthlyUsd : plan.monthlyUsd) * mult).toFixed(2)
    ),
  };
}
