import { useCallback, useEffect, useRef, useState } from 'react';
import { useAutoRefresh } from '../../lib/useAutoRefresh';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RefreshCw,
  Save,
} from 'lucide-react';
import { formatDate } from '../../lib/types';

/* ---------------- Automatic Alerts & Thresholds ---------------- */

interface AlertItem {
  id: string;
  key: string;
  severity: 'info' | 'warning' | 'critical';
  type: string;
  title: string;
  message: string;
  customerId?: string | null;
  status: 'open' | 'acknowledged' | 'resolved';
  acknowledgedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AlertThresholds {
  quotaWarningPct: number;
  quotaCriticalPct: number;
  apiDailyRequestsThreshold: number;
  apiFailureRatePctThreshold: number;
  trafficDailyGbThreshold: number;
  monthlyInfraCostUsdThreshold: number;
  dailyStorageGrowthGbThreshold: number;
  updatedAt: string;
  updatedBy: string;
}

interface AlertsResponse {
  items: AlertItem[];
  thresholds: AlertThresholds;
  counts: { open: number; critical: number; warning: number; info: number };
}

export function AlertsView({
  authHeaders,
  onAuthError,
  onAlertsCountChange,
  onToast,
}: {
  authHeaders: () => Promise<Record<string, string>>;
  onAuthError: () => void;
  onAlertsCountChange?: (openCount: number) => void;
  onToast: (msg: string) => void;
}) {
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('open');
  const [recomputing, setRecomputing] = useState(false);
  const [savingThresholds, setSavingThresholds] = useState(false);
  const [thresholdsDraft, setThresholdsDraft] = useState<AlertThresholds | null>(null);
  const lastLoadedThresholdsRef = useRef('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const params = new URLSearchParams({ severity: severityFilter, status: statusFilter });
      const resp = await fetch(`/api/admin/monitoring/alerts?${params.toString()}`, { headers });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to load alerts');
      const json = (await resp.json()) as AlertsResponse;
      setData(json);
      setThresholdsDraft(json.thresholds);
      lastLoadedThresholdsRef.current = JSON.stringify(json.thresholds);
      onAlertsCountChange?.(json.counts.open);
    } catch {
      setError('Could not load monitoring alerts.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, onAlertsCountChange, onAuthError, severityFilter, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live refresh, but never while alert thresholds are being edited.
  useAutoRefresh(() => {
    if (!thresholdsDraft || JSON.stringify(thresholdsDraft) === lastLoadedThresholdsRef.current) {
      void load();
    }
  });

  const handleUpdateAlert = async (alertId: string, status: 'acknowledged' | 'resolved' | 'open') => {
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/monitoring/alerts/${encodeURIComponent(alertId)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (resp.ok) {
        onToast(`Alert marked ${status}.`);
        await load();
      }
    } catch {
      onToast('Failed to update alert.');
    }
  };

  const handleRecompute = async () => {
    setRecomputing(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/monitoring/recompute', { method: 'POST', headers });
      if (resp.ok) {
        const resJson = (await resp.json()) as { filesCount?: number; triggeredAlerts?: number };
        onToast(`Evaluated ${resJson.filesCount ?? 0} files (${resJson.triggeredAlerts ?? 0} alerts active).`);
        await load();
      }
    } catch {
      onToast('Failed to recompute metrics.');
    } finally {
      setRecomputing(false);
    }
  };

  const handleSaveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thresholdsDraft) return;
    setSavingThresholds(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/monitoring/alert-thresholds', {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(thresholdsDraft),
      });
      if (!resp.ok) throw new Error('Save failed');
      onToast('Alert thresholds updated.');
      await load();
    } catch {
      onToast('Could not update alert thresholds.');
    } finally {
      setSavingThresholds(false);
    }
  };

  const severityColor = (sev: AlertItem['severity']) => {
    if (sev === 'critical') return 'text-rose-600 dark:text-rose-400';
    if (sev === 'warning') return 'text-amber-600 dark:text-amber-400';
    return 'text-blue-600 dark:text-blue-400';
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
            Monitoring Alerts
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Automatic threshold alerts for storage quotas, API spikes, traffic anomalies, and infrastructure spend.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={recomputing}
            onClick={() => void handleRecompute()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${recomputing ? 'animate-spin' : ''}`} />
            <span>Evaluate Now</span>
          </button>
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
            <p className="text-[11px] text-slate-500">Open Alerts</p>
            <p className="text-xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">{data.counts.open}</p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
            <p className="text-[11px] text-slate-500">Critical</p>
            <p className="text-xl font-semibold text-rose-600 dark:text-rose-400 mt-1 tabular-nums">{data.counts.critical}</p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
            <p className="text-[11px] text-slate-500">Warning</p>
            <p className="text-xl font-semibold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">{data.counts.warning}</p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-4">
            <p className="text-[11px] text-slate-500">Info</p>
            <p className="text-xl font-semibold text-blue-600 dark:text-blue-400 mt-1 tabular-nums">{data.counts.info}</p>
          </div>
        </div>
      )}

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80">
          {['open', 'acknowledged', 'resolved', 'all'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize cursor-pointer ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          aria-label="Filter severity"
          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
        >
          <option value="all">All Severities</option>
          <option value="critical">Critical</option>
          <option value="warning">Warning</option>
          <option value="info">Info</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Alert list */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
        {loading && !data ? (
          <div className="py-14 flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
            <span>No alerts match this filter.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {data.items.map((a) => (
              <div key={a.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  {a.severity === 'info' ? (
                    <Info className={`w-4 h-4 shrink-0 mt-0.5 ${severityColor(a.severity)}`} />
                  ) : (
                    <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${severityColor(a.severity)}`} />
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-semibold uppercase text-[11px] ${severityColor(a.severity)}`}>
                        {a.severity}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white">{a.title}</span>
                      <span className="text-[11px] text-slate-400">· {a.status}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{a.message}</p>
                    <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                      Updated {formatDate(a.updatedAt)}
                      {a.acknowledgedBy ? ` · handled by ${a.acknowledgedBy}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {a.status === 'open' && (
                    <button
                      type="button"
                      onClick={() => void handleUpdateAlert(a.id, 'acknowledged')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Acknowledge
                    </button>
                  )}
                  {a.status !== 'resolved' ? (
                    <button
                      type="button"
                      onClick={() => void handleUpdateAlert(a.id, 'resolved')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                    >
                      Resolve
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleUpdateAlert(a.id, 'open')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Configurable thresholds */}
      {thresholdsDraft && (
        <form
          onSubmit={(e) => void handleSaveThresholds(e)}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Alert Threshold Configuration
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Customize automatic warning and critical trigger rules evaluated during every monitoring rollup.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {[
              { key: 'quotaWarningPct', label: 'Quota Warning (%)', step: '1' },
              { key: 'quotaCriticalPct', label: 'Quota Critical (%)', step: '1' },
              { key: 'apiDailyRequestsThreshold', label: 'Daily API Req Spike', step: '10' },
              { key: 'apiFailureRatePctThreshold', label: 'API Failure Rate (%)', step: '1' },
              { key: 'trafficDailyGbThreshold', label: 'Daily Traffic Limit (GB)', step: '1' },
              { key: 'monthlyInfraCostUsdThreshold', label: 'Monthly Infra Cost ($)', step: '1' },
              { key: 'dailyStorageGrowthGbThreshold', label: 'Daily Growth Limit (GB)', step: '1' },
            ].map((field) => (
              <label key={field.key} className="block space-y-1">
                <span className="text-slate-600 dark:text-slate-400 font-medium">{field.label}</span>
                <input
                  type="number"
                  step={field.step}
                  min="0"
                  value={thresholdsDraft[field.key as keyof AlertThresholds] as number}
                  onChange={(e) =>
                    setThresholdsDraft((prev) =>
                      prev ? { ...prev, [field.key]: Number(e.target.value) } : prev
                    )
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
                />
              </label>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-[11px] text-slate-400">
              Last updated {formatDate(thresholdsDraft.updatedAt)} by {thresholdsDraft.updatedBy}
            </span>
            <button
              type="submit"
              disabled={savingThresholds}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Thresholds</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/* ---------------- Settings -> Infrastructure Pricing ---------------- */

interface InfrastructurePricing {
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
  effectiveFrom: string;
  updatedAt: string;
  updatedBy: string;
}

interface PricingHistoryEntry {
  id: string;
  effectiveFrom: string;
  recordedAt: string;
  updatedBy: string;
  note: string;
  pricing: InfrastructurePricing;
}

export function InfrastructurePricingView({
  authHeaders,
  onAuthError,
  onToast,
}: {
  authHeaders: () => Promise<Record<string, string>>;
  onAuthError: () => void;
  onToast: (msg: string) => void;
}) {
  const [draft, setDraft] = useState<InfrastructurePricing | null>(null);
  const lastLoadedPricingRef = useRef('');
  const [history, setHistory] = useState<PricingHistoryEntry[]>([]);
  const [effectiveFrom, setEffectiveFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/monitoring/pricing', { headers });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Failed to load pricing');
      const json = (await resp.json()) as {
        pricing: InfrastructurePricing;
        history: PricingHistoryEntry[];
      };
      setDraft(json.pricing);
      setHistory(json.history || []);
      lastLoadedPricingRef.current = JSON.stringify(json.pricing);
    } catch {
      setError('Could not load infrastructure pricing settings.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live refresh, but never while pricing edits are unsaved.
  useAutoRefresh(() => {
    if (draft && JSON.stringify(draft) === lastLoadedPricingRef.current) void load();
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/monitoring/pricing', {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...draft,
          effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`).toISOString(),
          note: note.trim() || 'Updated infrastructure pricing assumptions',
        }),
      });
      if (resp.status === 401 || resp.status === 403 || resp.status === 423) {
        onAuthError();
        return;
      }
      if (!resp.ok) throw new Error('Save failed');
      setNote('');
      onToast('Infrastructure pricing saved and archived to history.');
      await load();
    } catch {
      onToast('Could not save infrastructure pricing.');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !draft) {
    return (
      <div className="py-20 flex items-center justify-center">
        <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
          Infrastructure Pricing
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Configurable Cloudflare R2 rates, account-level free-tier allowances, and monthly operating costs. Every update appends an effective-dated entry to Pricing History.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {draft && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-5"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
              Cloudflare R2 Unit Rates (Assumptions)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {[
                { key: 'r2StoragePricePerGbMonth', label: 'Storage ($ / GB-month)', step: '0.0001' },
                { key: 'r2ClassAPricePerMillion', label: 'Class A ($ / million ops)', step: '0.01' },
                { key: 'r2ClassBPricePerMillion', label: 'Class B ($ / million ops)', step: '0.01' },
                { key: 'r2EgressPricePerGb', label: 'Internet Egress ($ / GB)', step: '0.001' },
              ].map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="text-slate-600 dark:text-slate-400 font-medium">{f.label}</span>
                  <input
                    type="number"
                    step={f.step}
                    min="0"
                    value={draft[f.key as keyof InfrastructurePricing] as number}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, [f.key]: Number(e.target.value) } : prev))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
              Account-Level Free-Tier Allowances
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              {[
                { key: 'freeStorageGbMonth', label: 'Free Storage (GB-month)', step: '1' },
                { key: 'freeClassAOpsMonthly', label: 'Free Class A Ops / month', step: '10000' },
                { key: 'freeClassBOpsMonthly', label: 'Free Class B Ops / month', step: '100000' },
              ].map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="text-slate-600 dark:text-slate-400 font-medium">{f.label}</span>
                  <input
                    type="number"
                    step={f.step}
                    min="0"
                    value={draft[f.key as keyof InfrastructurePricing] as number}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, [f.key]: Number(e.target.value) } : prev))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
              Fixed Monthly Overhead & Payment Fees
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              {[
                { key: 'monthlyHostingCostUsd', label: 'Hosting ($ / mo)', step: '0.01' },
                { key: 'monthlyDatabaseCostUsd', label: 'Database ($ / mo)', step: '0.01' },
                { key: 'paymentFeePercent', label: 'Payment Fee (%)', step: '0.01' },
                { key: 'paymentFixedFeeUsd', label: 'Fixed Fee / Order ($)', step: '0.01' },
                { key: 'otherMonthlyExpensesUsd', label: 'Other Expenses ($ / mo)', step: '0.01' },
              ].map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="text-slate-600 dark:text-slate-400 font-medium">{f.label}</span>
                  <input
                    type="number"
                    step={f.step}
                    min="0"
                    value={draft[f.key as keyof InfrastructurePricing] as number}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, [f.key]: Number(e.target.value) } : prev))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
            <label className="block space-y-1">
              <span className="text-slate-600 dark:text-slate-400 font-medium">Effective Date</span>
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white tabular-nums"
              />
            </label>
            <label className="block sm:col-span-2 space-y-1">
              <span className="text-slate-600 dark:text-slate-400 font-medium">Change Note</span>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Updated hosting tier or Cloudflare rate adjustment"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </label>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer h-[34px]"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save New Version</span>
            </button>
          </div>
        </form>
      )}

      {/* Immutable Pricing History */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Pricing History (Effective-Dated)
          </h3>
        </div>
        {history.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">No pricing history entries yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Effective From</th>
                  <th className="px-3 py-2.5 font-medium text-right">Storage / GB</th>
                  <th className="px-3 py-2.5 font-medium text-right">Class A / M</th>
                  <th className="px-3 py-2.5 font-medium text-right">Class B / M</th>
                  <th className="px-3 py-2.5 font-medium text-right">Hosting + DB</th>
                  <th className="px-3 py-2.5 font-medium">Note</th>
                  <th className="px-4 py-2.5 font-medium">Updated By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="px-4 py-2.5 tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                      {formatDate(h.effectiveFrom)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      ${h.pricing.r2StoragePricePerGbMonth.toFixed(4)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      ${h.pricing.r2ClassAPricePerMillion.toFixed(2)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      ${h.pricing.r2ClassBPricePerMillion.toFixed(2)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      ${(h.pricing.monthlyHostingCostUsd + h.pricing.monthlyDatabaseCostUsd).toFixed(2)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400 max-w-[260px] truncate">
                      {h.note}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 text-[11px]">{h.updatedBy}</td>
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
