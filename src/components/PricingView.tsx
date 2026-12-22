import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { db, deleteDoc, doc, getAuthToken, getDoc, handleFirestoreError, OperationType } from '../lib/db';
import {
  PAYOZA_LOGO_URL,
  detectPlanFromQuota,
  formatPlanPrice,
  getPlanAmount,
  type BillingCycle,
  type StoragePlan,
} from '../lib/plans';
import { useStoragePlans } from '../lib/useStoragePlans';
import {
  formatBytes,
  formatShortDate,
  type Language,
  type UpgradeRequest,
} from '../lib/types';
import type { Translations } from '../lib/i18n';
import { InvoiceModal } from './InvoiceModal';

interface PaymentConfig {
  payozaConfigured: boolean;
  payozaWebhookReady: boolean;
  payozaWebsiteId: string;
  payozaBaseUrlConfigured: boolean;
  instructionsEn: string;
  storageBackend: 'teradrive' | 'local';
}

interface ActivePayozaCheckout {
  orderId: string;
  payozaRequestId?: string | null;
  checkoutUrl?: string | null;
  otpDashboardUrl: string;
  status: 'pending' | 'paid' | 'failed';
  amountBdt: number;
  amountUsd: number;
  currency: 'BDT' | 'USD';
  expiresAtUtc?: string | null;
  otpExpiresAtUtc?: string | null;
  otpDeadlineMs?: number;
  transactionId?: string;
  receiptNumber?: string;
}

export interface SubscriptionSummary {
  orderId: string;
  planId: string;
  planName: string;
  billingCycle: 'monthly' | 'yearly';
  quotaBytes: number;
  paidAt: string;
  expiresAt: string;
  daysRemaining: number;
  invoiceNumber: string;
}

export interface PaidPayozaOrder {
  orderId: string;
  planId: string;
  billingCycle: 'monthly' | 'yearly';
  quotaBytes: number;
  amountBdt: number;
  amountUsd: number;
  currency: 'BDT' | 'USD';
  transactionId: string;
  invoiceNumber?: string;
  paidAt: string;
  expiresAt?: string;
  isActive?: boolean;
}

