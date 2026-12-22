import { useEffect, useState } from 'react';
import {
  db,
  doc,
  getAuthToken,
  handleFirestoreError,
  onSnapshot,
  OperationType,
  serverTimestamp,
  setDoc,
  testFirestoreConnection,
  updateDoc,
} from './lib/db';
import { supabase, toAppUser } from './lib/supabase';
import { Loader2, ShieldAlert } from 'lucide-react';
import type { AppUser as User, Language, ThemeMode, UserProfile } from './lib/types';
import { FREE_QUOTA_BYTES } from './lib/plans';
import { getTranslations } from './lib/i18n';
import { AuthModal, type AuthMode } from './components/AuthModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { DriveWorkspace } from './components/DriveWorkspace';
import { PublicSharePage } from './components/PublicSharePage';
import { PublicInfoPages, type PublicPageKind } from './components/PublicInfoPages';

function extractShareCode(pathname: string): string | null {
  const match = pathname.match(/^\/share\/([a-zA-Z0-9_\-]{4,64})\/?$/);
  return match ? match[1] : null;
}

function extractPublicInfoPage(pathname: string): PublicPageKind | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/privacy') return 'privacy';
  if (clean === '/terms') return 'terms';
  if (clean === '/support') return 'support';
  if (clean === '/docs') return 'docs';
  return null;
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [adminRouteCheck, setAdminRouteCheck] = useState<{
    checkedUid: string | null;
    isAdmin: boolean;
  }>({ checkedUid: null, isAdmin: false });

  const lang: Language = 'en';
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('teradrive_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('teradrive_theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = 'en';
    localStorage.setItem('teradrive_lang', 'en');
  }, []);

  // Listen to browser navigation for /share/:code & public info pages
  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Probe Firestore connectivity once at boot
  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  // Supabase Auth listener
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setUser(toAppUser(data.session?.user));
      setEmailVerified(Boolean(data.session?.user));
      setAuthReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(toAppUser(session?.user));
      setEmailVerified(Boolean(session?.user));
      if (!session?.user) {
        setProfile(null);
      }
      setAuthReady(true);
      // User arrived from a "reset password" email link: ask for a new password.
      if (event === 'PASSWORD_RECOVERY') {
        setAuthMode('newPassword');
        setAuthModalOpen(true);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  // Live onSnapshot subscription to userProfiles/{uid} once email is verified
  useEffect(() => {
    if (!user || !emailVerified) return;
    const profileRef = doc(db, 'userProfiles', user.uid);
    let creating = false;

    const unsub = onSnapshot(
      profileRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setProfile(data);
          if (data.theme === 'light' || data.theme === 'dark') setTheme(data.theme);
        } else if (!creating) {
          creating = true;
          const initial: UserProfile = {
            uid: user.uid,
            email: user.email || '',
            displayName: (user.displayName || user.email?.split('@')[0] || 'User').slice(0, 120),
            photoURL: (user.photoURL || '').slice(0, 1000),
            quotaBytes: FREE_QUOTA_BYTES,
            usedBytes: 0,
            language: 'en',
            theme,
          };
          void setDoc(profileRef, {
            ...initial,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
            .then(() => {
              setProfile(initial);
            })
            .catch((err) => {
              handleFirestoreError(err, OperationType.CREATE, `userProfiles/${user.uid}`);
            });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `userProfiles/${user.uid}`);
      }
    );

    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, emailVerified]);

  const handleToggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user && emailVerified) {
      void updateDoc(doc(db, 'userProfiles', user.uid), {
        theme: next,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
  };

  const navigate = (nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
      setPathname(nextPath);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const t = getTranslations(lang);
  const shareCode = extractShareCode(pathname);
  const publicPage = extractPublicInfoPage(pathname);
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

  // Server-verify admin status whenever someone navigates directly to /admin
  useEffect(() => {
    if (!isAdminRoute || !user || !emailVerified) return;
    if (adminRouteCheck.checkedUid === user.uid) return;
    let cancelled = false;
    void getAuthToken()
      .then((token) =>
        fetch('/api/admin/status', { headers: { Authorization: `Bearer ${token}` } })
      )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        setAdminRouteCheck({ checkedUid: user.uid, isAdmin: Boolean(data?.isAdmin) });
      })
      .catch(() => {
        if (!cancelled) setAdminRouteCheck({ checkedUid: user.uid, isAdmin: false });
      });
    return () => {
      cancelled = true;
    };
  }, [adminRouteCheck.checkedUid, emailVerified, isAdminRoute, user]);

  return (
    <ErrorBoundary>
      {shareCode ? (
        <PublicSharePage
          shareCode={shareCode}
          userUid={user?.uid || null}
          t={t}
          lang={lang}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onSignIn={() => setAuthModalOpen(true)}
          onGoHome={() => navigate('/')}
        />
      ) : publicPage ? (
        <PublicInfoPages
          page={publicPage}
          user={user}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onNavigate={navigate}
          onOpenAuth={() => setAuthModalOpen(true)}
        />
      ) : !authReady ? (
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B0F19]">
          <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
        </div>
      ) : !user ? (
        isAdminRoute ? (
          <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B0F19] p-4">
            <div className="max-w-sm w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Administrator Sign-In Required
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  This console is strictly restricted to authorized administrators.
                </p>
              </div>
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className="w-full py-2 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Return Home
                </button>
              </div>
            </div>
          </div>
        ) : (
          <LandingPage
            t={t}
            lang={lang}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onSignIn={() => setAuthModalOpen(true)}
            onNavigate={navigate}
            signingIn={false}
            authError={null}
          />
        )
      ) : isAdminRoute && adminRouteCheck.checkedUid !== user.uid ? (
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B0F19]">
          <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
        </div>
      ) : isAdminRoute && !adminRouteCheck.isAdmin ? (
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B0F19] p-4">
          <div className="max-w-sm w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
                Access Restricted
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your account does not have administrator permission to access this console.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-blue-600 hover:opacity-90 text-white text-xs font-medium cursor-pointer"
            >
              Back to Drive
            </button>
          </div>
        </div>
      ) : (
        <DriveWorkspace
          user={user}
          profile={profile}
          t={t}
          lang={lang}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onNavigate={navigate}
          onSignOut={() => void handleSignOut()}
          initialNav={isAdminRoute && adminRouteCheck.isAdmin ? 'admin' : 'home'}
        />
      )}

      <AuthModal
        open={authModalOpen}
        initialMode={authMode}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthMode('signin');
        }}
      />
    </ErrorBoundary>
  );
}
