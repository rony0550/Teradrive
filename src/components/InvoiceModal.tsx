import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Printer, X } from 'lucide-react';
import { getAuthToken } from '../lib/supabase';

export interface InvoiceDetails {
  invoiceNumber: string;
  orderId: string;
  issuedAt: string;
  paidAt: string;
  expiresAt: string;
  customerName: string;
  customerEmail: string;
  planId: string;
  planName: string;
  billingCycle: 'monthly' | 'yearly';
  quotaBytes: number;
  quotaLabel: string;
  amountUsd: number;
  amountBdt: number;
  currency: string;
  paymentMethod: string;
  transactionId: string;
  receiptNumber: string;
  paymentId: string;
  status: string;
}

interface InvoiceModalProps {
  orderId: string | null;
  onClose: () => void;
}

export function InvoiceModal({ orderId, onClose }: InvoiceModalProps) {
  const [invoice, setInvoice] = useState<InvoiceDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!orderId) {
      setInvoice(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const token = await getAuthToken();
        const resp = await fetch(`/api/payments/orders/${encodeURIComponent(orderId)}/invoice`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await resp.json()) as InvoiceDetails & { error?: string };
        if (!resp.ok) throw new Error(data.error || 'Could not load invoice');
        if (!cancelled) setInvoice(data);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load invoice');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [orderId]);

  if (!orderId) return null;

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 print:p-0 print:bg-white">
      <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden print:shadow-none print:border-0 print:max-w-none print:rounded-none print:bg-white print:text-slate-900">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between print:hidden">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Payment Receipt & Invoice
          </h2>
          <div className="flex items-center gap-2">
            {invoice && (
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print / Save PDF
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close invoice"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8">
          {loading ? (
            <div className="py-12 flex items-center justify-center">
              <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          ) : invoice ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
                <div>
                  <p className="text-xl font-bold text-slate-900 dark:text-white print:text-slate-900">
                    TeraDrive
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Cloud Storage & File Sharing Service
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs uppercase tracking-wider text-slate-400">Invoice</p>
                  <p className="text-base font-mono font-semibold text-slate-900 dark:text-white print:text-slate-900">
                    {invoice.invoiceNumber}
                  </p>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 mt-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Paid
                  </span>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1">
                  <p className="text-slate-400 uppercase tracking-wider text-[11px]">Billed To</p>
                  <p className="font-semibold text-slate-900 dark:text-white print:text-slate-900 text-sm">
                    {invoice.customerName}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 print:text-slate-700">
                    {invoice.customerEmail}
                  </p>
                </div>
                <div className="space-y-1 sm:text-right">
                  <p className="text-slate-400 uppercase tracking-wider text-[11px]">Billing Dates</p>
                  <p className="text-slate-700 dark:text-slate-300 print:text-slate-700">
                    Paid on: <span className="font-medium text-slate-900 dark:text-white print:text-slate-900">{fmtDate(invoice.paidAt)}</span>
                  </p>
                  <p className="text-slate-700 dark:text-slate-300 print:text-slate-700">
                    Valid until: <span className="font-medium text-slate-900 dark:text-white print:text-slate-900">{fmtDate(invoice.expiresAt)}</span>
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Description</th>
                      <th className="py-2.5 px-4 font-medium">Quota</th>
                      <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    <tr>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900 dark:text-white print:text-slate-900">
                          TeraDrive {invoice.planName} Plan ({invoice.billingCycle === 'yearly' ? 'Annual' : 'Monthly'})
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                          Order ID: <span className="font-mono">{invoice.orderId}</span>
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 print:text-slate-700">
                        {invoice.quotaLabel}
                      </td>
                      <td className="py-3.5 px-4 text-right font-semibold text-slate-900 dark:text-white print:text-slate-900 tabular-nums">
                        ${invoice.amountUsd.toFixed(2)} USD
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                <div className="space-y-1 text-slate-500 dark:text-slate-400">
                  <p>Payment Method: {invoice.paymentMethod}</p>
                  {invoice.transactionId && (
                    <p>
                      Transaction ID: <span className="font-mono text-slate-700 dark:text-slate-300">{invoice.transactionId}</span>
                    </p>
                  )}
                  {invoice.receiptNumber && (
                    <p>
                      Gateway Receipt: <span className="font-mono text-slate-700 dark:text-slate-300">{invoice.receiptNumber}</span>
                    </p>
                  )}
                </div>
                <div className="sm:text-right">
                  <p className="text-slate-400">Total Paid</p>
                  <p className="text-xl font-bold text-slate-900 dark:text-white print:text-slate-900 tabular-nums">
                    ${invoice.amountUsd.toFixed(2)} USD
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
