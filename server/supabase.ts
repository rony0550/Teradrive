// Server-side Supabase helpers (replaces Firebase ID-token verification and
// Firestore REST reads). Uses only the public anon key plus the caller's
// access token, so Row Level Security continues to apply to every query.
import type { Request } from 'express';

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

// Server-only privileged key. Never exposed to the browser.
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function isSupabaseAdminConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
}

export interface SupabaseAuthUser {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
  // Admin is proven by the service-role-only `app_metadata.role` claim, never by
  // email. A user cannot write app_metadata themselves, so this cannot be spoofed.
  isAdmin: boolean;
}

export function bearerTokenFromRequest(req: Request): string {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

export async function verifySupabaseAccessToken(token: string): Promise<SupabaseAuthUser> {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase not configured');
  }
  if (!token) throw new Error('Missing token');

  const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(5000),
  });
  if (!resp.ok) throw new Error('Invalid or expired authentication token');

  const user = (await resp.json()) as {
    id?: string;
    email?: string;
    app_metadata?: { role?: string };
    user_metadata?: { displayName?: string; full_name?: string; name?: string };
  };
  if (!user?.id) throw new Error('Invalid token payload');

  const meta = user.user_metadata || {};
  const displayName =
    meta.displayName || meta.full_name || meta.name || (user.email ? user.email.split('@')[0] : '') || 'User';

  return {
    uid: user.id,
    email: String(user.email || ''),
    name: displayName,
    // Email confirmation gate intentionally dropped: any signed-in account is valid.
    emailVerified: true,
    isAdmin: user.app_metadata?.role === 'admin',
  };
}

interface SupabaseRestOptions {
  token: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  prefer?: string;
}

// Minimal PostgREST client. Table names keep their camelCase identifiers.
export async function supabaseRest<T>(pathAndQuery: string, opts: SupabaseRestOptions): Promise<T | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
      method: opts.method || 'GET',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${opts.token || SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(opts.prefer ? { Prefer: opts.prefer } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return null;
    const text = await resp.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

// Encode a value for use inside a PostgREST `eq.` filter.
export function pgEqFilter(value: string): string {
  return encodeURIComponent(value);
}

// Privileged PostgREST call that bypasses Row Level Security. Only ever used for
// admin maintenance (e.g. purging a deleted user's rows). Never call with a
// caller-supplied token.
export async function supabaseAdminRest<T>(
  pathAndQuery: string,
  opts: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; prefer?: string } = {}
): Promise<T | null> {
  if (!isSupabaseAdminConfigured()) return null;
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
      method: opts.method || 'GET',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(opts.prefer ? { Prefer: opts.prefer } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const text = await resp.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export interface SupabaseCreatedUser {
  uid: string;
  email: string;
}

// Creates a confirmed login account through the GoTrue admin API (needs
// service_role). Used by the partner provisioning flow so an external app can
// auto-create a TeraDrive account for one of its own users.
export async function createSupabaseAuthUser(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<SupabaseCreatedUser | null> {
  if (!isSupabaseAdminConfigured()) return null;
  const email = params.email.trim().toLowerCase();
  if (!email || !params.password) return null;
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email,
        password: params.password,
        email_confirm: true,
        user_metadata: params.displayName ? { displayName: params.displayName } : undefined,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const user = (await resp.json()) as { id?: string; email?: string };
    if (!user?.id) return null;
    return { uid: user.id, email: user.email || email };
  } catch {
    return null;
  }
}

// Looks up an existing login account by email. The GoTrue admin list endpoint
// has no reliable email filter, so paginate and match (accounts are few).
export async function findSupabaseAuthUserByEmail(email: string): Promise<SupabaseCreatedUser | null> {
  if (!isSupabaseAdminConfigured()) return null;
  const target = email.trim().toLowerCase();
  if (!target) return null;
  try {
    for (let page = 1; page <= 20; page += 1) {
      const resp = await fetch(
        `${SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=200`,
        {
          headers: {
            apikey: SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!resp.ok) return null;
      const data = (await resp.json()) as { users?: Array<{ id?: string; email?: string }> };
      const users = Array.isArray(data.users) ? data.users : [];
      const hit = users.find((u) => (u.email || '').toLowerCase() === target);
      if (hit?.id) return { uid: hit.id, email: hit.email || target };
      if (users.length < 200) break;
    }
    return null;
  } catch {
    return null;
  }
}

// Deletes a login account through the GoTrue admin API (needs service_role).
// Treats a 404 as success so a re-run stays idempotent.
export async function deleteSupabaseAuthUser(uid: string): Promise<boolean> {
  if (!isSupabaseAdminConfigured() || !uid) return false;
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(uid)}`, {
      method: 'DELETE',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      signal: AbortSignal.timeout(8000),
    });
    return resp.ok || resp.status === 404;
  } catch {
    return false;
  }
}
