import { useState } from 'react';
import { ArrowRight, HardDrive, Lock, Moon, Play, Sun, UploadCloud } from 'lucide-react';
import type { Language, ThemeMode } from '../lib/types';
import type { Translations } from '../lib/i18n';
import {
  formatPlanPrice,
  type BillingCycle,
} from '../lib/plans';
import { useStoragePlans } from '../lib/useStoragePlans';

interface LandingPageProps {
  t: Translations;
  lang: Language;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignIn: () => void;
  onNavigate?: (path: string) => void;
  signingIn: boolean;
  authError: string | null;
}

const HERO_IMG = '/src/assets/images/hero_cloud_workspace_1797702894155.jpg';

export function LandingPage({
  t,
  lang,
  theme,
  onToggleTheme,
  onSignIn,
  onNavigate,
  signingIn,
  authError,
}: LandingPageProps) {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const { plans } = useStoragePlans();
  const visiblePlans = plans.filter((p) => p.enabled !== false);

  const features = [
    { icon: UploadCloud, title: t.feat1Title, desc: t.feat1Desc },
    { icon: Play, title: t.feat2Title, desc: t.feat2Desc },
    { icon: Lock, title: t.feat3Title, desc: t.feat3Desc },
    { icon: HardDrive, title: t.feat4Title, desc: t.feat4Desc },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Top Bar Contract: strictly 3 zones */}
      <header className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-[#0B0F19]/85 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <a
            href="/"
            className="inline-flex items-center gap-2.5 text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <svg
              className="w-7 h-7 text-blue-600 dark:text-blue-500 shrink-0"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
            >
              <rect x="2" y="2" width="24" height="24" rx="7" fill="currentColor" fillOpacity="0.12" />
              <path
                d="M9.5 18.5h9a3.2 3.2 0 0 0 .45-6.37A4.8 4.8 0 0 0 9.8 10.6a3.5 3.5 0 0 0-.3 7.9Z"
                fill="currentColor"
              />
              <path d="M9.5 21h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
            </svg>
            <span>{t.appName}</span>
          </a>

          {/* Zone 2: Concise single-line nav links (4 links) */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="#features"
              className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t.navFeatures}
            </a>
            <a
              href="#pricing"
              className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t.navPricing}
            </a>
            <a
              href="/docs"
              onClick={(e) => {
                if (onNavigate) {
                  e.preventDefault();
                  onNavigate('/docs');
                }
              }}
              className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              API Docs
            </a>
            <a
              href="/support"
              onClick={(e) => {
                if (onNavigate) {
                  e.preventDefault();
                  onNavigate('/support');
                }
              }}
              className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Support
            </a>
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t.signInBtn}
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Hero */}
      <main className="flex-1">
        <section className="max-w-7xl mx-auto px-6 py-14 lg:py-20">
          <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <div className="flex items-center gap-4 mb-6 text-xs text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer font-medium"
                >
                  {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
                </button>
              </div>

              <h1
                className="text-3xl sm:text-4xl lg:text-[3.1rem] font-bold tracking-tight text-slate-900 dark:text-white leading-[1.18] mb-5"
                style={{ textWrap: 'balance' }}
              >
                {t.heroTitle}
              </h1>

              <p className="text-base lg:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl mb-8">
                {t.heroSubtitle}
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={signingIn}
                  className="inline-flex items-center justify-center gap-2.5 px-6 py-3 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4 shrink-0" />
                  {signingIn ? 'Signing in...' : t.heroPrimaryCta}
                </button>
                <a
                  href="#pricing"
                  className="inline-flex items-center justify-center px-5 py-3 text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800/60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {t.navPricing}
                </a>
              </div>

              {authError && (
                <p className="mt-4 text-sm text-rose-600 dark:text-rose-400">
                  {authError}
                </p>
              )}

              <p className="mt-7 text-xs text-slate-500 dark:text-slate-400">
                {t.heroNote}
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[300px] lg:min-h-[420px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-gradient-to-br from-slate-200 via-slate-100 to-blue-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-950">
                <img
                  src={HERO_IMG}
                  alt="TeraDrive workspace preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section id="features" className="max-w-7xl mx-auto px-6 py-16 border-t border-slate-200/80 dark:border-slate-800/80">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white mb-10">
            {t.featuresTitle}
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-8">
            {features.map((item, idx) => {
              const Icon = item.icon;
              const anchorId = idx === 2 ? 'sharing' : idx === 3 ? 'security' : undefined;
              return (
                <div key={item.title} id={anchorId} className="space-y-3">
                  <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Pricing Section */}
        <section id="pricing" className="max-w-7xl mx-auto px-6 py-16 border-t border-slate-200/80 dark:border-slate-800/80">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white mb-3">
                {t.pricingTitle}
              </h2>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
                {t.pricingSubtitle}
              </p>
            </div>

            {/* Interactive Segmented Toggle */}
            <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 self-start md:self-auto shrink-0">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  billingCycle === 'yearly'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.yearly} · {t.save20}
              </button>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {visiblePlans.map((plan) => {
              const name = plan.nameEn;
              const quotaLabel = plan.quotaLabelEn;
              const audience = plan.audienceEn;
              const maxUpload = plan.maxUploadLabelEn;
              const versions = plan.versionLimitEn;
              const sharing = plan.sharingLabelEn;
              const isRec = Boolean(plan.recommended);

              return (
                <div
                  key={plan.id}
                  className={`flex flex-col rounded-xl p-6 border transition-colors ${
                    isRec
                      ? 'bg-blue-50/40 dark:bg-blue-950/20 border-blue-500/60 dark:border-blue-500/50'
                      : 'bg-white dark:bg-[#0D1321] border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2 mb-1">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {name}
                    </h3>
                    {isRec && (
                      <span className="text-xs font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap">
                        {t.recommended}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-5 min-h-[2rem]">
                    {audience}
                  </p>

                  <div className="mb-5 pb-5 border-b border-slate-200/80 dark:border-slate-800">
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white tabular-nums">
                        {formatPlanPrice(plan, billingCycle, lang)}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {t.perMonth}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      {quotaLabel} · {plan.monthlyUsd === 0 ? t.planFreeLabel : billingCycle === 'yearly' ? t.billedYearly : t.billedMonthly}
                    </p>
                  </div>

                  <dl className="space-y-2.5 text-xs mb-6 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400">{t.colMaxUpload}</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums text-right">{maxUpload}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400">{t.colVersions}</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-200 text-right">{versions}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400">{t.colSharing}</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-200 text-right">{sharing}</dd>
                    </div>
                  </dl>

                  <button
                    type="button"
                    onClick={onSignIn}
                    disabled={signingIn}
                    className={`w-full py-2.5 px-4 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isRec
                        ? 'bg-blue-600 hover:bg-blue-700 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100'
                    }`}
                  >
                    {plan.id === 'free' ? t.heroPrimaryCta : t.requestUpgrade}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200/80 dark:border-slate-800/80 py-6">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span>{t.footerCopy}</span>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <a href="#features" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              {t.navFeatures}
            </a>
            <span aria-hidden="true">·</span>
            <a href="#pricing" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              {t.navPricing}
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/docs"
              onClick={(e) => {
                if (onNavigate) {
                  e.preventDefault();
                  onNavigate('/docs');
                }
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              API Docs
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/support"
              onClick={(e) => {
                if (onNavigate) {
                  e.preventDefault();
                  onNavigate('/support');
                }
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              Support
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/privacy"
              onClick={(e) => {
                if (onNavigate) {
                  e.preventDefault();
                  onNavigate('/privacy');
                }
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              Privacy
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/terms"
              onClick={(e) => {
                if (onNavigate) {
                  e.preventDefault();
                  onNavigate('/terms');
                }
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              Terms
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
