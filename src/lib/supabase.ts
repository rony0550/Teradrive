import { createClient, type User as SupabaseUser } from '@supabase/supabase-js';
import type { AppUser } from './types';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn(
    'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your .env file.'
  );
}

// The anon key is safe to expose in the browser; all access is enforced by RLS.
export const supabase = createClient(
  SUPABASE_URL || 'http://localhost:54321',
  SUPABASE_ANON_KEY || 'public-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);

export function toAppUser(user: SupabaseUser | null | undefined): AppUser | null {
  if (!user) return null;
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const email = user.email || '';
  return {
    uid: user.id,
    email,
    displayName: String(meta.displayName || meta.full_name || email.split('@')[0] || 'User'),
    photoURL: String(meta.avatar_url || ''),
    // Email verification gate is not enforced in this deployment.
    emailVerified: true,
  };
}

export async function getAuthToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  let session = data.session;

  if (!session) {
    throw new Error('Authentication required');
  }

  // Never hand a stale JWT to the API: refresh when it is missing/expired (or
  // about to expire) so the server-side token verification does not 401.
  if ((session.expires_at ?? 0) * 1000 <= Date.now() + 30_000) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    session = refreshed.session ?? session;
  }

  const token = session.access_token;
  if (!token) {
    throw new Error('Authentication required');
  }
  return token;
}