interface PricingViewProps {
  userUid: string;
  userEmail: string;
  userName: string;
  usedBytes: number;
  quotaBytes: number;
  upgradeRequests: UpgradeRequest[];
  paidPayozaOrders?: PaidPayozaOrder[];
  activeSubscription?: SubscriptionSummary | null;
  expiredSubscription?: SubscriptionSummary | null;
  lang: Language;
  t: Translations;
  onQuotaRefresh?: () => Promise<void> | void;
  onOpenAdminSettings?: () => void;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

function isSafeExternalUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function PricingView({
  userEmail,
  usedBytes,
  quotaBytes,
  upgradeRequests,
  paidPayozaOrders = [],
  activeSubscription = null,
  expiredSubscription = null,
  lang,
  t,
  onQuotaRefresh,
  onOpenAdminSettings,
  onToast,
}: PricingViewProps) {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [modalPlan, setModalPlan] = useState<StoragePlan | null>(null);
  const [selectedInvoiceOrderId, setSelectedInvoiceOrderId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Payoza gateway state
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [payozaEmail, setPayozaEmail] = useState(userEmail || '');
  const [creatingCheckout, setCreatingCheckout] = useState(false);
  const [activeCheckout, setActiveCheckout] = useState<ActivePayozaCheckout | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [otpSecondsLeft, setOtpSecondsLeft] = useState<number | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const { plans } = useStoragePlans();
  const visiblePlans = plans.filter((p) => p.enabled !== false);
  const activePlan = detectPlanFromQuota(quotaBytes, plans);
  const usedPct = quotaBytes > 0 ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;
  const barColor =
    usedPct >= 90
      ? 'bg-rose-500'
      : usedPct >= 75
        ? 'bg-amber-500'
        : 'bg-blue-600 dark:bg-blue-500';

  useEffect(() => {
    if (!modalPlan) return;
    let cancelled = false;
    setConfigLoading(true);
    (async () => {
      try {
        const token = await getAuthToken();
        const resp = await fetch('/api/payments/config', {
          headers: { Authorization: `Bearer ${token}` },
        });
        let cfg: PaymentConfig = {
          payozaConfigured: false,
          payozaWebhookReady: false,
          payozaWebsiteId: '',
          payozaBaseUrlConfigured: false,
          instructionsEn: '',
          storageBackend: 'local',
        };
        if (resp.ok) {
          cfg = (await resp.json()) as PaymentConfig;
        }
        // Merge non-secret instructions from Firestore appSettings if server returned empty ones
        if (!cfg.instructionsEn) {
          const fsSnap = await getDoc(doc(db, 'appSettings', 'payment')).catch(() => null);
          if (fsSnap && fsSnap.exists()) {
            const data = fsSnap.data() as Partial<PaymentConfig>;
            if (!cfg.instructionsEn && data.instructionsEn) cfg.instructionsEn = data.instructionsEn;
          }
        }
        if (!cancelled) setPaymentConfig(cfg);
      } catch {
        if (!cancelled) {
          setPaymentConfig({
            payozaConfigured: false,
            payozaWebhookReady: false,
            payozaWebsiteId: '',
            payozaBaseUrlConfigured: false,
            instructionsEn: '',
            storageBackend: 'local',
          });
        }
      } finally {
        if (!cancelled) setConfigLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [modalPlan]);

  // Poll Payoza webhook completion while an order is pending
  useEffect(() => {
    if (!activeCheckout || activeCheckout.status !== 'pending') return;
    let stopped = false;
    let attempts = 0;

    const checkOnce = async () => {
      if (stopped || attempts >= 45) return;
      attempts += 1;
      try {
        const token = await getAuthToken();
        const resp = await fetch(
          `/api/payments/payoza/status?orderId=${encodeURIComponent(activeCheckout.orderId)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as { status?: 'pending' | 'paid' | 'failed' };
        if (stopped || !data.status) return;
        if (data.status === 'paid') {
          setActiveCheckout((prev) => (prev ? { ...prev, status: 'paid' } : prev));
          onToast(t.payozaPaymentConfirmed);
          await onQuotaRefresh?.();
        } else if (data.status === 'failed') {
          setActiveCheckout((prev) => (prev ? { ...prev, status: 'failed' } : prev));
          setCheckoutError(t.payozaPaymentFailed);
        }
      } catch {
        /* retry next tick */
      }
    };

    const timer = window.setInterval(() => {
      void checkOnce();
    }, 4000);

    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [activeCheckout, onQuotaRefresh, onToast, t.payozaPaymentConfirmed, t.payozaPaymentFailed]);

  const getPlanName = (planId: string): string => {
    const found = plans.find((p) => p.id === planId);
    if (!found) return planId;
    return found.nameEn;
  };

  const getStatusText = (status: UpgradeRequest['status']): string => {
    if (status === 'approved') return t.statusApproved;
    if (status === 'rejected') return t.statusRejected;
    return t.statusPending;
  };

  const getStatusColor = (status: UpgradeRequest['status']): string => {
    if (status === 'approved') return 'text-emerald-600 dark:text-emerald-400';
    if (status === 'rejected') return 'text-rose-600 dark:text-rose-400';
    return 'text-amber-600 dark:text-amber-400';
  };

  const formatTotalAmount = (plan: StoragePlan, cycle: BillingCycle) => {
    const { amountUsd } = getPlanAmount(plan, cycle);
    return `$${amountUsd.toFixed(2)}`;
  };

  const formatRequestAmount = (req: UpgradeRequest) => {
    return `$${req.amountUsd.toFixed(2)}`;
  };

  const handleOpenUpgrade = (plan: StoragePlan, forceRenew = false) => {
    if (plan.id === 'free' || plan.monthlyUsd <= 0) return;
    const isExpired = Boolean(expiredSubscription && !activeSubscription);
    if (!forceRenew && !isExpired && plan.quotaBytes < activePlan.quotaBytes) return;
    setModalPlan(plan);
    setPayozaEmail((prev) => prev || userEmail || '');
    setActiveCheckout(null);
    setOtpInput('');
    setOtpSecondsLeft(null);
    setCheckoutError(null);
  };

  useEffect(() => {
    if (!activeCheckout || activeCheckout.status !== 'pending') {
      setOtpSecondsLeft(null);
      return;
    }
    const targetMs =
      typeof activeCheckout.otpDeadlineMs === 'number' && Number.isFinite(activeCheckout.otpDeadlineMs)
        ? activeCheckout.otpDeadlineMs
        : activeCheckout.otpExpiresAtUtc
        ? new Date(activeCheckout.otpExpiresAtUtc).getTime()
        : NaN;
    if (!Number.isFinite(targetMs)) {
      setOtpSecondsLeft(null);
      return;
    }
    const updateTick = () => {
      const rem = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setOtpSecondsLeft(rem);
    };
    updateTick();
    const timer = window.setInterval(updateTick, 250);
    return () => window.clearInterval(timer);
  }, [activeCheckout]);

  const handleStartPayozaCheckout = async () => {
    if (!modalPlan || modalPlan.id === 'free') return;
    const trimmedEmail = payozaEmail.trim().toLowerCase();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setCheckoutError(t.payozaEmailInvalid);
      return;
    }
    setCreatingCheckout(true);
    setCheckoutError(null);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/payments/payoza/create-checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          planId: modalPlan.id,
          billingCycle,
          currency: 'USD',
          customerEmail: trimmedEmail,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        orderId?: string;
        payozaRequestId?: string | null;
        checkoutUrl?: string | null;
        otpDashboardUrl?: string;
        expiresAtUtc?: string | null;
        otpExpiresAtUtc?: string | null;
        otpDurationSeconds?: number;
        serverNowUtc?: string | null;
        status?: 'pending' | 'paid' | 'failed';
        amountBdt?: number;
        amountUsd?: number;
        currency?: 'BDT' | 'USD';
        error?: string;
        message?: string;
      };
      if (!resp.ok || !data.orderId || (!data.payozaRequestId && !data.checkoutUrl)) {
        setCheckoutError(data.message || data.error || t.toastErrorGeneric);
        return;
      }
      const safeOtpUrl =
        data.otpDashboardUrl && isSafeExternalUrl(data.otpDashboardUrl)
          ? data.otpDashboardUrl
          : 'https://payoza.onrender.com/dashboard?tab=otp-requests';
      const safeCheckoutUrl =
        data.checkoutUrl && isSafeExternalUrl(data.checkoutUrl) ? data.checkoutUrl : null;

      let otpSec = 60;
      if (
        typeof data.otpDurationSeconds === 'number' &&
        Number.isFinite(data.otpDurationSeconds) &&
        data.otpDurationSeconds > 0
      ) {
        otpSec = Math.min(120, Math.round(data.otpDurationSeconds));
      } else if (data.otpExpiresAtUtc) {
        const otpMs = Date.parse(data.otpExpiresAtUtc);
        const refMs = data.serverNowUtc ? Date.parse(data.serverNowUtc) : Date.now();
        if (Number.isFinite(otpMs) && Number.isFinite(refMs)) {
          const diffSec = Math.round((otpMs - refMs) / 1000);
          if (diffSec > 0 && diffSec <= 120) {
            otpSec = diffSec;
          }
        }
      }

      setOtpInput('');
      setActiveCheckout({
        orderId: data.orderId,
        payozaRequestId: data.payozaRequestId || null,
        checkoutUrl: safeCheckoutUrl,
        otpDashboardUrl: safeOtpUrl,
        status: data.status || 'pending',
        amountBdt: data.amountBdt || 0,
        amountUsd: data.amountUsd || 0,
        currency: data.currency || 'USD',
        expiresAtUtc: data.expiresAtUtc || null,
        otpExpiresAtUtc: data.otpExpiresAtUtc || null,
        otpDeadlineMs: Date.now() + otpSec * 1000,
      });
    } catch {
      setCheckoutError(t.toastErrorGeneric);
    } finally {
      setCreatingCheckout(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCheckout) return;
    const digits = otpInput.replace(/\D/g, '').slice(0, 6);
    if (digits.length !== 6) {
      setCheckoutError('Please enter a valid 6-digit OTP.');
      return;
    }
    setVerifyingOtp(true);
    setCheckoutError(null);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/payments/payoza/verify-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orderId: activeCheckout.orderId,
          otp: digits,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        success?: boolean;
        settled?: boolean;
        transactionId?: string;
        receiptNumber?: string;
        error?: string;
      };
      if (!resp.ok || !data.settled) {
        setCheckoutError(data.error || t.toastErrorGeneric);
        return;
      }
      setActiveCheckout((prev) =>
        prev
          ? {
              ...prev,
              status: 'paid',
              transactionId: data.transactionId || '',
              receiptNumber: data.receiptNumber || '',
            }
          : prev
      );
      onToast(t.payozaPaymentConfirmed);
      await onQuotaRefresh?.();
    } catch {
      setCheckoutError(t.toastErrorGeneric);
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleCancelRequest = async (reqId: string) => {
    setCancellingId(reqId);
    try {
      await deleteDoc(doc(db, 'upgradeRequests', reqId));
      onToast(t.toastRequestCancelled);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `upgradeRequests/${reqId}`);
      onToast(t.toastErrorGeneric, 'error');
    } finally {
      setCancellingId(null);
    }
  };

  const activeInstructions = paymentConfig?.instructionsEn;

  return (
    <div className="space-y-8 pb-10">
      {/* Header + Active Plan Summary */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            {t.pricingTitle}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
            {t.pricingSubtitle}
          </p>
        </div>

        <div className="w-full lg:w-[320px] shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
          <div className="flex items-center justify-between gap-2 text-xs mb-2">
            <span className="text-slate-500 dark:text-slate-400">{t.activePlanTitle}</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {activePlan.nameEn} · {formatBytes(quotaBytes)}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden mb-2">
            <div
              className={`h-full rounded-full transition-all duration-300 ${barColor}`}
              style={{ width: `${Math.max(usedBytes > 0 ? 1.5 : 0, usedPct)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              {formatBytes(usedBytes)} {t.storageUsed}
            </span>
            <span>{usedPct.toFixed(1)}%</span>
          </div>
        </div>
      </div>

      {/* Subscription Status / Renewal Banner */}
      {activeSubscription ? (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/25 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Calendar className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div className="text-xs sm:text-sm text-emerald-900 dark:text-emerald-100">
              <span className="font-semibold">{activeSubscription.planName} Subscription Active</span>
              <span className="mx-2 text-emerald-600/60 dark:text-emerald-400/60">·</span>
              <span>
                Valid until{' '}
                <span className="font-medium tabular-nums">
                  {formatShortDate(activeSubscription.expiresAt, lang)}
                </span>{' '}
                ({activeSubscription.daysRemaining} {activeSubscription.daysRemaining === 1 ? 'day' : 'days'} left)
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedInvoiceOrderId(activeSubscription.orderId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>View Invoice</span>
            </button>
            {(() => {
              const matched = plans.find((p) => p.id === activeSubscription.planId);
              if (!matched || matched.monthlyUsd <= 0) return null;
              return (
                <button
                  type="button"
                  onClick={() => {
                    setBillingCycle(activeSubscription.billingCycle);
                    handleOpenUpgrade(matched, true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                >
                  <span>Extend Plan</span>
                </button>
              );
            })()}
          </div>
        </div>
      ) : expiredSubscription ? (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-100">
              <span className="font-semibold">
                {expiredSubscription.planName} Plan Expired
              </span>
              <span className="mx-2 text-amber-600/60 dark:text-amber-400/60">·</span>
              <span>
                Ended on {formatShortDate(expiredSubscription.expiresAt, lang)}. Renew your subscription to restore full storage quota and upload limits.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedInvoiceOrderId(expiredSubscription.orderId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Last Invoice</span>
            </button>
            {(() => {
              const matched = plans.find((p) => p.id === expiredSubscription.planId);
              if (!matched || matched.monthlyUsd <= 0) return null;
              return (
                <button
                  type="button"
                  onClick={() => {
                    setBillingCycle(expiredSubscription.billingCycle);
                    handleOpenUpgrade(matched, true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
                >
                  <span>Renew {matched.nameEn}</span>
                </button>
              );
            })()}
          </div>
        </div>
      ) : null}

      {/* Billing Cycle Toggle + Payoza Badge */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80">
          <button
            type="button"
            onClick={() => setBillingCycle('monthly')}
            className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              billingCycle === 'monthly'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.monthly}
          </button>
          <button
            type="button"
            onClick={() => setBillingCycle('yearly')}
            className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              billingCycle === 'yearly'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.yearly} · {t.save20}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-100 px-3 py-1.5">
            <span className="text-[11px] font-medium text-slate-500">
              Powered by
            </span>
            <img
              src={PAYOZA_LOGO_URL}
              alt="Payoza"
              className="h-5 w-auto object-contain"
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
            {t.billingNote}
          </p>
        </div>
      </div>

      {/* Plan Cards */}
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-5">
        {visiblePlans.map((plan) => {
          const isCurrent = activePlan.id === plan.id;
          const isLower = plan.quotaBytes < activePlan.quotaBytes;
          const isRec = Boolean(plan.recommended);
          const name = plan.nameEn;
          const quotaLabel = plan.quotaLabelEn;
          const audience = plan.audienceEn;
          const maxUpload = plan.maxUploadLabelEn;
          const versions = plan.versionLimitEn;
          const sharing = plan.sharingLabelEn;
          const support = plan.supportLabelEn;

          return (
            <div
              key={plan.id}
              className={`flex flex-col rounded-xl p-5 border transition-colors ${
                isRec
                  ? 'bg-blue-50/40 dark:bg-blue-950/20 border-blue-500/60 dark:border-blue-500/50'
                  : 'bg-white dark:bg-[#0D1321] border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-baseline justify-between gap-2 mb-1">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  {name}
                </h2>
                {isCurrent ? (
                  <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    {t.currentPlan}
                  </span>
                ) : isRec ? (
                  <span className="text-xs font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap">
                    {t.recommended}
                  </span>
                ) : null}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 min-h-[2rem]">
                {audience}
              </p>

              <div className="pb-4 mb-4 border-b border-slate-200/80 dark:border-slate-800">
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white tabular-nums">
                    {formatPlanPrice(plan, billingCycle, lang)}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {t.perMonth}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  {quotaLabel} ·{' '}
                  {plan.monthlyUsd === 0
                    ? t.planFreeLabel
                    : billingCycle === 'yearly'
                      ? t.billedYearly
                      : t.billedMonthly}
                </p>
              </div>

              <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 mb-6 flex-1">
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span className="tabular-nums">{quotaLabel}</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>{maxUpload}</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>{versions}</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>{sharing}</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>{support}</span>
                </li>
              </ul>

              {(() => {
                const isExpiredSub = Boolean(expiredSubscription && !activeSubscription);
                const canRenewCurrent = isCurrent && (isExpiredSub || (activeSubscription?.planId === plan.id && plan.monthlyUsd > 0));
                const disabledBtn =
                  (!canRenewCurrent && isCurrent) ||
                  (!isExpiredSub && isLower) ||
                  plan.id === 'free' ||
                  plan.monthlyUsd <= 0;
                const btnLabel = canRenewCurrent
                  ? isExpiredSub
                    ? 'Renew Plan'
                    : 'Extend Plan'
                  : isCurrent
                    ? t.currentPlan
                    : plan.id === 'free' || plan.monthlyUsd <= 0 || (!isExpiredSub && isLower)
                      ? name
                      : t.payozaPayBtn;

                return (
                  <button
                    type="button"
                    disabled={disabledBtn}
                    onClick={() => handleOpenUpgrade(plan, canRenewCurrent)}
                    className={`w-full py-2.5 px-4 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      disabledBtn
                        ? 'bg-slate-100 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        : isRec
                          ? 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer'
                          : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 cursor-pointer'
                    }`}
                  >
                    {btnLabel}
                  </button>
                );
              })()}
            </div>
          );
        })}
      </div>

      {/* Comparison Matrix */}
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          {t.comparePlansTitle}
        </h2>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321]">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">{t.colFeature}</th>
                {visiblePlans.map((plan) => (
                  <th
                    key={plan.id}
                    className="py-3 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap"
                  >
                    {plan.nameEn}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
              <tr>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-400 font-medium">
                  {t.colStorageQuota}
                </td>
                {visiblePlans.map((p) => (
                  <td
                    key={p.id}
                    className="py-3 px-4 text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap"
                  >
                    {p.quotaLabelEn}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-400 font-medium">
                  {t.colMaxUpload}
                </td>
                {visiblePlans.map((p) => (
                  <td
                    key={p.id}
                    className="py-3 px-4 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    {p.maxUploadLabelEn}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-400 font-medium">
                  {t.colVersions}
                </td>
                {visiblePlans.map((p) => (
                  <td
                    key={p.id}
                    className="py-3 px-4 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    {p.versionLimitEn}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-400 font-medium">
                  {t.colSharing}
                </td>
                {visiblePlans.map((p) => (
                  <td key={p.id} className="py-3 px-4 text-slate-800 dark:text-slate-200">
                    {p.sharingLabelEn}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-400 font-medium">
                  {t.colSupport}
                </td>
                {visiblePlans.map((p) => (
                  <td
                    key={p.id}
                    className="py-3 px-4 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    {p.supportLabelEn}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Paid Payoza Orders */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2.5">
            <span className="inline-flex items-center rounded-md bg-white px-2 py-0.5 border border-slate-200 dark:border-slate-700">
              <img src={PAYOZA_LOGO_URL} alt="Payoza" className="h-4 w-auto object-contain" />
            </span>
            <span>{t.payozaVerifiedOrdersTitle}</span>
          </h2>
        </div>

        {paidPayozaOrders.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-6 text-center text-sm text-slate-500 dark:text-slate-400">
            {t.payozaNoOrdersYet}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321]">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-medium">{t.payozaOrderLabel}</th>
                  <th className="py-3 px-4 font-medium">{t.planSelectedLabel}</th>
                  <th className="py-3 px-4 font-medium">{t.totalPayableLabel}</th>
                  <th className="py-3 px-4 font-medium">{t.colModified}</th>
                  <th className="py-3 px-4 font-medium">{t.shareStatusLabel}</th>
                  <th className="py-3 px-4 font-medium text-right">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
                {paidPayozaOrders.map((order) => (
                  <tr key={order.orderId}>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                      <div>{order.orderId}</div>
                      {order.invoiceNumber && (
                        <div className="text-[11px] text-slate-400">{order.invoiceNumber}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                      <div>{getPlanName(order.planId)} · {formatBytes(order.quotaBytes)}</div>
                      {order.expiresAt && (
                        <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          {order.isActive === false ? 'Expired' : 'Valid until'} {formatShortDate(order.expiresAt, lang)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 tabular-nums">
                      ${order.amountUsd.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {formatShortDate(order.paidAt, lang)}
                    </td>
                    <td className="py-3 px-4 text-emerald-600 dark:text-emerald-400 font-medium">
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t.statusApproved}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedInvoiceOrderId(order.orderId)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Invoice</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Legacy Upgrade Requests (shown only if historical entries exist) */}
      {upgradeRequests.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-400" />
            <span>{t.myRequestsTitle}</span>
          </h2>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321]">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-medium">{t.planSelectedLabel}</th>
                  <th className="py-3 px-4 font-medium">{t.paymentMethodLabel}</th>
                  <th className="py-3 px-4 font-medium">{t.totalPayableLabel}</th>
                  <th className="py-3 px-4 font-medium">{t.colModified}</th>
                  <th className="py-3 px-4 font-medium">{t.shareStatusLabel}</th>
                  <th className="py-3 px-4 font-medium text-right">{t.colActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
                {upgradeRequests.map((req) => (
                  <tr
                    key={req.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                      {getPlanName(req.planId)} ·{' '}
                      {req.billingCycle === 'yearly' ? t.yearly : t.monthly}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      <span className="font-medium">{t.payPayoza}</span>
                      {req.note && (
                        <p className="text-xs text-slate-400 dark:text-slate-500 truncate max-w-[260px]">
                          {req.note}
                        </p>
                      )}
                      {req.adminNote && (
                        <p className="text-xs text-blue-600 dark:text-blue-400 mt-0.5 truncate max-w-[260px]">
                          {req.adminNote}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                      {formatRequestAmount(req)}
                    </td>
                    <td className="py-3 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatShortDate(req.createdAt, lang)}
                    </td>
                    <td
                      className={`py-3 px-4 font-medium whitespace-nowrap ${getStatusColor(req.status)}`}
                    >
                      {getStatusText(req.status)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {req.status === 'pending' && (
                        <button
                          type="button"
                          disabled={cancellingId === req.id}
                          onClick={() => void handleCancelRequest(req.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300 disabled:opacity-50 cursor-pointer"
                        >
                          {cancellingId === req.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          <span>{t.cancelRequest}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Payoza-Only Upgrade Checkout Modal */}
      {modalPlan && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => !creatingCheckout && !verifyingOtp && setModalPlan(null)}
        >
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#0D1321] border border-slate-200 dark:border-slate-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between px-4 py-3 bg-white dark:bg-[#0D1321] border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center rounded-lg bg-white px-2 py-0.5 border border-slate-200 shrink-0">
                  <img
                    src={PAYOZA_LOGO_URL}
                    alt="Payoza"
                    className="h-4 w-auto object-contain"
                  />
                </span>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {t.upgradeModalTitle}
                </h3>
              </div>
              <button
                type="button"
                disabled={creatingCheckout || verifyingOtp}
                onClick={() => setModalPlan(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                aria-label={t.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5">
              {/* Compact Plan Summary */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {modalPlan.nameEn} · {modalPlan.quotaLabelEn}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {billingCycle === 'yearly' ? t.billedYearly : t.billedMonthly}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatTotalAmount(modalPlan, billingCycle)}
                  </div>
                </div>
              </div>

              {/* Payoza Automated Checkout Box */}
              <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center rounded-md bg-white px-1.5 py-0.5 border border-slate-200">
                      <img
                        src={PAYOZA_LOGO_URL}
                        alt="Payoza"
                        className="h-3.5 w-auto object-contain"
                      />
                    </span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      Payoza Checkout
                    </span>
                  </div>
                  {paymentConfig?.payozaWebhookReady && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Auto-Activation</span>
                    </span>
                  )}
                </div>

                {configLoading ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Loading gateway status...</span>
                  </div>
                ) : activeCheckout ? (
                  <div className="space-y-2.5">
                    {activeCheckout.status === 'paid' ? (
                      <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-800 dark:text-emerald-300 space-y-1">
                        <div className="flex items-start gap-2 font-medium">
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{t.payozaPaymentConfirmed}</span>
                        </div>
                        {(activeCheckout.transactionId || activeCheckout.receiptNumber) && (
                          <div className="pl-6 font-mono text-[11px] text-emerald-700 dark:text-emerald-400 space-y-0.5">
                            {activeCheckout.transactionId && (
                              <p>
                                {t.payozaTransactionLabel}: {activeCheckout.transactionId}
                              </p>
                            )}
                            {activeCheckout.receiptNumber && (
                              <p>
                                {t.payozaReceiptLabel}: {activeCheckout.receiptNumber}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <span className="truncate font-mono text-[11px]">
                            {payozaEmail.trim()}
                          </span>
                          <button
                            type="button"
                            disabled={creatingCheckout || verifyingOtp}
                            onClick={() => {
                              setActiveCheckout(null);
                              setOtpInput('');
                              setCheckoutError(null);
                            }}
                            className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                          >
                            Change email
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                              {t.payozaOtpLabel}
                            </label>
                            {otpSecondsLeft !== null &&
                              (otpSecondsLeft > 0 ? (
                                <span className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                                  {Math.floor(otpSecondsLeft / 60)}:
                                  {String(otpSecondsLeft % 60).padStart(2, '0')}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={creatingCheckout || verifyingOtp}
                                  onClick={() => void handleStartPayozaCheckout()}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCcw
                                    className={`w-3 h-3 ${creatingCheckout ? 'animate-spin' : ''}`}
                                  />
                                  <span>{t.payozaResetTimer}</span>
                                </button>
                              ))}
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={otpInput}
                            onChange={(e) => {
                              setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                              setCheckoutError(null);
                            }}
                            placeholder={t.payozaOtpPlaceholder}
                            autoFocus
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-center font-mono text-lg tracking-[0.35em] text-slate-900 dark:text-white placeholder:tracking-normal placeholder:text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                          />
                        </div>

                        {checkoutError && (
                          <p className="text-xs text-rose-600 dark:text-rose-400">
                            {checkoutError}
                          </p>
                        )}

                        <button
                          type="submit"
                          disabled={verifyingOtp || otpInput.length !== 6}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white cursor-pointer"
                        >
                          {verifyingOtp && <Loader2 className="w-4 h-4 animate-spin" />}
                          <span>
                            {verifyingOtp ? t.payozaVerifyingOtp : t.payozaVerifyOtpBtn}
                          </span>
                        </button>
                      </form>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeInstructions && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                        {activeInstructions}
                      </p>
                    )}

                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        {t.payozaEmailLabel}
                      </label>
                      <input
                        type="email"
                        value={payozaEmail}
                        onChange={(e) => {
                          setPayozaEmail(e.target.value);
                          setCheckoutError(null);
                        }}
                        placeholder={t.payozaEmailPlaceholder}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      />
                    </div>

                    {!paymentConfig?.payozaConfigured && (
                      <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 text-xs text-amber-800 dark:text-amber-300 leading-snug space-y-2">
                        <div className="flex items-start gap-2">
                          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{t.payozaNotConfiguredNotice}</span>
                        </div>
                        {onOpenAdminSettings && (
                          <button
                            type="button"
                            onClick={() => {
                              setModalPlan(null);
                              onOpenAdminSettings();
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer"
                          >
                            Open Admin Panel
                          </button>
                        )}
                      </div>
                    )}

                    {checkoutError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400">{checkoutError}</p>
                    )}

                    <button
                      type="button"
                      disabled={creatingCheckout || !paymentConfig?.payozaConfigured}
                      onClick={() => void handleStartPayozaCheckout()}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white cursor-pointer"
                    >
                      {creatingCheckout && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>
                        {creatingCheckout ? t.payozaCreatingCheckout : t.payozaPayBtn}
                      </span>
                    </button>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={creatingCheckout || verifyingOtp}
                    onClick={() => setModalPlan(null)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    {t.close}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      <InvoiceModal
        orderId={selectedInvoiceOrderId}
        onClose={() => setSelectedInvoiceOrderId(null)}
      />
    </div>
  );
}
