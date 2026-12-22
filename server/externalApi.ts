import crypto from 'crypto';

export type ApiKeyScope = 'upload' | 'read' | 'delete';

export interface ApiKeyRecord {
  keyId: string;
  ownerId: string;
  ownerEmail: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: ApiKeyScope[];
  allowedOrigins: string[];
  isActive: boolean;
  requestCount: number;
  uploadBytes: number;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ApiKeyPublicSummary {
  keyId: string;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
  allowedOrigins: string[];
  isActive: boolean;
  requestCount: number;
  uploadBytes: number;
  createdAt: string;
  lastUsedAt: string | null;
}

export const FREE_STARTER_QUOTA_BYTES = 1 * 1024 * 1024 * 1024; // 1 GB

const VALID_SCOPES = new Set<ApiKeyScope>(['upload', 'read', 'delete']);

export function normalizeScopes(raw: unknown): ApiKeyScope[] {
  if (!Array.isArray(raw)) return ['upload', 'read'];
  const out: ApiKeyScope[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_SCOPES.has(item as ApiKeyScope)) {
      const s = item as ApiKeyScope;
      if (!out.includes(s)) out.push(s);
    }
  }
  return out.length > 0 ? out : ['upload', 'read'];
}

export function sanitizeAllowedOrigins(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\n,]+/)
      : [];
  const out: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (!out.includes(parsed.origin)) out.push(parsed.origin);
      if (out.length >= 10) break;
    } catch {
      /* ignore invalid origin */
    }
  }
  return out;
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf-8').digest('hex');
}

export function generateApiKeyPair(): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `td_live_${randomPart}`;
  const keyPrefix = `${rawKey.slice(0, 14)}...${rawKey.slice(-4)}`;
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function verifyApiKeyFromStore(
  rawKey: string,
  keysStore: Record<string, ApiKeyRecord>
): ApiKeyRecord | null {
  const trimmed = (rawKey || '').trim();
  if (!trimmed.startsWith('td_live_') || trimmed.length < 24 || trimmed.length > 160) {
    return null;
  }
  const candidateDigest = crypto.createHash('sha256').update(trimmed, 'utf-8').digest();
  let matched: ApiKeyRecord | null = null;

  for (const record of Object.values(keysStore)) {
    if (!record || typeof record.keyHash !== 'string' || record.keyHash.length !== 64) {
      continue;
    }
    try {
      const storedDigest = Buffer.from(record.keyHash, 'hex');
      if (
        storedDigest.length === candidateDigest.length &&
        crypto.timingSafeEqual(candidateDigest, storedDigest)
      ) {
        matched = record;
      }
    } catch {
      /* skip malformed hash */
    }
  }

  return matched;
}

export function toPublicApiKeySummary(record: ApiKeyRecord): ApiKeyPublicSummary {
  return {
    keyId: record.keyId,
    name: record.name,
    keyPrefix: record.keyPrefix,
    scopes: record.scopes,
    allowedOrigins: record.allowedOrigins,
    isActive: record.isActive,
    requestCount: record.requestCount,
    uploadBytes: record.uploadBytes,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
  };
}

export function createSimpleRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return function checkLimit(identifier: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    const cur = buckets.get(identifier);
    if (!cur || cur.resetAt <= now) {
      buckets.set(identifier, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (cur.count >= maxRequests) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((cur.resetAt - now) / 1000)),
      };
    }
    cur.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}
