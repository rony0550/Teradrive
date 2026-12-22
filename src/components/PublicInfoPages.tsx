import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Code2,
  Copy,
  FileText,
  LifeBuoy,
  Loader2,
  Moon,
  Shield,
  Sun,
} from 'lucide-react';
import type { AppUser as User } from '../lib/types';
import type { ThemeMode } from '../lib/types';
import { getAuthToken } from '../lib/db';

export type PublicPageKind = 'privacy' | 'terms' | 'support' | 'docs';

interface PublicInfoPagesProps {
  page: PublicPageKind;
  user: User | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onOpenAuth: () => void;
}

export function PublicInfoPages({
  page,
  user,
  theme,
  onToggleTheme,
  onNavigate,
  onOpenAuth,
}: PublicInfoPagesProps) {
  const [name, setName] = useState(user?.displayName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [category, setCategory] = useState<'general' | 'billing' | 'api' | 'abuse' | 'bug'>('general');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [ticketConfirmation, setTicketConfirmation] = useState<{ ticketId: string; createdAt: string } | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-teradrive-app.run.app';

  const handleSupportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setTicketConfirmation(null);
    setSubmitting(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (user) {
        try {
          const token = await getAuthToken();
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          /* ignore */
        }
      }
      const resp = await fetch('/api/support', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name, email, category, subject, message }),
      });
      const data = (await resp.json()) as { ok?: boolean; ticketId?: string; createdAt?: string; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Could not submit support request');
      }
      setTicketConfirmation({
        ticketId: data.ticketId || 'Ticket created',
        createdAt: data.createdAt || new Date().toISOString(),
      });
      setSubject('');
      setMessage('');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const copySnippet = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedSnippet(id);
    setTimeout(() => setCopiedSnippet(null), 1800);
  };

  const curlUploadSnippet = `curl -X POST "${origin}/api/v1/upload" \\
  -H "X-API-Key: td_live_YOUR_API_KEY" \\
  -F "file=@./photo.jpg" \\
  -F "folder=website-media" \\
  -F "public=true"`;

  const jsUploadSnippet = `const form = new FormData();
form.append('file', fileInput.files[0]);
form.append('folder', 'user-uploads');
form.append('public', 'true');

const res = await fetch('${origin}/api/v1/upload', {
  method: 'POST',
  headers: { 'X-API-Key': 'td_live_YOUR_API_KEY' },
  body: form,
});
const { file } = await res.json();
console.log('CDN URL:', file.cdnUrl, 'Stream URL:', file.streamUrl);`;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* 3-Zone Top Bar */}
      <header className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-[#0B0F19]/85 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/');
            }}
            className="inline-flex items-center gap-2.5 text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <svg className="w-7 h-7 text-blue-600 dark:text-blue-500 shrink-0" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="24" height="24" rx="7" fill="currentColor" fillOpacity="0.12" />
              <path d="M9.5 18.5h9a3.2 3.2 0 0 0 .45-6.37A4.8 4.8 0 0 0 9.8 10.6a3.5 3.5 0 0 0-.3 7.9Z" fill="currentColor" />
              <path d="M9.5 21h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
            </svg>
            <span>TeraDrive</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="/docs"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/docs');
              }}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                page === 'docs' ? 'text-blue-600 dark:text-blue-400 font-semibold' : ''
              }`}
            >
              API Docs
            </a>
            <a
              href="/support"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/support');
              }}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                page === 'support' ? 'text-blue-600 dark:text-blue-400 font-semibold' : ''
              }`}
            >
              Support
            </a>
            <a
              href="/privacy"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/privacy');
              }}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                page === 'privacy' ? 'text-blue-600 dark:text-blue-400 font-semibold' : ''
              }`}
            >
              Privacy
            </a>
            <a
              href="/terms"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/terms');
              }}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                page === 'terms' ? 'text-blue-600 dark:text-blue-400 font-semibold' : ''
              }`}
            >
              Terms
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => (user ? onNavigate('/') : onOpenAuth())}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {user ? 'Open Drive' : 'Sign in'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-6 py-12">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white mb-6 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to {user ? 'Drive' : 'Home'}
        </button>

        {page === 'privacy' && (
          <article className="rounded-2xl bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 p-8 space-y-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Privacy Policy</h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">Effective Date: 2026</p>
              </div>
            </div>

            <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <section className="space-y-1.5">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">1. Account & File Data</h2>
                <p>
                  TeraDrive collects your account identity (email address, display name, and authentication UID) through Firebase Authentication to isolate your personal drive, storage quota, and billing history. Uploaded file binaries are stored securely in TeraDrive Object Storage keyed strictly by random storage identifiers.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">2. Public Share Links & API Media</h2>
                <p>
                  Files remain private by default. When you create a public or passcode-protected share link, or upload media via the External Storage API with <code className="text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">public=true</code>, anyone holding the share code or CDN URL can access the file according to the permissions you configured. Owner email addresses are never exposed on public share responses.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">3. Payments & Invoices</h2>
                <p>
                  Plan upgrades are processed through Payoza checkout & OTP verification. TeraDrive stores only transaction references, order IDs, invoice numbers, and storage quota entitlements—never raw card or wallet credentials.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">4. Deletion & Retention</h2>
                <p>
                  Permanently deleting a file from your Recycle Bin immediately removes the binary object and active share links associated with that file. To request full account data deletion or raise a privacy inquiry, contact our team on the Support page.
                </p>
              </section>
            </div>
          </article>
        )}

        {page === 'terms' && (
          <article className="rounded-2xl bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 p-8 space-y-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Terms of Service</h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">Updated: 2026</p>
              </div>
            </div>

            <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <section className="space-y-1.5">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">1. Acceptable Use</h2>
                <p>
                  You retain ownership of all files you upload to TeraDrive. You agree not to host, distribute, or link malware, phishing pages, pirated copyrighted media, or unlawful content. Accounts violating these terms may be suspended and abusive files removed.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">2. Quotas, Plan Limits & Renewals</h2>
                <p>
                  Free accounts start with 1 GB of storage and per-file upload limits defined by your active plan. Paid subscriptions grant expanded storage and larger single-file limits for the selected monthly (30-day) or yearly (365-day) billing term. If a paid subscription expires, existing files remain intact while new uploads pause until you renew or free up space.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">3. External Storage API</h2>
                <p>
                  Developer API keys are subject to per-key rate limits, allowed-origin restrictions, and your account&apos;s storage quota. Keep API keys confidential on your backend or restrict browser keys using explicit Allowed Origins.
                </p>
              </section>
            </div>
          </article>
        )}

        {page === 'support' && (
          <div className="grid md:grid-cols-5 gap-6">
            <div className="md:col-span-2 space-y-4">
              <div className="rounded-2xl bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 p-6 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <LifeBuoy className="w-5 h-5" />
                </div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-white">Support & Abuse Reporting</h1>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Need help with storage billing, Payoza verification, API integration, or reporting an abusive public link? Submit a ticket and our team will review it directly in the admin queue.
                </p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 p-6 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-white text-sm">Typical response times</p>
                <p>Billing & Payoza verification: within 1–4 hours</p>
                <p>Developer API & storage integration: within 12 hours</p>
                <p>Abuse or takedown reports: prioritized review</p>
              </div>
            </div>

            <div className="md:col-span-3 rounded-2xl bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 p-6 sm:p-8">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-4">Submit a request</h2>

              {ticketConfirmation && (
                <div className="mb-5 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-xs text-emerald-800 dark:text-emerald-200 space-y-1">
                    <p className="font-semibold text-sm">Support request received</p>
                    <p>Ticket Reference: <span className="font-mono font-semibold">{ticketConfirmation.ticketId}</span></p>
                  </div>
                </div>
              )}

              {submitError && (
                <div className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
                  {submitError}
                </div>
              )}

              <form onSubmit={handleSupportSubmit} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Your name
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Morgan"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Email address
                    </label>
                    <input
                      type="email"
                      required
                      maxLength={254}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Topic
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as typeof category)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="general">General Question</option>
                    <option value="billing">Billing & Payoza Payment</option>
                    <option value="api">External Storage API</option>
                    <option value="bug">Bug / Technical Issue</option>
                    <option value="abuse">Abuse / DMCA Report</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Subject
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={140}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Brief summary of your request"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Message
                  </label>
                  <textarea
                    required
                    minLength={10}
                    maxLength={2000}
                    rows={5}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Share order IDs, share links, or API details so we can help quickly..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {submitting ? 'Submitting...' : 'Send support request'}
                </button>
              </form>
            </div>
          </div>
        )}

        {page === 'docs' && (
          <div className="space-y-6">
            <div className="rounded-2xl bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 p-8 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <Code2 className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-2xl font-bold text-slate-900 dark:text-white">TeraDrive External Storage API</h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Connect third-party websites, mobile apps, and backends directly to your TeraDrive storage quota
                  </p>
                </div>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Generate scoped API keys (<code className="text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">td_live_...</code>) inside the Developer API tab of your TeraDrive dashboard. External apps can upload images, videos, audio, documents, or archives and receive instant signed stream URLs and optional public CDN URLs.
              </p>

              <div className="grid sm:grid-cols-2 gap-4 pt-2">
                {[
                  { method: 'POST', path: '/api/v1/upload', desc: 'Upload multipart/form-data or raw binary files (requires upload scope).' },
                  { method: 'GET', path: '/api/v1/files', desc: 'List uploaded API files filtered by category, folder tag, or search query.' },
                  { method: 'GET', path: '/api/v1/quota', desc: 'Inspect remaining storage quota and active per-file upload limits.' },
                  { method: 'DELETE', path: '/api/v1/files/:fileId', desc: 'Permanently delete a stored API file and reclaim quota.' },
                ].map((ep) => (
                  <div key={ep.path} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-900/50">
                    <div className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                      {ep.method} {ep.path}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{ep.desc}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">cURL Upload Example</h2>
                <button
                  type="button"
                  onClick={() => copySnippet('curl', curlUploadSnippet)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedSnippet === 'curl' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-xs overflow-x-auto font-mono leading-relaxed">
                {curlUploadSnippet}
              </pre>

              <div className="flex items-center justify-between pt-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Browser / Frontend Fetch Example</h2>
                <button
                  type="button"
                  onClick={() => copySnippet('js', jsUploadSnippet)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedSnippet === 'js' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-xs overflow-x-auto font-mono leading-relaxed">
                {jsUploadSnippet}
              </pre>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => (user ? onNavigate('/') : onOpenAuth())}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
                >
                  {user ? 'Manage API keys in Drive' : 'Sign in to create an API key'}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200/80 dark:border-slate-800/80 py-6">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span>© {new Date().getFullYear()} TeraDrive. All rights reserved.</span>
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => onNavigate('/docs')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              API Docs
            </button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => onNavigate('/support')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Support
            </button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => onNavigate('/privacy')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Privacy
            </button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => onNavigate('/terms')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Terms
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
