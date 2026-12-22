import { useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  KeyRound,
  Loader2,
  Mail,
  Moon,
  Palette,
  ShieldAlert,
  Sun,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { db, doc, getAuthToken, serverTimestamp, updateDoc } from '../lib/db';
import { supabase } from '../lib/supabase';
import type { AppUser as User, ThemeMode, UserProfile } from '../lib/types';

interface SettingsViewProps {
  user: User;
  profile: UserProfile | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignOut: () => void;
  onToast: (msg: string) => void;
}

function SectionCard({
  icon,
  title,
  desc,
  children,
  tone = 'default',
}: {
  icon: ReactNode;
  title: string;
  desc: string;
  children: ReactNode;
  tone?: 'default' | 'danger';
}) {
  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
      <div
        className={`px-5 py-4 border-b flex items-start gap-3 ${
          tone === 'danger'
            ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/25'
            : 'border-slate-200 dark:border-slate-800'
        }`}
      >
        <div
          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
            tone === 'danger'
              ? 'bg-rose-100 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400'
              : 'bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400'
          }`}
        >
          {icon}
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{desc}</p>
        </div>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function SettingsView({
  user,
  profile,
  theme,
  onToggleTheme,
  onSignOut,
  onToast,
}: SettingsViewProps) {
  // ---- Profile ----
  const [displayName, setDisplayName] = useState(profile?.displayName || user.displayName || '');
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || user.photoURL || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // ---- Password ----
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwOk, setPwOk] = useState<string | null>(null);

  // ---- Danger zone ----
  const [confirmEmail, setConfirmEmail] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const initials = (displayName || user.email || 'U').trim().charAt(0).toUpperCase();

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    const name = displayName.trim().slice(0, 80);
    if (!name) {
      setProfileError('Display name cannot be empty.');
      return;
    }
    setSavingProfile(true);
    try {
      const photo = photoURL.trim();
      await updateDoc(doc(db, 'userProfiles', user.uid), {
        displayName: name,
        photoURL: photo,
        updatedAt: serverTimestamp(),
      });
      // Keep auth metadata in sync so the app header reflects the new name.
      const { error } = await supabase.auth.updateUser({ data: { displayName: name, avatar_url: photo } });
      if (error) throw error;
      onToast('Profile updated.');
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUpdatePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwOk(null);
    if (newPw.length < 6) {
      setPwError('New password must be at least 6 characters long.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwError('New passwords do not match.');
      return;
    }
    setSavingPw(true);
    try {
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPw,
      });
      if (verifyError) throw new Error('Your current password is incorrect.');
      const { error: updateError } = await supabase.auth.updateUser({ password: newPw });
      if (updateError) throw updateError;
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      setPwOk('Password updated successfully.');
      onToast('Password updated.');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setSavingPw(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteError(null);
    if (confirmEmail.trim().toLowerCase() !== (user.email || '').toLowerCase()) {
      setDeleteError('Type your email address exactly to confirm.');
      return;
    }
    setDeleting(true);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      });
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) throw new Error(data?.error || 'Could not delete the account.');
      onToast('Your account has been deleted.');
      onSignOut();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete the account.');
      setDeleting(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500';

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Manage your profile, password and account.
        </p>
      </div>

      {/* ---- Profile & Appearance ---- */}
      <SectionCard
        icon={<UserIcon className="w-4 h-4" />}
        title="Profile"
        desc="Your name and avatar shown across TeraDrive."
      >
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="flex items-center gap-4">
            {photoURL.trim() ? (
              <img
                src={photoURL.trim()}
                alt=""
                className="w-14 h-14 rounded-full object-cover border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-blue-600 text-white flex items-center justify-center text-lg font-semibold">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                {displayName || user.email}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                <Mail className="w-3.5 h-3.5" />
                {user.email}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Display name
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={80}
              className={inputClass}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Avatar image URL
            </label>
            <input
              type="url"
              value={photoURL}
              onChange={(e) => setPhotoURL(e.target.value)}
              placeholder="https://example.com/avatar.png"
              className={inputClass}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Email address
            </label>
            <input type="email" value={user.email} readOnly disabled className={`${inputClass} opacity-70 cursor-not-allowed`} />
            <p className="text-[11px] text-slate-400 mt-1">Email cannot be changed here.</p>
          </div>

          {profileError && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
              {profileError}
            </div>
          )}

          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {savingProfile && <Loader2 className="w-4 h-4 animate-spin" />}
            Save profile
          </button>
        </form>

        <div className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2 mb-3">
            <Palette className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Appearance</span>
          </div>
          <div className="grid grid-cols-2 gap-3 max-w-xs">
            <button
              type="button"
              onClick={() => theme !== 'light' && onToggleTheme()}
              className={`inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                theme === 'light'
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Sun className="w-4 h-4" />
              Light
            </button>
            <button
              type="button"
              onClick={() => theme !== 'dark' && onToggleTheme()}
              className={`inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                theme === 'dark'
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Moon className="w-4 h-4" />
              Dark
            </button>
          </div>
        </div>
      </SectionCard>

      {/* ---- Security / Password ---- */}
      <SectionCard
        icon={<KeyRound className="w-4 h-4" />}
        title="Security"
        desc="Change the password used to sign in with email."
      >
        <form onSubmit={handleUpdatePassword} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Current password
            </label>
            <input
              type="password"
              autoComplete="current-password"
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                New password
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="At least 6 characters"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Confirm new password
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          {pwError && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
              {pwError}
            </div>
          )}
          {pwOk && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-700 dark:text-emerald-300">
              {pwOk}
            </div>
          )}

          <button
            type="submit"
            disabled={savingPw}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {savingPw && <Loader2 className="w-4 h-4 animate-spin" />}
            Update password
          </button>
        </form>
      </SectionCard>

      {/* ---- Danger Zone ---- */}
      <SectionCard
        icon={<ShieldAlert className="w-4 h-4" />}
        title="Danger zone"
        desc="Permanently delete your account and all of its data."
        tone="danger"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              This removes your login account, files, folders, shares and collaborators. This action
              cannot be undone.
            </span>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Type <strong className="font-semibold">{user.email}</strong> to confirm
            </label>
            <input
              type="email"
              value={confirmEmail}
              onChange={(e) => setConfirmEmail(e.target.value)}
              placeholder={user.email}
              className={inputClass}
            />
          </div>

          {deleteError && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
              {deleteError}
            </div>
          )}

          <button
            type="button"
            onClick={handleDeleteAccount}
            disabled={deleting || confirmEmail.trim().toLowerCase() !== (user.email || '').toLowerCase()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
          >
            {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            Delete my account
          </button>
        </div>
      </SectionCard>
    </div>
  );
}
