import crypto from 'crypto';

const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;
const MAX_QUOTA_BYTES = 10 * 1024 * GB; // 10 TB ceiling
const MIN_QUOTA_BYTES = 100 * MB; // 100 MB minimum

export type PlanId = string;
export type PaidPlanId = string;
export type BillingCycle = 'monthly' | 'yearly';

export interface StoragePlanSpec {
  id: string;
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

export function parseMaxUploadBytes(label: string, fallback = 500 * MB): number {
  const m = String(label || '').trim().match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
  if (!m) return fallback;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return fallback;
  const unit = m[2].toUpperCase();
  const mult =
    unit === 'TB' ? 1024 * GB : unit === 'GB' ? GB : unit === 'KB' ? 1024 : MB;
  return Math.max(10 * MB, Math.min(10 * GB, Math.round(val * mult)));
}

export const DEFAULT_SERVER_PLANS: StoragePlanSpec[] = [
  {
    id: 'free',
    quotaBytes: 1 * GB,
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

export function formatQuotaGbLabel(quotaBytes: number): string {
  const gb = quotaBytes / GB;
  if (gb >= 1024 && Math.abs((gb % 1024)) < 0.001) {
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

export function sanitizeStoragePlans(
  raw: unknown
): { ok: true; plans: StoragePlanSpec[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 12) {
    return { ok: false, error: 'Plans list must contain between 1 and 12 plans.' };
  }

  const seenIds = new Set<string>();
  const sanitized: StoragePlanSpec[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      return { ok: false, error: 'Invalid plan object in payload.' };
    }
    const obj = item as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
    const cleanId = rawId.replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    if (!cleanId || cleanId.length < 2) {
      return { ok: false, error: 'Each plan must have a valid ID (2-32 letters/numbers).' };
    }
    if (seenIds.has(cleanId)) {
      return { ok: false, error: `Duplicate plan ID: ${cleanId}` };
    }
    seenIds.add(cleanId);

    const quotaBytesNum = Number(obj.quotaBytes);
    if (
      !Number.isFinite(quotaBytesNum) ||
      quotaBytesNum < MIN_QUOTA_BYTES ||
      quotaBytesNum > MAX_QUOTA_BYTES
    ) {
      return {
        ok: false,
        error: `Plan "${cleanId}" storage quota must be between 100 MB and 10 TB.`,
      };
    }
    const quotaBytes = Math.round(quotaBytesNum);

    const isFree = cleanId === 'free';
    const rawMonthlyUsd = Number(obj.monthlyUsd ?? 0);
    const rawYearlyUsd = Number(obj.yearlyMonthlyUsd ?? rawMonthlyUsd);
    if (
      !Number.isFinite(rawMonthlyUsd) ||
      rawMonthlyUsd < 0 ||
      rawMonthlyUsd > 10000 ||
      !Number.isFinite(rawYearlyUsd) ||
      rawYearlyUsd < 0 ||
      rawYearlyUsd > 10000
    ) {
      return {
        ok: false,
        error: `Plan "${cleanId}" prices must be between $0 and $10,000.`,
      };
    }
    if (!isFree && (rawMonthlyUsd <= 0 || rawYearlyUsd <= 0)) {
      return {
        ok: false,
        error: `Paid plan "${cleanId}" must have monthly and yearly USD prices greater than $0.`,
      };
    }

    const monthlyUsd = isFree ? 0 : Number(rawMonthlyUsd.toFixed(2));
    const yearlyMonthlyUsd = isFree ? 0 : Number(rawYearlyUsd.toFixed(2));
    const monthlyBdt = isFree ? 0 : Math.round(monthlyUsd * 100);
    const yearlyMonthlyBdt = isFree ? 0 : Math.round(yearlyMonthlyUsd * 100);

    const nameEn =
      typeof obj.nameEn === 'string' && obj.nameEn.trim()
        ? obj.nameEn.trim().slice(0, 40)
        : cleanId.charAt(0).toUpperCase() + cleanId.slice(1);
    const quotaLabelEn =
      typeof obj.quotaLabelEn === 'string' && obj.quotaLabelEn.trim()
        ? obj.quotaLabelEn.trim().slice(0, 32)
        : formatQuotaGbLabel(quotaBytes);
    const audienceEn =
      typeof obj.audienceEn === 'string' ? obj.audienceEn.trim().slice(0, 120) : '';
    const maxUploadLabelEn =
      typeof obj.maxUploadLabelEn === 'string' && obj.maxUploadLabelEn.trim()
        ? obj.maxUploadLabelEn.trim().slice(0, 48)
        : '500 MB';
    const versionLimitEn =
      typeof obj.versionLimitEn === 'string' && obj.versionLimitEn.trim()
        ? obj.versionLimitEn.trim().slice(0, 48)
        : 'Last 10 versions';
    const sharingLabelEn =
      typeof obj.sharingLabelEn === 'string' && obj.sharingLabelEn.trim()
        ? obj.sharingLabelEn.trim().slice(0, 64)
        : 'Links & team sharing';
    const supportLabelEn =
      typeof obj.supportLabelEn === 'string' && obj.supportLabelEn.trim()
        ? obj.supportLabelEn.trim().slice(0, 48)
        : 'Email support';

    const rawMaxUploadBytes = Number(obj.maxUploadBytes);
    const maxUploadBytes =
      Number.isFinite(rawMaxUploadBytes) && rawMaxUploadBytes >= 10 * MB
        ? Math.min(10 * GB, Math.round(rawMaxUploadBytes))
        : parseMaxUploadBytes(maxUploadLabelEn, 500 * MB);

    sanitized.push({
      id: cleanId,
      quotaBytes,
      quotaLabelEn,
      nameEn,
      audienceEn: audienceEn || `${quotaLabelEn} cloud storage`,
      monthlyBdt,
      yearlyMonthlyBdt,
      monthlyUsd,
      yearlyMonthlyUsd,
      maxUploadBytes,
      maxUploadLabelEn,
      versionLimitEn,
      sharingLabelEn,
      supportLabelEn,
      recommended: Boolean(obj.recommended),
      enabled: isFree ? true : obj.enabled !== false,
    });
  }

  if (!seenIds.has('free')) {
    return { ok: false, error: 'The starter "free" plan is required and cannot be deleted.' };
  }

  return { ok: true, plans: sanitized };
}

export function getFreePlanQuotaBytes(plans: StoragePlanSpec[] = DEFAULT_SERVER_PLANS): number {
  const free = plans.find((p) => p.id === 'free');
  return free && free.quotaBytes > 0 ? free.quotaBytes : 15 * GB;
}

export function computeAuthoritativePlanOrder(
  planId: string,
  billingCycle: string,
  plans: StoragePlanSpec[] = DEFAULT_SERVER_PLANS
): {
  planId: string;
  planName: string;
  billingCycle: BillingCycle;
  quotaBytes: number;
  amountBdt: number;
  amountUsd: number;
} | null {
  if (billingCycle !== 'monthly' && billingCycle !== 'yearly') return null;
  const spec = plans.find((p) => p.id === planId && p.enabled !== false);
  if (!spec || spec.id === 'free' || spec.monthlyUsd <= 0) return null;
  const mult = billingCycle === 'yearly' ? 12 : 1;
  const amountBdt = (billingCycle === 'yearly' ? spec.yearlyMonthlyBdt : spec.monthlyBdt) * mult;
  const amountUsd = Number(
    ((billingCycle === 'yearly' ? spec.yearlyMonthlyUsd : spec.monthlyUsd) * mult).toFixed(2)
  );
  return {
    planId: spec.id,
    planName: spec.nameEn,
    billingCycle,
    quotaBytes: spec.quotaBytes,
    amountBdt,
    amountUsd,
  };
}

export interface PayozaStoredSettings {
  payozaWebhookSecret: string;
  payozaApiKey: string;
  payozaWebsiteId: string;
  payozaBaseUrl: string;
  instructionsBn: string;
  instructionsEn: string;
}

export interface PayozaOrderRecord {
  orderId: string;
  uid: string;
  email: string;
  name: string;
  planId: PaidPlanId;
  billingCycle: BillingCycle;
  quotaBytes: number;
  amountBdt: number;
  amountUsd: number;
  currency: 'BDT' | 'USD';
  status: 'pending' | 'paid' | 'failed';
  payozaRequestId?: string;
  paymentId?: string;
  receiptNumber?: string;
  invoiceNumber?: string;
  checkoutUrl?: string;
  expiresAtUtc?: string;
  otpExpiresAtUtc?: string;
  transactionId?: string;
  webhookEvent?: string;
  createdAt: string;
  paidAt?: string;
  subscriptionExpiresAt?: string;
}

export function computeSubscriptionExpiryIso(paidAtIso: string, billingCycle: BillingCycle): string {
  const baseMs = new Date(paidAtIso).getTime();
  const start = Number.isFinite(baseMs) ? baseMs : Date.now();
  const days = billingCycle === 'yearly' ? 365 : 30;
  return new Date(start + days * 24 * 60 * 60 * 1000).toISOString();
}

export function formatInvoiceNumber(orderId: string, paidAtIso: string): string {
  const yr = new Date(paidAtIso).getUTCFullYear() || new Date().getUTCFullYear();
  const hash = crypto
    .createHash('sha256')
    .update(orderId)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return `INV-${yr}-${hash}`;
}

export function getDefaultPaymentSettings(): PayozaStoredSettings {
  return {
    payozaWebhookSecret: (process.env.PAYOZA_WEBHOOK_SECRET || '').trim(),
    payozaApiKey: (process.env.PAYOZA_API_KEY || '').trim(),
    payozaWebsiteId: (process.env.PAYOZA_WEBSITE_ID || '').trim(),
    payozaBaseUrl: normalizePayozaBaseUrl(process.env.PAYOZA_BASE_URL || 'https://payoza.onrender.com'),
    instructionsBn: '',
    instructionsEn:
      'Complete your payment securely via Payoza. After creating the request, copy the 6-digit OTP from your Payoza Dashboard and verify to activate instantly.',
  };
}

export function normalizePayozaBaseUrl(raw: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

export function isPayozaCheckoutConfigured(settings: PayozaStoredSettings): boolean {
  return Boolean(settings.payozaBaseUrl && settings.payozaWebsiteId);
}

export function isSafeHttpUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Verifies a Payoza webhook HMAC-SHA256 signature against the exact raw request body.
 * Supports headers formatted as:
 * - "t=<unix_seconds>,v1=<hex>" (HMAC over `${t}.${rawBody}` with 5-minute replay window)
 * - "sha256=<hex>" or raw "<hex>"
 */
export function verifyPayozaWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string,
  secret: string,
  timestampHeader?: string
): boolean {
  if (!rawBody || rawBody.length === 0 || !signatureHeader || !secret) {
    return false;
  }
  const trimmed = signatureHeader.trim();
  if (!trimmed) return false;

  const compareHex = (candidateHex: string, payload: Buffer | string): boolean => {
    const clean = candidateHex.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(clean)) return false;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest();
    const received = Buffer.from(clean, 'hex');
    if (expected.length !== received.length) return false;
    return crypto.timingSafeEqual(expected, received);
  };

  // Format: t=123456,v1=abcdef...
  if (trimmed.includes('v1=')) {
    const parts = Object.fromEntries(
      trimmed
        .split(',')
        .map((p) => p.trim().split('='))
        .filter((kv) => kv.length === 2)
    ) as Record<string, string>;
    if (!parts.v1) return false;
    const tsRaw = parts.t || (timestampHeader ? timestampHeader.trim() : '');
    if (tsRaw) {
      const tsNum = Number(tsRaw);
      if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) {
        return false;
      }
      const signed = Buffer.concat([Buffer.from(`${tsRaw}.`, 'utf-8'), rawBody]);
      if (compareHex(parts.v1, signed)) return true;
    }
    return compareHex(parts.v1, rawBody);
  }

  if (timestampHeader && timestampHeader.trim()) {
    const tsNum = Number(timestampHeader.trim());
    if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) {
      return false;
    }
  }

  // Format: sha256=<hex> or raw <hex>
  const stripped = trimmed.toLowerCase().startsWith('sha256=')
    ? trimmed.slice(7).trim()
    : trimmed;
  if (timestampHeader && timestampHeader.trim()) {
    const signed = Buffer.concat([Buffer.from(`${timestampHeader.trim()}.`, 'utf-8'), rawBody]);
    if (compareHex(stripped, signed)) return true;
  }
  return compareHex(stripped, rawBody);
}

export interface ExtractedPayozaCheckout {
  payozaRequestId: string;
  checkoutUrl: string;
  status: string;
  expiresAtUtc: string;
  otpExpiresAtUtc: string;
}

export function extractPayozaCheckoutResponse(payload: unknown): ExtractedPayozaCheckout {
  const root = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const reqObj = (
    (root.request && typeof root.request === 'object' ? root.request : null) ||
    (root.data && typeof root.data === 'object' ? root.data : {})
  ) as Record<string, unknown>;

  const urlCandidates = [
    root.checkoutUrl,
    root.checkout_url,
    root.paymentUrl,
    root.payment_url,
    root.redirectUrl,
    root.redirect_url,
    root.url,
    reqObj.checkoutUrl,
    reqObj.checkout_url,
    reqObj.paymentUrl,
    reqObj.payment_url,
    reqObj.redirectUrl,
    reqObj.redirect_url,
    reqObj.url,
  ];
  let checkoutUrl = '';
  for (const c of urlCandidates) {
    if (typeof c === 'string' && isSafeHttpUrl(c.trim())) {
      checkoutUrl = c.trim();
      break;
    }
  }

  const idCandidates = [
    reqObj.requestId,
    reqObj.request_id,
    reqObj.id,
    reqObj.checkoutId,
    reqObj.checkout_id,
    root.requestId,
    root.request_id,
    root.id,
    root.checkoutId,
    root.checkout_id,
  ];
  let payozaRequestId = '';
  for (const c of idCandidates) {
    if (typeof c === 'string' && c.trim()) {
      payozaRequestId = c.trim().slice(0, 128);
      break;
    }
  }

  const status =
    (typeof reqObj.status === 'string' && reqObj.status.trim()) ||
    (typeof root.status === 'string' && root.status.trim()) ||
    '';

  const expiryCandidates = [
    reqObj.expiresAtUtc,
    reqObj.expires_at_utc,
    reqObj.expiresAt,
    reqObj.expires_at,
    root.expiresAtUtc,
    root.expires_at_utc,
    root.expiresAt,
    root.expires_at,
  ];
  let expiresAtUtc = '';
  for (const c of expiryCandidates) {
    if (typeof c === 'string' && c.trim() && Number.isFinite(Date.parse(c.trim()))) {
      expiresAtUtc = c.trim();
      break;
    }
  }

  const otpExpiryCandidates = [
    reqObj.otpExpiresAtUtc,
    reqObj.otp_expires_at_utc,
    reqObj.otpExpiresAt,
    reqObj.otp_expires_at,
    root.otpExpiresAtUtc,
    root.otp_expires_at_utc,
    root.otpExpiresAt,
    root.otp_expires_at,
  ];
  let otpExpiresAtUtc = '';
  for (const c of otpExpiryCandidates) {
    if (typeof c === 'string' && c.trim() && Number.isFinite(Date.parse(c.trim()))) {
      otpExpiresAtUtc = c.trim();
      break;
    }
  }

  if (!otpExpiresAtUtc) {
    const ttlCandidates = [
      reqObj.otpExpiresInSeconds,
      reqObj.otp_expires_in_seconds,
      reqObj.otpTtlSeconds,
      reqObj.otp_ttl_seconds,
      root.otpExpiresInSeconds,
      root.otp_expires_in_seconds,
      root.otpTtlSeconds,
      root.otp_ttl_seconds,
    ];
    for (const c of ttlCandidates) {
      const num = typeof c === 'number' ? c : typeof c === 'string' ? Number(c) : NaN;
      if (Number.isFinite(num) && num > 0 && num <= 600) {
        otpExpiresAtUtc = new Date(Date.now() + Math.round(num) * 1000).toISOString();
        break;
      }
    }
  }

  return { payozaRequestId, checkoutUrl, status, expiresAtUtc, otpExpiresAtUtc };
}

export const PAID_WEBHOOK_STATES = new Set([
  'paid',
  'settled',
  'completed',
  'succeeded',
  'success',
  'approved',
  'verified',
  'payment.completed',
  'payment.succeeded',
  'payment.settled',
  'payment.paid',
  'payment.approved',
  'checkout.completed',
  'checkout.paid',
  'checkout.succeeded',
  'order.paid',
  'order.completed',
]);

export const FAILED_WEBHOOK_STATES = new Set([
  'failed',
  'cancelled',
  'canceled',
  'expired',
  'rejected',
  'payment.failed',
  'payment.cancelled',
  'checkout.failed',
  'checkout.expired',
]);
