import 'dotenv/config';
import crypto from 'crypto';
import dns from 'dns/promises';
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import * as archiverPkg from 'archiver';
import multer from 'multer';
import {
  copyR2Object,
  deleteR2Object,
  getActiveStorageBackend,
  getR2BlobKey,
  getR2ObjectStream,
  getR2PresignedPutUrl,
  getR2Status,
  getR2SystemKey,
  getR2VersionKey,
  headR2Object,
  isR2Enabled,
  isR2PresignedEnabled,
  putObjectFromBuffer,
  putObjectFromFile,
  readR2Json,
  readR2ObjectHead,
  safeUnlink,
  setR2OperationObserver,
  writeR2Json,
  type StorageBackend,
} from './server/storage.ts';
import {
  DEFAULT_SERVER_PLANS,
  FAILED_WEBHOOK_STATES,
  PAID_WEBHOOK_STATES,
  computeAuthoritativePlanOrder,
  computeSubscriptionExpiryIso,
  extractPayozaCheckoutResponse,
  formatInvoiceNumber,
  formatQuotaGbLabel,
  getDefaultPaymentSettings,
  getFreePlanQuotaBytes,
  isPayozaCheckoutConfigured,
  isSafeHttpUrl,
  normalizePayozaBaseUrl,
  parseMaxUploadBytes,
  sanitizeStoragePlans,
  verifyPayozaWebhookSignature,
  type PayozaOrderRecord,
  type PayozaStoredSettings,
  type StoragePlanSpec,
} from './server/payments.ts';
import {
  FREE_STARTER_QUOTA_BYTES,
  createSimpleRateLimiter,
  generateApiKeyPair,
  normalizeScopes,
  sanitizeAllowedOrigins,
  toPublicApiKeySummary,
  verifyApiKeyFromStore,
  type ApiKeyRecord,
  type ApiKeyScope,
} from './server/externalApi.ts';
import {
  UsageMonitoringEngine,
  type MonitoringPersistedState,
} from './server/monitoring.ts';
import { registerMonitoringRoutes } from './server/monitoringRoutes.ts';
import {
  bearerTokenFromRequest,
  createSupabaseAuthUser,
  deleteSupabaseAuthUser,
  findSupabaseAuthUserByEmail,
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
  pgEqFilter,
  supabaseAdminRest,
  supabaseRest,
  verifySupabaseAccessToken,
} from './server/supabase.ts';

interface ZipStreamInstance {
  on(event: string, listener: (...args: unknown[]) => void): this;
  pipe<T extends NodeJS.WritableStream>(destination: T): T;
  file(filePath: string, data: { name: string }): this;
  append(source: NodeJS.ReadableStream, data: { name: string }): this;
  finalize(): Promise<void>;
}

function createZipArchive(level = 5): ZipStreamInstance {
  const mod = archiverPkg as unknown as {
    ZipArchive?: new (opts: { zlib: { level: number } }) => ZipStreamInstance;
    default?: (format: 'zip', opts: { zlib: { level: number } }) => ZipStreamInstance;
  };
  if (typeof mod.ZipArchive === 'function') {
    return new mod.ZipArchive({ zlib: { level } });
  }
  if (typeof mod.default === 'function') {
    return mod.default('zip', { zlib: { level } });
  }
  throw new Error('ZipArchive constructor unavailable');
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const UPLOADS_DIR = path.resolve(__dirname, 'uploads');
const TEMP_DIR = path.resolve(UPLOADS_DIR, '_tmp');
const CHUNKS_DIR = path.resolve(UPLOADS_DIR, '_chunks');
const VERSIONS_DIR = path.resolve(UPLOADS_DIR, '_versions');
const META_PATH = path.resolve(UPLOADS_DIR, '_meta.json');
const SHARES_PATH = path.resolve(UPLOADS_DIR, '_shares.json');
const FOLDER_SHARES_PATH = path.resolve(UPLOADS_DIR, '_foldershares.json');
const VERSIONS_PATH = path.resolve(UPLOADS_DIR, '_versions.json');
const COLLABS_PATH = path.resolve(UPLOADS_DIR, '_collaborators.json');
const SETTINGS_PATH = path.resolve(UPLOADS_DIR, '_settings.json');
const PAYOZA_ORDERS_PATH = path.resolve(UPLOADS_DIR, '_payoza_orders.json');
const AUDIT_PATH = path.resolve(UPLOADS_DIR, '_audit.json');
const API_KEYS_PATH = path.resolve(UPLOADS_DIR, '_api_keys.json');
const USER_QUOTAS_PATH = path.resolve(UPLOADS_DIR, '_user_quotas.json');
const PLANS_PATH = path.resolve(UPLOADS_DIR, '_plans.json');
const SUPPORT_PATH = path.resolve(UPLOADS_DIR, '_support.json');
const MONITORING_PATH = path.resolve(UPLOADS_DIR, '_monitoring.json');
const PARTNER_ACCOUNTS_PATH = path.resolve(UPLOADS_DIR, '_partner_accounts.json');
const SAMPLES_DIR = path.resolve(__dirname, 'src', 'assets', 'images');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(TEMP_DIR, { recursive: true });
fs.mkdirSync(CHUNKS_DIR, { recursive: true });
fs.mkdirSync(VERSIONS_DIR, { recursive: true });

// Supabase backend (auth token verification + Postgres data access).
if (!isSupabaseConfigured()) {
  console.warn('Warning: Supabase is not configured (set SUPABASE_URL / SUPABASE_ANON_KEY).');
}

// HMAC signing secret for short-lived stream/download tokens
const STREAM_SECRET: Buffer = process.env.STREAM_TOKEN_SECRET
  ? Buffer.from(process.env.STREAM_TOKEN_SECRET, 'utf-8')
  : crypto.randomBytes(32);

const SAFE_KEY_RE = /^[a-zA-Z0-9_\-]{6,128}$/;
const SAFE_SHARE_CODE_RE = /^[a-zA-Z0-9_\-]{4,64}$/;
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB single upload ceiling (plan limit enforced per-user)
const MAX_CHUNKED_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB max plan chunked/presigned ceiling
const MAX_REMOTE_BYTES = 50 * 1024 * 1024; // 50 MB remote fetch cap

// Shared secret that lets a trusted external app (e.g. Build Studio) provision
// TeraDrive accounts + API keys for its own users. Fail-closed when unset.
const PARTNER_API_SECRET = (process.env.PARTNER_API_SECRET || '').trim();

interface ServerFileMeta {
  storageKey: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  storageBackend?: StorageBackend;
  source?: 'drive' | 'api';
  apiKeyId?: string;
  folderTag?: string;
  publicAccess?: boolean;
  createdAt: string;
}

interface ServerShareMeta {
  shareCode: string;
  storageKey: string;
  fileId: string;
  ownerId: string;
  ownerName: string;
  fileName: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  allowDownload: boolean;
  hasPassword: boolean;
  passwordHash: string | null; // scrypt "salt:hash"
  expiresAt: string | null; // ISO string or null
  isActive: boolean;
  viewCount: number;
  downloadCount: number;
  createdAt: string;
}

interface ServerFolderShareFile {
  storageKey: string;
  name: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
}

interface ServerFolderShareMeta {
  shareCode: string;
  folderId: string;
  ownerId: string;
  ownerName: string;
  folderName: string;
  files: ServerFolderShareFile[];
  totalBytes: number;
  allowDownload: boolean;
  hasPassword: boolean;
  passwordHash: string | null;
  expiresAt: string | null;
  isActive: boolean;
  viewCount: number;
  downloadCount: number;
  createdAt: string;
}

interface ServerFileVersion {
  versionId: string;
  versionNumber: number;
  sizeBytes: number;
  mimeType: string;
  storageBackend?: StorageBackend;
  createdAt: string;
  note: string;
}

interface ServerCollaborator {
  collabId: string;
  storageKey: string;
  fileId: string;
  ownerId: string;
  targetEmail: string;
  role: 'viewer' | 'editor';
  createdAt: string;
}

interface ChunkSession {
  uploadId: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  totalSize: number;
  totalChunks: number;
  createdAt: number;
}

type FileCategory = 'image' | 'video' | 'audio' | 'document' | 'archive' | 'code' | 'other';

function readJsonStore<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStore<T>(filePath: string, data: T): void {
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

interface AdminAuditEntry {
  id: string;
  adminEmail: string;
  action: string;
  target: string;
  details: string;
  createdAt: string;
}

interface SupportTicketRecord {
  id: string;
  name: string;
  email: string;
  uid?: string;
  category: 'general' | 'billing' | 'api' | 'abuse' | 'bug';
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  adminNote?: string;
  createdAt: string;
  updatedAt: string;
}

interface PresignedUploadSession {
  storageKey: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  expectedSize: number;
  createdAt: number;
}

// A TeraDrive account auto-created for a user of an external partner app.
interface PartnerAccountRecord {
  email: string; // lowercased
  uid: string; // TeraDrive (Supabase) user id
  name: string;
  partner: string; // partner tag, e.g. "build-studio"
  keyId: string | null; // current active API key id for this partner
  createdAt: string;
  updatedAt: string;
}

let fileMetaStore: Record<string, ServerFileMeta> = readJsonStore(META_PATH, {});
let shareMetaStore: Record<string, ServerShareMeta> = readJsonStore(SHARES_PATH, {});
let folderShareStore: Record<string, ServerFolderShareMeta> = readJsonStore(FOLDER_SHARES_PATH, {});
let versionStore: Record<string, ServerFileVersion[]> = readJsonStore(VERSIONS_PATH, {});
let collabStore: Record<string, ServerCollaborator> = readJsonStore(COLLABS_PATH, {});
const storedSettingsRaw = readJsonStore<Partial<PayozaStoredSettings>>(SETTINGS_PATH, {});
const defaultPaySettings = getDefaultPaymentSettings();
let paymentSettingsStore: PayozaStoredSettings = {
  payozaWebhookSecret:
    typeof storedSettingsRaw.payozaWebhookSecret === 'string' && storedSettingsRaw.payozaWebhookSecret.trim()
      ? storedSettingsRaw.payozaWebhookSecret.trim()
      : defaultPaySettings.payozaWebhookSecret,
  payozaApiKey:
    typeof storedSettingsRaw.payozaApiKey === 'string' && storedSettingsRaw.payozaApiKey.trim()
      ? storedSettingsRaw.payozaApiKey.trim()
      : defaultPaySettings.payozaApiKey,
  payozaWebsiteId:
    typeof storedSettingsRaw.payozaWebsiteId === 'string'
      ? storedSettingsRaw.payozaWebsiteId.trim()
      : defaultPaySettings.payozaWebsiteId,
  payozaBaseUrl:
    typeof storedSettingsRaw.payozaBaseUrl === 'string' && storedSettingsRaw.payozaBaseUrl.trim()
      ? normalizePayozaBaseUrl(storedSettingsRaw.payozaBaseUrl)
      : defaultPaySettings.payozaBaseUrl,
  instructionsBn:
    typeof storedSettingsRaw.instructionsBn === 'string'
      ? storedSettingsRaw.instructionsBn
      : defaultPaySettings.instructionsBn,
  instructionsEn:
    typeof storedSettingsRaw.instructionsEn === 'string'
      ? storedSettingsRaw.instructionsEn
      : defaultPaySettings.instructionsEn,
};
let payozaOrdersStore: Record<string, PayozaOrderRecord> = readJsonStore(PAYOZA_ORDERS_PATH, {});
let auditLogStore: AdminAuditEntry[] = readJsonStore(AUDIT_PATH, []);
let apiKeysStore: Record<string, ApiKeyRecord> = readJsonStore(API_KEYS_PATH, {});
let userQuotasStore: Record<string, number> = readJsonStore(USER_QUOTAS_PATH, {});
// Partner-provisioned accounts: maps lowercased email -> TeraDrive account link.
let partnerAccountsStore: Record<string, PartnerAccountRecord> = readJsonStore(PARTNER_ACCOUNTS_PATH, {});
const storedPlansRaw = readJsonStore<unknown>(PLANS_PATH, null);
const initialPlansCheck = sanitizeStoragePlans(storedPlansRaw);
let plansStore: StoragePlanSpec[] = initialPlansCheck.ok
  ? initialPlansCheck.plans
  : [...DEFAULT_SERVER_PLANS];
let supportTicketsStore: SupportTicketRecord[] = readJsonStore(SUPPORT_PATH, []);
const chunkSessions: Map<string, ChunkSession> = new Map();
const presignedSessions: Map<string, PresignedUploadSession> = new Map();

let monitoringPersistTimer: ReturnType<typeof setTimeout> | null = null;
const initialMonitoring = readJsonStore<Partial<MonitoringPersistedState> | null>(MONITORING_PATH, null);

function persistMonitoringNow(): void {
  if (monitoringPersistTimer) {
    clearTimeout(monitoringPersistTimer);
    monitoringPersistTimer = null;
  }
  const state = monitoringEngine.toPersistedState();
  writeJsonStore(MONITORING_PATH, state);
  scheduleR2SystemSync('_monitoring.json', state);
}

function scheduleMonitoringPersist(): void {
  if (monitoringPersistTimer) return;
  monitoringPersistTimer = setTimeout(() => {
    monitoringPersistTimer = null;
    persistMonitoringNow();
  }, 1500);
}

const monitoringEngine = new UsageMonitoringEngine(initialMonitoring, scheduleMonitoringPersist);

// Real AWS SDK S3 observer for Cloudflare R2 billable operation tracking
setR2OperationObserver((op) => {
  // Never observe writes/reads of the monitoring store itself, or it creates a self-feeding R2 PutObject loop!
  if (op.objectKey === '_system/_monitoring.json') return;
  const blobMatch = op.objectKey.match(/^blobs\/([a-zA-Z0-9_\-]+)\.bin$/);
  const storageKey = blobMatch ? blobMatch[1] : undefined;
  const ownerId = storageKey ? fileMetaStore[storageKey]?.ownerId || null : null;
  const isSystemKey = op.objectKey.startsWith('_system/');
  const opMap: Record<typeof op.action, 'r2_put' | 'r2_copy' | 'r2_delete' | 'r2_head' | 'r2_get'> = {
    PutObject: 'r2_put',
    CopyObject: 'r2_copy',
    DeleteObject: 'r2_delete',
    HeadObject: 'r2_head',
    GetObject: 'r2_get',
    PresignPut: 'r2_put',
  };
  monitoringEngine.recordEvent({
    ownerId,
    source: isSystemKey ? 'system' : 'r2_sdk',
    operationType: opMap[op.action],
    dataSource: 'app_tracked_r2_sdk',
    isBillableR2Op: true,
    r2OpClass: op.opClass,
    bytes: op.bytes || 0,
    success: op.success,
    statusCode: op.success ? 200 : 500,
    storageKey,
    errorCode: op.errorCode,
  });
});

const r2SyncTimers = new Map<string, ReturnType<typeof setTimeout>>();
const r2PendingPayloads = new Map<string, unknown>();

function scheduleR2SystemSync(fileName: string, data: unknown): void {
  if (!isR2Enabled()) return;
  r2PendingPayloads.set(fileName, data);
  const prev = r2SyncTimers.get(fileName);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    r2SyncTimers.delete(fileName);
    const payload = r2PendingPayloads.get(fileName);
    r2PendingPayloads.delete(fileName);
    if (payload === undefined) return;
    writeR2Json(getR2SystemKey(fileName), payload).catch((err) => {
      console.warn(`R2 system sync warning (${fileName}):`, err);
    });
  }, 600);
  r2SyncTimers.set(fileName, timer);
}

async function flushPendingR2SystemSyncs(): Promise<void> {
  if (!isR2Enabled()) return;
  for (const timer of r2SyncTimers.values()) {
    clearTimeout(timer);
  }
  r2SyncTimers.clear();
  const entries = Array.from(r2PendingPayloads.entries());
  r2PendingPayloads.clear();
  if (entries.length === 0) return;
  await Promise.allSettled(
    entries.map(([fileName, payload]) =>
      writeR2Json(getR2SystemKey(fileName), payload).catch((err) => {
        console.warn(`R2 shutdown flush warning (${fileName}):`, err);
      })
    )
  );
}

function cleanupStaleTempArtifacts(maxAgeMs = 6 * 60 * 60 * 1000): void {
  const cutoff = Date.now() - maxAgeMs;
  for (const dir of [TEMP_DIR, CHUNKS_DIR]) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        try {
          const st = fs.statSync(fullPath);
          if (st.mtimeMs < cutoff) {
            fs.rmSync(fullPath, { recursive: true, force: true });
          }
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }
}

async function hydrateStoresFromR2IfMissing(): Promise<void> {
  if (!isR2Enabled()) return;
  const hydrateObject = async <T extends Record<string, unknown>>(
    filePath: string,
    fileName: string,
    current: T
  ): Promise<T> => {
    if (Object.keys(current).length > 0) return current;
    const remote = await readR2Json<T>(getR2SystemKey(fileName));
    if (remote && typeof remote === 'object' && !Array.isArray(remote) && Object.keys(remote).length > 0) {
      writeJsonStore(filePath, remote);
      return remote;
    }
    return current;
  };

  fileMetaStore = await hydrateObject(META_PATH, '_meta.json', fileMetaStore);
  shareMetaStore = await hydrateObject(SHARES_PATH, '_shares.json', shareMetaStore);
  folderShareStore = await hydrateObject(FOLDER_SHARES_PATH, '_foldershares.json', folderShareStore);
  versionStore = await hydrateObject(VERSIONS_PATH, '_versions.json', versionStore);
  collabStore = await hydrateObject(COLLABS_PATH, '_collaborators.json', collabStore);
  payozaOrdersStore = await hydrateObject(PAYOZA_ORDERS_PATH, '_payoza_orders.json', payozaOrdersStore);
  apiKeysStore = await hydrateObject(API_KEYS_PATH, '_api_keys.json', apiKeysStore);
  userQuotasStore = await hydrateObject(USER_QUOTAS_PATH, '_user_quotas.json', userQuotasStore);
  partnerAccountsStore = await hydrateObject(
    PARTNER_ACCOUNTS_PATH,
    '_partner_accounts.json',
    partnerAccountsStore
  );

  if (!fs.existsSync(SETTINGS_PATH)) {
    const remoteSettings = await readR2Json<Partial<PayozaStoredSettings>>(getR2SystemKey('_settings.json'));
    if (remoteSettings && typeof remoteSettings === 'object') {
      paymentSettingsStore = {
        ...paymentSettingsStore,
        payozaWebhookSecret: remoteSettings.payozaWebhookSecret || paymentSettingsStore.payozaWebhookSecret,
        payozaApiKey: remoteSettings.payozaApiKey || paymentSettingsStore.payozaApiKey,
        payozaWebsiteId: remoteSettings.payozaWebsiteId || paymentSettingsStore.payozaWebsiteId,
        payozaBaseUrl: remoteSettings.payozaBaseUrl
          ? normalizePayozaBaseUrl(remoteSettings.payozaBaseUrl)
          : paymentSettingsStore.payozaBaseUrl,
        instructionsEn: remoteSettings.instructionsEn || paymentSettingsStore.instructionsEn,
      };
      writeJsonStore(SETTINGS_PATH, paymentSettingsStore);
    }
  }

  if (!fs.existsSync(PLANS_PATH)) {
    const remotePlans = await readR2Json<unknown>(getR2SystemKey('_plans.json'));
    const checked = sanitizeStoragePlans(remotePlans);
    if (checked.ok) {
      plansStore = checked.plans;
      writeJsonStore(PLANS_PATH, plansStore);
    }
  }

  if (auditLogStore.length === 0) {
    const remoteAudit = await readR2Json<AdminAuditEntry[]>(getR2SystemKey('_audit.json'));
    if (Array.isArray(remoteAudit) && remoteAudit.length > 0) {
      auditLogStore = remoteAudit;
      writeJsonStore(AUDIT_PATH, auditLogStore);
    }
  }

  if (supportTicketsStore.length === 0) {
    const remoteSupport = await readR2Json<SupportTicketRecord[]>(getR2SystemKey('_support.json'));
    if (Array.isArray(remoteSupport) && remoteSupport.length > 0) {
      supportTicketsStore = remoteSupport;
      writeJsonStore(SUPPORT_PATH, supportTicketsStore);
    }
  }

  const remoteMonitoring = await readR2Json<Partial<MonitoringPersistedState>>(getR2SystemKey('_monitoring.json'));
  if (remoteMonitoring && monitoringEngine.hydrateIfEmpty(remoteMonitoring)) {
    writeJsonStore(MONITORING_PATH, monitoringEngine.toPersistedState());
  }
}

function persistFileMeta(): void {
  writeJsonStore(META_PATH, fileMetaStore);
  scheduleR2SystemSync('_meta.json', fileMetaStore);
}

function persistShareMeta(): void {
  writeJsonStore(SHARES_PATH, shareMetaStore);
  scheduleR2SystemSync('_shares.json', shareMetaStore);
}

function persistFolderShareMeta(): void {
  writeJsonStore(FOLDER_SHARES_PATH, folderShareStore);
  scheduleR2SystemSync('_foldershares.json', folderShareStore);
}

function persistVersions(): void {
  writeJsonStore(VERSIONS_PATH, versionStore);
  scheduleR2SystemSync('_versions.json', versionStore);
}

function persistCollabs(): void {
  writeJsonStore(COLLABS_PATH, collabStore);
  scheduleR2SystemSync('_collaborators.json', collabStore);
}

function persistSettings(): void {
  writeJsonStore(SETTINGS_PATH, paymentSettingsStore);
  scheduleR2SystemSync('_settings.json', paymentSettingsStore);
}

let remoteSettingsHydrated = false;
async function hydratePayozaSettingsIfNeeded(req: Request): Promise<void> {
  if (paymentSettingsStore.payozaWebsiteId.trim() || remoteSettingsHydrated) return;
  if (!isSupabaseConfigured()) return;
  const idToken = bearerTokenFromRequest(req);
  if (!idToken) return;
  const rows = await supabaseRest<Array<Record<string, unknown>>>('appSettings?id=eq.payment&select=*', {
    token: idToken,
  });
  if (!rows || rows.length === 0) return;
  const row = rows[0] || {};
  const fsWebsiteId = String(row.payozaWebsiteId || '').trim().slice(0, 128);
  const fsBaseUrl = normalizePayozaBaseUrl(String(row.payozaBaseUrl || '')).slice(0, 500);
  const fsInstrEn = String(row.instructionsEn || '').trim().slice(0, 600);
  if (fsWebsiteId) {
    paymentSettingsStore = {
      ...paymentSettingsStore,
      payozaWebsiteId: fsWebsiteId,
      payozaBaseUrl: fsBaseUrl || paymentSettingsStore.payozaBaseUrl,
      instructionsEn: fsInstrEn || paymentSettingsStore.instructionsEn,
    };
    persistSettings();
    remoteSettingsHydrated = true;
  }
}

function persistPayozaOrders(): void {
  writeJsonStore(PAYOZA_ORDERS_PATH, payozaOrdersStore);
  scheduleR2SystemSync('_payoza_orders.json', payozaOrdersStore);
}

function persistApiKeys(): void {
  writeJsonStore(API_KEYS_PATH, apiKeysStore);
  scheduleR2SystemSync('_api_keys.json', apiKeysStore);
}

function persistUserQuotas(): void {
  writeJsonStore(USER_QUOTAS_PATH, userQuotasStore);
  scheduleR2SystemSync('_user_quotas.json', userQuotasStore);
}

function persistPartnerAccounts(): void {
  writeJsonStore(PARTNER_ACCOUNTS_PATH, partnerAccountsStore);
  scheduleR2SystemSync('_partner_accounts.json', partnerAccountsStore);
}

function persistPlans(): void {
  writeJsonStore(PLANS_PATH, plansStore);
  scheduleR2SystemSync('_plans.json', plansStore);
}

function persistSupportTickets(): void {
  writeJsonStore(SUPPORT_PATH, supportTicketsStore);
  scheduleR2SystemSync('_support.json', supportTicketsStore);
}

function getFreeStarterQuotaBytes(): number {
  return getFreePlanQuotaBytes(plansStore);
}

function getOrderEffectiveExpiryIso(order: PayozaOrderRecord): string {
  if (order.subscriptionExpiresAt) return order.subscriptionExpiresAt;
  return computeSubscriptionExpiryIso(order.paidAt || order.createdAt, order.billingCycle);
}

function isOrderSubscriptionActive(order: PayozaOrderRecord): boolean {
  if (order.status !== 'paid') return false;
  const expMs = new Date(getOrderEffectiveExpiryIso(order)).getTime();
  return Number.isFinite(expMs) && expMs > Date.now();
}

function getServerVerifiedQuotaBytes(uid: string): number {
  let maxQuota = 0;
  for (const order of Object.values(payozaOrdersStore)) {
    if (order.uid === uid && isOrderSubscriptionActive(order) && order.quotaBytes > maxQuota) {
      maxQuota = order.quotaBytes;
    }
  }
  return maxQuota;
}

function getSubscriptionSummary(uid: string) {
  const paidOrders = Object.values(payozaOrdersStore)
    .filter((o) => o.uid === uid && o.status === 'paid')
    .sort((a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime());

  const activeOrders = paidOrders.filter(isOrderSubscriptionActive);
  let bestActive: PayozaOrderRecord | null = null;
  for (const o of activeOrders) {
    if (!bestActive || o.quotaBytes > bestActive.quotaBytes) {
      bestActive = o;
    }
  }

  const formatSub = (o: PayozaOrderRecord) => {
    const expiresAt = getOrderEffectiveExpiryIso(o);
    const msLeft = Math.max(0, new Date(expiresAt).getTime() - Date.now());
    const daysRemaining = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    const plan = plansStore.find((p) => p.id === o.planId);
    return {
      orderId: o.orderId,
      planId: o.planId,
      planName: plan?.nameEn || o.planId.toUpperCase(),
      billingCycle: o.billingCycle,
      quotaBytes: o.quotaBytes,
      paidAt: o.paidAt || o.createdAt,
      expiresAt,
      daysRemaining,
      invoiceNumber: o.invoiceNumber || formatInvoiceNumber(o.orderId, o.paidAt || o.createdAt),
    };
  };

  return {
    activeSubscription: bestActive ? formatSub(bestActive) : null,
    expiredSubscription: !bestActive && paidOrders.length > 0 ? formatSub(paidOrders[0]) : null,
  };
}

function getEffectiveOwnerQuotaBytes(uid: string): number {
  const paid = getServerVerifiedQuotaBytes(uid);
  const override = Number(userQuotasStore[uid] || 0);
  if (Number.isFinite(override) && override > 0) {
    return Math.max(paid, override);
  }
  return Math.max(getFreeStarterQuotaBytes(), paid);
}

function getEffectiveMaxUploadBytes(uid: string): number {
  const { activeSubscription } = getSubscriptionSummary(uid);
  if (activeSubscription) {
    const spec = plansStore.find((p) => p.id === activeSubscription.planId);
    if (spec) {
      return spec.maxUploadBytes || parseMaxUploadBytes(spec.maxUploadLabelEn, 500 * 1024 * 1024);
    }
  }
  const quotaBytes = getEffectiveOwnerQuotaBytes(uid);
  const matching = [...plansStore]
    .sort((a, b) => b.quotaBytes - a.quotaBytes)
    .find((p) => p.quotaBytes <= quotaBytes);
  if (matching) {
    return matching.maxUploadBytes || parseMaxUploadBytes(matching.maxUploadLabelEn, 500 * 1024 * 1024);
  }
  const freePlan = plansStore.find((p) => p.id === 'free');
  return freePlan?.maxUploadBytes || parseMaxUploadBytes(freePlan?.maxUploadLabelEn || '', 500 * 1024 * 1024);
}

function getOwnerUsageStats(uid: string): {
  usedBytes: number;
  apiUsedBytes: number;
  fileCount: number;
  apiFileCount: number;
  quotaBytes: number;
  remainingBytes: number;
  maxUploadBytes: number;
} {
  let usedBytes = 0;
  let apiUsedBytes = 0;
  let fileCount = 0;
  let apiFileCount = 0;
  for (const m of Object.values(fileMetaStore)) {
    if (m.ownerId === uid) {
      const sz = m.sizeBytes || 0;
      usedBytes += sz;
      fileCount += 1;
      if (m.source === 'api') {
        apiUsedBytes += sz;
        apiFileCount += 1;
      }
    }
  }
  const quotaBytes = getEffectiveOwnerQuotaBytes(uid);
  const remainingBytes = Math.max(0, quotaBytes - usedBytes);
  const maxUploadBytes = getEffectiveMaxUploadBytes(uid);
  return { usedBytes, apiUsedBytes, fileCount, apiFileCount, quotaBytes, remainingBytes, maxUploadBytes };
}

function formatByteLimit(bytes: number): string {
  const gb = 1024 * 1024 * 1024;
  const mb = 1024 * 1024;
  if (bytes >= gb) return `${Number((bytes / gb).toFixed(1))} GB`;
  return `${Math.max(1, Math.round(bytes / mb))} MB`;
}

function checkUserUploadCapacity(
  uid: string,
  incomingBytes: number
): { ok: true; usage: ReturnType<typeof getOwnerUsageStats> } | { ok: false; status: number; error: string } {
  const usage = getOwnerUsageStats(uid);
  if (incomingBytes > usage.maxUploadBytes) {
    return {
      ok: false,
      status: 413,
      error: `File exceeds your plan's ${formatByteLimit(usage.maxUploadBytes)} per-file upload limit. Upgrade your plan for larger files.`,
    };
  }
  if (usage.usedBytes + incomingBytes > usage.quotaBytes) {
    return {
      ok: false,
      status: 413,
      error: `Insufficient storage quota (${formatByteLimit(usage.remainingBytes)} remaining). Upgrade your plan or empty Recycle Bin.`,
    };
  }
  return { ok: true, usage };
}

function resolvePublicAppOrigin(req: Request): string {
  const configuredAppUrl = (process.env.APP_URL || '').trim();
  if (configuredAppUrl && configuredAppUrl !== 'MY_APP_URL' && isSafeHttpUrl(configuredAppUrl)) {
    return configuredAppUrl.replace(/\/+$/, '');
  }
  const renderExternalUrl = (process.env.RENDER_EXTERNAL_URL || '').trim();
  if (renderExternalUrl && isSafeHttpUrl(renderExternalUrl)) {
    return renderExternalUrl.replace(/\/+$/, '');
  }
  const forwardedProto = req.get('x-forwarded-proto');
  const proto = forwardedProto ? forwardedProto.split(',')[0].trim() : req.protocol;
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function resolvePayozaWebhookUrl(req: Request): string {
  return `${resolvePublicAppOrigin(req)}/api/payments/payoza/webhook`;
}

function recordAudit(adminEmail: string, action: string, target: string, details: string): AdminAuditEntry {
  const entry: AdminAuditEntry = {
    id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    adminEmail: adminEmail.slice(0, 120),
    action: action.slice(0, 80),
    target: target.slice(0, 160),
    details: details.slice(0, 400),
    createdAt: new Date().toISOString(),
  };
  auditLogStore.unshift(entry);
  if (auditLogStore.length > 250) auditLogStore = auditLogStore.slice(0, 250);
  writeJsonStore(AUDIT_PATH, auditLogStore);
  scheduleR2SystemSync('_audit.json', auditLogStore);
  return entry;
}

function getConfiguredAdminPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function safeCompareSecret(input: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(input, 'utf-8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf-8').digest();
  return crypto.timingSafeEqual(a, b);
}

interface AdminSessionPayload {
  scope: 'admin';
  uid: string;
  email: string;
  exp: number;
}

function signAdminSessionToken(user: AuthenticatedUser): string {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 2; // 2 hours
  const payload: AdminSessionPayload = { scope: 'admin', uid: user.uid, email: user.email, exp };
  const body = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', STREAM_SECRET).update(`admin:${body}`).digest('base64url');
  return `${body}.${sig}`;
}

function verifyAdminSessionToken(token: string | undefined, expectedUid: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', STREAM_SECRET).update(`admin:${body}`).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf-8');
  const expBuf = Buffer.from(expected, 'utf-8');
  if (sigBuf.length !== expBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as AdminSessionPayload;
    if (parsed.scope !== 'admin' || parsed.uid !== expectedUid) return false;
    return typeof parsed.exp === 'number' && parsed.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function getCollabRole(storageKey: string, email: string): 'viewer' | 'editor' | null {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized) return null;
  for (const c of Object.values(collabStore)) {
    if (c.storageKey === storageKey && c.targetEmail === normalized) {
      return c.role;
    }
  }
  return null;
}

function canAccessFile(storageKey: string, user: AuthenticatedUser): 'owner' | 'editor' | 'viewer' | null {
  const meta = fileMetaStore[storageKey];
  if (!meta) return null;
  if (meta.ownerId === user.uid) return 'owner';
  return getCollabRole(storageKey, user.email);
}

function resolveVersionPath(storageKey: string, versionId: string): string | null {
  if (!SAFE_KEY_RE.test(storageKey) || !SAFE_KEY_RE.test(versionId)) return null;
  const dir = path.resolve(VERSIONS_DIR, storageKey);
  if (!dir.startsWith(VERSIONS_DIR + path.sep)) return null;
  const target = path.resolve(dir, `${versionId}.bin`);
  if (!target.startsWith(dir + path.sep)) return null;
  return target;
}

function resolveChunkDir(uploadId: string): string | null {
  if (!SAFE_KEY_RE.test(uploadId)) return null;
  const dir = path.resolve(CHUNKS_DIR, uploadId);
  if (!dir.startsWith(CHUNKS_DIR + path.sep)) return null;
  return dir;
}

function deduplicateZipName(name: string, used: Set<string>): string {
  const safe = sanitizeFilename(name);
  if (!used.has(safe)) {
    used.add(safe);
    return safe;
  }
  const ext = path.extname(safe);
  const base = ext ? safe.slice(0, -ext.length) : safe;
  let counter = 2;
  while (counter < 1000) {
    const candidate = `${base} (${counter})${ext}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
    counter += 1;
  }
  return `${base}_${Date.now()}${ext}`;
}

function resolveBlobPath(storageKey: string): string | null {
  if (!SAFE_KEY_RE.test(storageKey)) return null;
  const target = path.resolve(UPLOADS_DIR, `${storageKey}.bin`);
  if (!target.startsWith(UPLOADS_DIR + path.sep)) return null;
  return target;
}

function detectCategory(mimeType: string, filename: string): FileCategory {
  const lowerMime = (mimeType || '').toLowerCase();
  const ext = path.extname(filename || '').toLowerCase();
  if (lowerMime.startsWith('image/')) return 'image';
  if (lowerMime.startsWith('video/')) return 'video';
  if (lowerMime.startsWith('audio/')) return 'audio';
  if (
    lowerMime.includes('zip') ||
    lowerMime.includes('tar') ||
    lowerMime.includes('gzip') ||
    lowerMime.includes('rar') ||
    lowerMime.includes('7z') ||
    ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2'].includes(ext)
  ) {
    return 'archive';
  }
  if (
    lowerMime.includes('json') ||
    lowerMime.includes('javascript') ||
    lowerMime.includes('typescript') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('csv') ||
    ['.js', '.ts', '.tsx', '.jsx', '.py', '.java', '.cpp', '.c', '.cs', '.go', '.rs', '.json', '.yaml', '.yml', '.css', '.html', '.sql', '.sh', '.md', '.csv'].includes(ext)
  ) {
    return 'code';
  }
  if (
    lowerMime.includes('pdf') ||
    lowerMime.includes('word') ||
    lowerMime.includes('officedocument') ||
    lowerMime.includes('excel') ||
    lowerMime.includes('powerpoint') ||
    lowerMime.startsWith('text/') ||
    ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.rtf'].includes(ext)
  ) {
    return 'document';
  }
  return 'other';
}

const INLINE_SAFE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/aac',
  'audio/flac',
  'application/pdf',
  'text/plain',
]);

function isInlineSafeMime(mimeType: string): boolean {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  return INLINE_SAFE_MIMES.has(base);
}

function sanitizeFilename(name: string): string {
  const cleaned = path.basename(name || 'download').replace(/[\r\n"]/g, '_').trim();
  return cleaned.slice(0, 200) || 'download';
}

function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(`${salt}:${derived.toString('hex')}`);
    });
  });
}

function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  if (!storedHash || !password) return Promise.resolve(false);
  const parts = storedHash.split(':');
  if (parts.length !== 2) return Promise.resolve(false);
  const [salt, keyHex] = parts;
  return new Promise((resolve) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) return resolve(false);
      try {
        const expected = Buffer.from(keyHex, 'hex');
        if (expected.length !== derived.length) return resolve(false);
        resolve(crypto.timingSafeEqual(expected, derived));
      } catch {
        resolve(false);
      }
    });
  });
}

// ---- HMAC Signed Stream/Share Tokens ----
interface StreamTokenPayload {
  scope: 'owner' | 'share' | 'api';
  storageKey: string;
  shareCode?: string;
  uid?: string;
  exp: number;
}

function signStreamToken(payload: StreamTokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', STREAM_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyStreamToken(token: string | undefined): StreamTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', STREAM_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf-8');
  const expBuf = Buffer.from(expected, 'utf-8');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as StreamTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// ---- Supabase Access Token Verification ----
interface AuthenticatedUser {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

interface AuthedRequest extends Request {
  user?: AuthenticatedUser;
}

async function verifyAccessToken(token: string): Promise<AuthenticatedUser> {
  const user = await verifySupabaseAccessToken(token);
  return {
    uid: user.uid,
    email: user.email,
    name: user.name,
    emailVerified: user.emailVerified,
    isAdmin: user.isAdmin,
  };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  try {
    const user = await verifyAccessToken(token);
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Verified email required' });
      return;
    }
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  await requireAuth(req, res, () => {
    const user = req.user;
    if (!user || !user.isAdmin) {
      res.status(403).json({ error: 'Admin access denied' });
      return;
    }
    const configuredPasscode = getConfiguredAdminPasscode();
    if (configuredPasscode) {
      const headerToken = typeof req.headers['x-admin-session'] === 'string'
        ? req.headers['x-admin-session'].trim()
        : '';
      if (!verifyAdminSessionToken(headerToken, user.uid)) {
        res.status(423).json({ error: 'Admin passcode verification required', passcodeRequired: true });
        return;
      }
    }
    next();
  });
}

// ---- SSRF Protection Helpers ----
function isPrivateIpAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('ff')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateIpAddress(lower.slice(7));
    }
    return false;
  }
  return true;
}

async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local')) {
    throw new Error('Blocked hostname');
  }
  if (net.isIP(hostname)) {
    if (isPrivateIpAddress(hostname)) throw new Error('Blocked private IP address');
    return parsed;
  }
  const lookups = await dns.lookup(hostname, { all: true });
  if (!lookups.length) throw new Error('Could not resolve hostname');
  for (const rec of lookups) {
    if (isPrivateIpAddress(rec.address)) {
      throw new Error('Resolved IP address is blocked');
    }
  }
  return parsed;
}

// ---- HTTP Range Streaming Helper ----
function resolveDownloadContentType(mimeType: string, filename: string, inlineOk: boolean): string {
  if (inlineOk) return mimeType;
  if (filename.toLowerCase().endsWith('.zip')) return 'application/zip';
  return 'application/octet-stream';
}

function streamFileWithRange(
  req: Request,
  res: Response,
  filePath: string,
  meta: { mimeType: string; filename: string },
  forceAttachment: boolean
): void {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'File blob not found on server' });
    return;
  }
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const safeName = sanitizeFilename(meta.filename);
  const inlineOk = !forceAttachment && isInlineSafeMime(meta.mimeType);
  const contentType = resolveDownloadContentType(meta.mimeType, safeName, inlineOk);
  const disposition = inlineOk ? 'inline' : 'attachment';

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${safeName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
  );
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', forceAttachment ? 'private, no-store, no-transform' : 'private, max-age=300, no-transform');

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
  if (rangeHeader && totalSize > 0) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkSize));
      const rs = fs.createReadStream(filePath, { start, end });
      rs.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      res.on('close', () => {
        if (!res.writableEnded) rs.destroy();
      });
      rs.pipe(res);
      return;
    }
  }

  res.setHeader('Content-Length', String(totalSize));
  const rs = fs.createReadStream(filePath);
  rs.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  res.on('close', () => {
    if (!res.writableEnded) rs.destroy();
  });
  rs.pipe(res);
}

async function streamStoredBlob(
  req: Request,
  res: Response,
  storageKey: string,
  meta: { mimeType: string; filename: string; storageBackend?: StorageBackend },
  forceAttachment: boolean
): Promise<void> {
  const backend = meta.storageBackend || 'local';
  if (backend === 'r2' && isR2Enabled()) {
    const safeName = sanitizeFilename(meta.filename);
    const inlineOk = !forceAttachment && isInlineSafeMime(meta.mimeType);
    const contentType = resolveDownloadContentType(meta.mimeType, safeName, inlineOk);
    const disposition = inlineOk ? 'inline' : 'attachment';
    const rangeHeader = typeof req.headers.range === 'string' && req.headers.range.trim()
      ? req.headers.range.trim()
      : undefined;
    try {
      const obj = await getR2ObjectStream(getR2BlobKey(storageKey), rangeHeader);
      res.status(obj.statusCode);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${safeName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
      );
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', forceAttachment ? 'private, no-store, no-transform' : 'private, max-age=300, no-transform');
      if (obj.contentRange) res.setHeader('Content-Range', obj.contentRange);
      if (obj.contentLength > 0) res.setHeader('Content-Length', String(obj.contentLength));
      obj.stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      res.on('close', () => {
        if (!res.writableEnded) obj.stream.destroy();
      });
      obj.stream.pipe(res);
      return;
    } catch {
      if (!res.headersSent) res.status(404).json({ error: 'File blob not found in TeraDrive Object Storage' });
      return;
    }
  }
  const blobPath = resolveBlobPath(storageKey);
  if (!blobPath) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  streamFileWithRange(req, res, blobPath, { mimeType: meta.mimeType, filename: meta.filename }, forceAttachment);
}

async function appendStoredBlobToArchive(
  archive: ZipStreamInstance,
  storageKey: string,
  entryName: string
): Promise<boolean> {
  const meta = fileMetaStore[storageKey];
  if (!meta) return false;
  if ((meta.storageBackend || 'local') === 'r2' && isR2Enabled()) {
    try {
      const obj = await getR2ObjectStream(getR2BlobKey(storageKey));
      obj.stream.on('error', () => {
        obj.stream.destroy();
      });
      archive.append(obj.stream, { name: entryName });
      return true;
    } catch {
      return false;
    }
  }
  const blobPath = resolveBlobPath(storageKey);
  if (!blobPath || !fs.existsSync(blobPath)) return false;
  archive.file(blobPath, { name: entryName });
  return true;
}

async function storedBlobExists(storageKey: string): Promise<boolean> {
  const meta = fileMetaStore[storageKey];
  if (meta && (meta.storageBackend || 'local') === 'r2' && isR2Enabled()) {
    return Boolean(await headR2Object(getR2BlobKey(storageKey)));
  }
  const bp = resolveBlobPath(storageKey);
  return Boolean(bp && fs.existsSync(bp));
}

async function deleteStoredBlob(storageKey: string, meta?: ServerFileMeta): Promise<void> {
  if (meta?.storageBackend === 'r2' && isR2Enabled()) {
    await deleteR2Object(getR2BlobKey(storageKey));
  }
  const bp = resolveBlobPath(storageKey);
  if (bp && fs.existsSync(bp)) safeUnlink(bp);
}

// ---- Express App Setup ----
interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

const app = express();
app.set('trust proxy', 1);
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as RawBodyRequest).rawBody = Buffer.from(buf);
    },
  })
);

// Never advertise the framework (removes an easy fingerprinting signal).
app.disable('x-powered-by');

// ---- Security headers -------------------------------------------------------
// Origin of the configured Supabase project, so a self-hosted / custom Supabase
// domain keeps working under the Content-Security-Policy as well.
const SUPABASE_CSP_ORIGIN = (() => {
  const raw = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return '';
  }
})();

// Payoza (payment gateway) origin for the CSP. Derived from PAYOZA_BASE_URL so a
// custom/self-hosted gateway keeps working after a domain change; falls back to
// the public default. Without this, changing PAYOZA_BASE_URL would make the CSP
// block checkout/webhook calls.
const PAYOZA_CSP_ORIGIN = (() => {
  const raw = normalizePayozaBaseUrl(process.env.PAYOZA_BASE_URL || '');
  if (!raw) return 'https://payoza.onrender.com';
  try {
    return new URL(raw).origin;
  } catch {
    return 'https://payoza.onrender.com';
  }
})();

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Block clickjacking / framing of the app and the admin console.
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Permissions-Policy',
    'geolocation=(), microphone=(), camera=(), payment=(), usb=(), magnetometer=(), gyroscope=()'
  );
  if (process.env.NODE_ENV === 'production') {
    // Force HTTPS for one year (only meaningful over TLS; ignored on plain HTTP).
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const connectSrc = [
      "'self'",
      'https://*.supabase.co',
      'wss://*.supabase.co',
      'https://*.r2.cloudflarestorage.com',
      PAYOZA_CSP_ORIGIN,
      ...(SUPABASE_CSP_ORIGIN
        ? [SUPABASE_CSP_ORIGIN, SUPABASE_CSP_ORIGIN.replace(/^https/, 'wss')]
        : []),
    ];
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
        // Production build emits only external module scripts (no inline JS).
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https:",
        "media-src 'self' data: blob: https:",
        "worker-src 'self' blob:",
        `connect-src ${connectSrc.join(' ')}`,
      ].join('; ')
    );
  }
  next();
});

// ---- Abuse & brute-force protection -----------------------------------------
// Broad per-IP throttle for the whole API surface (generous, keeps normal use).
const globalApiRateLimiter = createSimpleRateLimiter(1200, 60_000);
app.use('/api', (req, res, next) => {
  if (req.path === '/health') {
    next();
    return;
  }
  const limit = globalApiRateLimiter(req.ip || 'unknown');
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
    return;
  }
  next();
});

// Strict throttle on the admin passcode endpoint to defeat brute-forcing.
// The route also requires a valid admin session token, so this is defense-in-depth.
const adminUnlockRateLimiter = createSimpleRateLimiter(5, 15 * 60_000);
app.use('/api/admin/unlock', (req, res, next) => {
  const limit = adminUnlockRateLimiter(req.ip || 'unknown');
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({ error: 'Too many unlock attempts. Please try again later.' });
    return;
  }
  next();
});

const upload = multer({
  dest: TEMP_DIR,
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

function toPublicStorageBackend(backend: StorageBackend = getActiveStorageBackend()): 'teradrive' | 'local' {
  return backend === 'r2' ? 'teradrive' : 'local';
}

// 1. Health Check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    projectId: isSupabaseConfigured() ? 'supabase' : null,
    storageBackend: toPublicStorageBackend(),
    presignedUploads: isR2PresignedEnabled(),
  });
});

// 2. Upload File (multipart/form-data -> TeraDrive Object Storage when configured, local fallback otherwise)
app.post('/api/files/upload', requireAuth, (req: AuthedRequest, res: Response) => {
  upload.single('file')(req, res, async (err: unknown) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Single upload exceeds 250 MB; larger files automatically use chunked or direct cloud upload.' });
        return;
      }
      res.status(400).json({ error: 'File upload failed' });
      return;
    }
    const uploaded = req.file;
    const uid = req.user?.uid;
    if (!uploaded || !uid) {
      res.status(400).json({ error: 'No file provided' });
      return;
    }
    const capCheck = checkUserUploadCapacity(uid, uploaded.size);
    if (!capCheck.ok) {
      safeUnlink(uploaded.path);
      res.status(capCheck.status).json({ error: capCheck.error });
      return;
    }
    const storageKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
    const originalName = sanitizeFilename(uploaded.originalname || 'file');
    const mimeType = String(uploaded.mimetype || 'application/octet-stream').slice(0, 128);
    const category = detectCategory(mimeType, originalName);
    const backend = getActiveStorageBackend();

    try {
      if (backend === 'r2') {
        await putObjectFromFile(getR2BlobKey(storageKey), uploaded.path, mimeType);
        safeUnlink(uploaded.path);
      } else {
        const destPath = resolveBlobPath(storageKey);
        if (!destPath) {
          safeUnlink(uploaded.path);
          res.status(500).json({ error: 'Invalid storage path' });
          return;
        }
        fs.renameSync(uploaded.path, destPath);
      }
      const meta: ServerFileMeta = {
        storageKey,
        ownerId: uid,
        originalName,
        mimeType,
        category,
        sizeBytes: uploaded.size,
        storageBackend: backend,
        createdAt: new Date().toISOString(),
      };
      fileMetaStore[storageKey] = meta;
      persistFileMeta();
      monitoringEngine.recordEvent({
        idempotencyKey: `drive_upload:${storageKey}`,
        ownerId: uid,
        source: 'drive',
        operationType: 'upload',
        dataSource: 'app_tracked',
        bytes: uploaded.size,
        success: true,
        statusCode: 201,
        storageKey,
      });
      res.status(201).json(meta);
    } catch (storeErr) {
      console.error('Upload store failed:', storeErr);
      safeUnlink(uploaded.path);
      res.status(500).json({ error: 'Failed to store uploaded file' });
    }
  });
});

// 2b. Raw Binary Upload Fallback (bypasses multipart/form-data proxy issues)
app.post('/api/files/upload-raw', requireAuth, (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  let rawName = 'file';
  const headerName = req.headers['x-file-name'];
  if (typeof headerName === 'string' && headerName.trim()) {
    try {
      rawName = decodeURIComponent(headerName.trim());
    } catch {
      rawName = headerName.trim();
    }
  }
  const originalName = sanitizeFilename(rawName || 'file');
  const rawMime = typeof req.headers['x-file-mime'] === 'string'
    ? req.headers['x-file-mime'].trim()
    : 'application/octet-stream';
  const mimeType = (rawMime || 'application/octet-stream').slice(0, 128);
  const category = detectCategory(mimeType, originalName);
  const storageKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
  const tmpPath = path.resolve(TEMP_DIR, `${storageKey}.part`);
  if (!tmpPath.startsWith(TEMP_DIR + path.sep)) {
    res.status(500).json({ error: 'Invalid temporary path' });
    return;
  }

  const rawCapCheck = getOwnerUsageStats(uid);
  const rawMaxBytes = Math.min(MAX_UPLOAD_BYTES, rawCapCheck.maxUploadBytes, rawCapCheck.remainingBytes);
  let receivedBytes = 0;
  let aborted = false;
  let responded = false;
  const writeStream = fs.createWriteStream(tmpPath);

  const fail = (status: number, message: string) => {
    if (responded) return;
    responded = true;
    aborted = true;
    writeStream.destroy();
    safeUnlink(tmpPath);
    res.status(status).json({ error: message });
  };

  if (rawCapCheck.remainingBytes <= 0) {
    fail(413, 'Insufficient storage quota. Upgrade your plan or empty Recycle Bin.');
    req.destroy();
    return;
  }

  req.on('data', (chunk: Buffer) => {
    if (aborted) return;
    receivedBytes += chunk.length;
    if (receivedBytes > rawMaxBytes) {
      fail(
        413,
        receivedBytes > rawCapCheck.remainingBytes
          ? 'Insufficient storage quota. Upgrade your plan or empty Recycle Bin.'
          : `File exceeds upload limit (${formatByteLimit(rawMaxBytes)})`
      );
      req.destroy();
      return;
    }
    if (!writeStream.write(chunk)) {
      req.pause();
      writeStream.once('drain', () => {
        if (!aborted) req.resume();
      });
    }
  });

  req.on('aborted', () => {
    fail(499, 'Upload aborted');
  });

  req.on('error', (reqErr) => {
    console.error('Raw upload request error:', reqErr);
    fail(400, 'File upload stream failed');
  });

  writeStream.on('error', (wsErr) => {
    console.error('Raw upload write error:', wsErr);
    fail(500, 'Failed to write uploaded file');
  });

  req.on('end', () => {
    if (aborted) return;
    writeStream.end(async () => {
      if (responded || aborted) return;
      if (receivedBytes === 0) {
        fail(400, 'No file data received');
        return;
      }
      const expectedLen = Number(req.headers['content-length'] || 0);
      if (Number.isFinite(expectedLen) && expectedLen > 0 && receivedBytes !== expectedLen) {
        fail(400, 'Incomplete file upload received. Please try uploading again.');
        return;
      }
      const endCheck = checkUserUploadCapacity(uid, receivedBytes);
      if (!endCheck.ok) {
        fail(endCheck.status, endCheck.error);
        return;
      }
      const backend = getActiveStorageBackend();
      try {
        if (backend === 'r2') {
          await putObjectFromFile(getR2BlobKey(storageKey), tmpPath, mimeType);
          safeUnlink(tmpPath);
        } else {
          const destPath = resolveBlobPath(storageKey);
          if (!destPath) {
            fail(500, 'Invalid storage path');
            return;
          }
          fs.renameSync(tmpPath, destPath);
        }
        const meta: ServerFileMeta = {
          storageKey,
          ownerId: uid,
          originalName,
          mimeType,
          category,
          sizeBytes: receivedBytes,
          storageBackend: backend,
          createdAt: new Date().toISOString(),
        };
        fileMetaStore[storageKey] = meta;
        persistFileMeta();
        monitoringEngine.recordEvent({
          idempotencyKey: `drive_upload:${storageKey}`,
          ownerId: uid,
          source: 'drive',
          operationType: 'upload',
          dataSource: 'app_tracked',
          bytes: receivedBytes,
          success: true,
          statusCode: 201,
          storageKey,
        });
        responded = true;
        res.status(201).json(meta);
      } catch (storeErr) {
        console.error('Raw upload store failed:', storeErr);
        fail(500, 'Failed to store uploaded file');
      }
    });
  });
});

// 3. Remote URL Upload (Terabox-style, SSRF-hardened)
app.post('/api/files/remote-upload', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const customName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!uid || !rawUrl) {
    res.status(400).json({ error: 'Valid URL is required' });
    return;
  }

  let currentUrl = rawUrl;
  let response: globalThis.Response | null = null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    for (let hop = 0; hop <= 3; hop++) {
      const safeUrl = await assertSafeRemoteUrl(currentUrl);
      const attempt = await fetch(safeUrl.toString(), {
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'TeraDrive-RemoteFetcher/1.0' },
      });
      if (attempt.status >= 300 && attempt.status < 400) {
        const loc = attempt.headers.get('location');
        if (!loc) throw new Error('Redirect without location');
        currentUrl = new URL(loc, safeUrl).toString();
        continue;
      }
      response = attempt;
      break;
    }
    if (!response || !response.ok || !response.body) {
      res.status(400).json({ error: 'Remote URL could not be downloaded' });
      return;
    }

    const usageBeforeRemote = getOwnerUsageStats(uid);
    const remoteByteCap = Math.min(MAX_REMOTE_BYTES, usageBeforeRemote.maxUploadBytes, usageBeforeRemote.remainingBytes);
    if (remoteByteCap <= 0) {
      res.status(413).json({ error: 'Insufficient storage quota. Upgrade your plan or empty Recycle Bin.' });
      return;
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > remoteByteCap) {
      res.status(413).json({
        error: Number(contentLengthHeader) > usageBeforeRemote.remainingBytes
          ? 'Insufficient storage quota for this remote file'
          : `Remote file exceeds ${formatByteLimit(remoteByteCap)} limit`,
      });
      return;
    }

    const storageKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
    const destPath = resolveBlobPath(storageKey);
    if (!destPath) {
      res.status(500).json({ error: 'Invalid storage path' });
      return;
    }

    const reader = response.body.getReader();
    const outStream = fs.createWriteStream(destPath);
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > remoteByteCap) {
          outStream.destroy();
          try {
            fs.unlinkSync(destPath);
          } catch {
            /* ignore */
          }
          res.status(413).json({
            error: totalBytes > usageBeforeRemote.remainingBytes
              ? 'Insufficient storage quota for this remote file'
              : `Remote file exceeds ${formatByteLimit(remoteByteCap)} limit`,
          });
          return;
        }
        const buf = Buffer.from(value);
        if (!outStream.write(buf)) {
          await new Promise<void>((resolve) => outStream.once('drain', resolve));
        }
      }
      await new Promise<void>((resolve, reject) => {
        outStream.once('error', reject);
        outStream.end(() => resolve());
      });
    } catch (streamErr) {
      outStream.destroy();
      try {
        fs.unlinkSync(destPath);
      } catch {
        /* ignore */
      }
      throw streamErr;
    }

    const urlPathName = path.basename(new URL(currentUrl).pathname || 'remote_file');
    const originalName = sanitizeFilename(customName || decodeURIComponent(urlPathName) || 'remote_file');
    const mimeType = String((response.headers.get('content-type') || 'application/octet-stream').split(';')[0]).slice(0, 128);
    const category = detectCategory(mimeType, originalName);
    const backend = getActiveStorageBackend();

    if (backend === 'r2') {
      await putObjectFromFile(getR2BlobKey(storageKey), destPath, mimeType);
      safeUnlink(destPath);
    }

    const meta: ServerFileMeta = {
      storageKey,
      ownerId: uid,
      originalName,
      mimeType,
      category,
      sizeBytes: totalBytes,
      storageBackend: backend,
      createdAt: new Date().toISOString(),
    };
    fileMetaStore[storageKey] = meta;
    persistFileMeta();
    monitoringEngine.recordEvent({
      idempotencyKey: `drive_upload:${storageKey}`,
      ownerId: uid,
      source: 'drive',
      operationType: 'upload',
      dataSource: 'app_tracked',
      bytes: totalBytes,
      success: true,
      statusCode: 201,
      storageKey,
    });
    res.status(201).json(meta);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Remote download failed';
    res.status(400).json({ error: msg });
  } finally {
    clearTimeout(timeout);
  }
});

// 4. Explicit User-Triggered Sample Starter Pack
app.post('/api/files/seed-samples', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const results: ServerFileMeta[] = [];
  const backend = getActiveStorageBackend();

  const copyAsset = async (prefix: string, displayName: string, mimeType: string) => {
    try {
      if (!fs.existsSync(SAMPLES_DIR)) return;
      const match = fs.readdirSync(SAMPLES_DIR).find((f) => f.startsWith(prefix) && f.endsWith('.jpg'));
      if (!match) return;
      const srcPath = path.resolve(SAMPLES_DIR, match);
      if (!srcPath.startsWith(SAMPLES_DIR + path.sep)) return;
      const storageKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
      const sizeBytes = fs.statSync(srcPath).size;
      if (backend === 'r2') {
        await putObjectFromFile(getR2BlobKey(storageKey), srcPath, mimeType);
      } else {
        const destPath = resolveBlobPath(storageKey);
        if (!destPath) return;
        fs.copyFileSync(srcPath, destPath);
      }
      const meta: ServerFileMeta = {
        storageKey,
        ownerId: uid,
        originalName: displayName,
        mimeType,
        category: detectCategory(mimeType, displayName),
        sizeBytes,
        storageBackend: backend,
        createdAt: new Date().toISOString(),
      };
      fileMetaStore[storageKey] = meta;
      results.push(meta);
    } catch {
      /* skip missing sample asset */
    }
  };

  const writeTextAsset = async (displayName: string, mimeType: string, content: string) => {
    const storageKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
    const buf = Buffer.from(content, 'utf-8');
    if (backend === 'r2') {
      await putObjectFromBuffer(getR2BlobKey(storageKey), buf, mimeType);
    } else {
      const destPath = resolveBlobPath(storageKey);
      if (!destPath) return;
      fs.writeFileSync(destPath, buf);
    }
    const meta: ServerFileMeta = {
      storageKey,
      ownerId: uid,
      originalName: displayName,
      mimeType,
      category: detectCategory(mimeType, displayName),
      sizeBytes: buf.byteLength,
      storageBackend: backend,
      createdAt: new Date().toISOString(),
    };
    fileMetaStore[storageKey] = meta;
    results.push(meta);
  };

  await copyAsset('sample_nature_coast', 'Cox_Bazar_Aerial_View.jpg', 'image/jpeg');
  await copyAsset('sample_architecture', 'Modern_Gallery_Architecture.jpg', 'image/jpeg');
  await copyAsset('sample_workspace_flatlay', 'Studio_Workspace_Flatlay.jpg', 'image/jpeg');
  await writeTextAsset(
    'TeraDrive_Welcome_Guide.md',
    'text/markdown',
    `# Welcome to TeraDrive\n\nYour personal cloud storage & file sharing workspace (1 GB free starter up to 500 GB plans).\n\n## Key Features\n- **Drag & Drop Upload**: Upload multiple files and nested folders with live transfer progress.\n- **Remote URL Upload**: Save files directly to your cloud drive from any public link.\n- **Passcode-Protected Share Links**: Share files or folders with custom passcodes, expiry dates, and download permissions.\n- **Inline Preview & Streaming**: View photos, stream videos with HTTP Range support, read PDFs, and inspect code files directly in your browser.\n- **Recycle Bin & Starred**: Star important files and restore deleted items anytime.\n`
  );
  await writeTextAsset(
    'project_roadmap_2026.json',
    'application/json',
    JSON.stringify(
      {
        project: 'TeraDrive Cloud Workspace',
        version: '2.0',
        storageQuota: '1 GB free (up to 500 GB)',
        milestones: [
          { quarter: 'Q1', goal: 'Core file upload & folder hierarchy', status: 'Completed' },
          { quarter: 'Q2', goal: 'Encrypted share links & range streaming', status: 'Completed' },
          { quarter: 'Q3', goal: 'TeraDrive Object Storage engine & Admin panel', status: 'Completed' },
        ],
      },
      null,
      2
    )
  );

  persistFileMeta();
  res.status(201).json({ items: results });
});

// 5. Issue short-lived HMAC stream tokens for owner OR verified collaborator files
app.post('/api/files/stream-token', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const keys = Array.isArray(req.body?.storageKeys) ? req.body.storageKeys.slice(0, 60) : [];
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const exp = Math.floor(Date.now() / 1000) + 60 * 30; // 30 minutes
  const tokens: Record<string, string> = {};
  for (const rawKey of keys) {
    if (typeof rawKey !== 'string' || !SAFE_KEY_RE.test(rawKey)) continue;
    const access = canAccessFile(rawKey, user);
    if (!access) continue;
    tokens[rawKey] = signStreamToken({ scope: 'owner', storageKey: rawKey, uid: user.uid, exp });
  }
  res.json({ tokens, expiresAt: exp * 1000 });
});

// 5b. Direct R2 Presigned Upload & Plan-Enforced Chunked Upload API
app.post('/api/files/upload/presign', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (!isR2PresignedEnabled()) {
    res.status(501).json({ error: 'Direct presigned uploads are disabled on this server' });
    return;
  }
  const originalName = sanitizeFilename(String(req.body?.name || 'file'));
  const mimeType = String(req.body?.mimeType || 'application/octet-stream').split(';')[0].trim().slice(0, 128) || 'application/octet-stream';
  const sizeBytes = Number(req.body?.sizeBytes || 0);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_CHUNKED_UPLOAD_BYTES) {
    res.status(400).json({ error: 'Valid file sizeBytes required' });
    return;
  }
  const capCheck = checkUserUploadCapacity(uid, sizeBytes);
  if (!capCheck.ok) {
    res.status(capCheck.status).json({ error: capCheck.error });
    return;
  }
  const storageKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
  try {
    const uploadUrl = await getR2PresignedPutUrl(getR2BlobKey(storageKey), mimeType, 900);
    presignedSessions.set(storageKey, {
      storageKey,
      ownerId: uid,
      originalName,
      mimeType,
      expectedSize: Math.round(sizeBytes),
      createdAt: Date.now(),
    });
    res.status(201).json({
      storageKey,
      uploadUrl,
      method: 'PUT',
      contentType: mimeType,
      expiresInSec: 900,
    });
  } catch (err) {
    console.error('Presign R2 upload error:', err);
    res.status(500).json({ error: 'Could not create presigned upload URL' });
  }
});

app.post('/api/files/upload/presign-complete', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  const storageKey = String(req.body?.storageKey || '').trim();
  const session = presignedSessions.get(storageKey);
  if (!uid || !SAFE_KEY_RE.test(storageKey) || !session || session.ownerId !== uid) {
    res.status(404).json({ error: 'Presigned upload session not found' });
    return;
  }
  const head = await headR2Object(getR2BlobKey(storageKey));
  if (!head || head.size <= 0) {
    res.status(400).json({ error: 'Uploaded object not found in storage' });
    return;
  }
  const capCheck = checkUserUploadCapacity(uid, head.size);
  if (!capCheck.ok) {
    await deleteR2Object(getR2BlobKey(storageKey));
    presignedSessions.delete(storageKey);
    res.status(capCheck.status).json({ error: capCheck.error });
    return;
  }
  presignedSessions.delete(storageKey);
  const meta: ServerFileMeta = {
    storageKey,
    ownerId: uid,
    originalName: session.originalName,
    mimeType: session.mimeType,
    category: detectCategory(session.mimeType, session.originalName),
    sizeBytes: head.size,
    storageBackend: 'r2',
    createdAt: new Date().toISOString(),
  };
  fileMetaStore[storageKey] = meta;
  persistFileMeta();
  res.status(201).json(meta);
});

const chunkUpload = multer({
  dest: TEMP_DIR,
  limits: { fileSize: 12 * 1024 * 1024, files: 1 },
});

app.post('/api/files/upload/init', requireAuth, (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  const originalName = sanitizeFilename(String(req.body?.name || 'file'));
  const mimeType = String(req.body?.mimeType || 'application/octet-stream').slice(0, 128);
  const totalSize = Number(req.body?.totalSize || 0);
  const totalChunks = Number(req.body?.totalChunks || 0);

  if (!uid || !Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_CHUNKED_UPLOAD_BYTES) {
    res.status(400).json({ error: 'File size must be between 1 B and 10 GB' });
    return;
  }
  const capCheck = checkUserUploadCapacity(uid, totalSize);
  if (!capCheck.ok) {
    res.status(capCheck.status).json({ error: capCheck.error });
    return;
  }
  if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 2600) {
    res.status(400).json({ error: 'Invalid chunk count' });
    return;
  }

  const uploadId = `up_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const chunkDir = resolveChunkDir(uploadId);
  if (!chunkDir) {
    res.status(500).json({ error: 'Could not allocate chunk directory' });
    return;
  }
  fs.mkdirSync(chunkDir, { recursive: true });
  chunkSessions.set(uploadId, {
    uploadId,
    ownerId: uid,
    originalName,
    mimeType,
    totalSize,
    totalChunks,
    createdAt: Date.now(),
  });
  res.status(201).json({ uploadId });
});

app.post('/api/files/upload/chunk', requireAuth, (req: AuthedRequest, res: Response) => {
  chunkUpload.single('chunk')(req, res, (err: unknown) => {
    if (err || !req.file) {
      res.status(400).json({ error: 'Chunk upload failed' });
      return;
    }
    const uid = req.user?.uid;
    const uploadId = String(req.body?.uploadId || '');
    const chunkIndex = Number(req.body?.chunkIndex);
    const session = chunkSessions.get(uploadId);
    const cleanup = () => {
      try { fs.unlinkSync(req.file!.path); } catch { /* ignore */ }
    };
    if (!session || session.ownerId !== uid) {
      cleanup();
      res.status(404).json({ error: 'Upload session not found' });
      return;
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.totalChunks) {
      cleanup();
      res.status(400).json({ error: 'Invalid chunk index' });
      return;
    }
    const chunkDir = resolveChunkDir(uploadId);
    if (!chunkDir) {
      cleanup();
      res.status(500).json({ error: 'Invalid chunk dir' });
      return;
    }
    const partPath = path.resolve(chunkDir, `${chunkIndex}.part`);
    if (!partPath.startsWith(chunkDir + path.sep)) {
      cleanup();
      res.status(400).json({ error: 'Invalid part path' });
      return;
    }
    try {
      fs.renameSync(req.file.path, partPath);
      res.json({ ok: true, chunkIndex });
    } catch {
      cleanup();
      res.status(500).json({ error: 'Failed to store chunk' });
    }
  });
});

app.post('/api/files/upload/complete', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  const uploadId = String(req.body?.uploadId || '');
  const session = chunkSessions.get(uploadId);
  if (!session || session.ownerId !== uid) {
    res.status(404).json({ error: 'Upload session not found' });
    return;
  }
  const chunkDir = resolveChunkDir(uploadId);
  if (!chunkDir) {
    res.status(500).json({ error: 'Invalid chunk dir' });
    return;
  }
  for (let i = 0; i < session.totalChunks; i++) {
    const p = path.resolve(chunkDir, `${i}.part`);
    if (!fs.existsSync(p)) {
      res.status(400).json({ error: `Missing chunk ${i}` });
      return;
    }
  }

  const storageKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
  const destPath = resolveBlobPath(storageKey);
  if (!destPath) {
    res.status(500).json({ error: 'Invalid destination path' });
    return;
  }

  try {
    const out = fs.createWriteStream(destPath);
    let writeErr: Error | null = null;
    out.on('error', (err) => {
      writeErr = err;
    });
    for (let i = 0; i < session.totalChunks; i++) {
      if (writeErr) throw writeErr;
      const partPath = path.resolve(chunkDir, `${i}.part`);
      await new Promise<void>((resolve, reject) => {
        const rs = fs.createReadStream(partPath);
        rs.on('error', reject);
        rs.on('end', () => resolve());
        rs.pipe(out, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => {
      if (writeErr) {
        reject(writeErr);
        return;
      }
      out.once('error', reject);
      out.end(() => resolve());
    });

    const finalSize = fs.statSync(destPath).size;
    if (session.totalSize > 0 && finalSize !== session.totalSize) {
      safeUnlink(destPath);
      chunkSessions.delete(uploadId);
      fs.rmSync(chunkDir, { recursive: true, force: true });
      res.status(400).json({ error: 'Uploaded file size mismatch (incomplete upload). Please try again.' });
      return;
    }
    const capCheck = checkUserUploadCapacity(uid!, finalSize);
    if (!capCheck.ok || finalSize > MAX_CHUNKED_UPLOAD_BYTES) {
      safeUnlink(destPath);
      chunkSessions.delete(uploadId);
      fs.rmSync(chunkDir, { recursive: true, force: true });
      res.status(413).json({ error: capCheck.ok ? 'Assembled file exceeds limit' : capCheck.error });
      return;
    }
    const backend = getActiveStorageBackend();
    if (backend === 'r2') {
      await putObjectFromFile(getR2BlobKey(storageKey), destPath, session.mimeType);
      safeUnlink(destPath);
    }
    const meta: ServerFileMeta = {
      storageKey,
      ownerId: uid!,
      originalName: session.originalName,
      mimeType: session.mimeType,
      category: detectCategory(session.mimeType, session.originalName),
      sizeBytes: finalSize,
      storageBackend: backend,
      createdAt: new Date().toISOString(),
    };
    fileMetaStore[storageKey] = meta;
    persistFileMeta();
    monitoringEngine.recordEvent({
      idempotencyKey: `drive_upload:${storageKey}`,
      ownerId: uid!,
      source: 'drive',
      operationType: 'upload',
      dataSource: 'app_tracked',
      bytes: finalSize,
      success: true,
      statusCode: 201,
      storageKey,
    });
    chunkSessions.delete(uploadId);
    fs.rmSync(chunkDir, { recursive: true, force: true });
    res.status(201).json(meta);
  } catch {
    safeUnlink(destPath);
    res.status(500).json({ error: 'Failed to assemble uploaded chunks' });
  }
});

// 5c. Duplicate / Make a copy of a file
app.post('/api/files/:storageKey/copy', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const srcKey = String(req.params.storageKey || '');
  if (!user || !SAFE_KEY_RE.test(srcKey)) {
    res.status(400).json({ error: 'Invalid file key' });
    return;
  }
  const srcMeta = fileMetaStore[srcKey];
  if (!srcMeta || srcMeta.ownerId !== user.uid) {
    res.status(403).json({ error: 'Not authorized to copy this file' });
    return;
  }
  const copyUsage = getOwnerUsageStats(user.uid);
  if (copyUsage.usedBytes + srcMeta.sizeBytes > copyUsage.quotaBytes) {
    res.status(413).json({ error: 'Insufficient storage quota to duplicate this file.' });
    return;
  }
  const newKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
  let targetBackend: StorageBackend = srcMeta.storageBackend || 'local';
  try {
    if (targetBackend === 'r2' && isR2Enabled()) {
      await copyR2Object(getR2BlobKey(srcKey), getR2BlobKey(newKey));
    } else {
      const srcPath = resolveBlobPath(srcKey);
      if (!srcPath || !fs.existsSync(srcPath)) {
        res.status(404).json({ error: 'Source file not found' });
        return;
      }
      if (isR2Enabled()) {
        await putObjectFromFile(getR2BlobKey(newKey), srcPath, srcMeta.mimeType);
        targetBackend = 'r2';
      } else {
        const destPath = resolveBlobPath(newKey);
        if (!destPath) {
          res.status(500).json({ error: 'Could not allocate storage key' });
          return;
        }
        fs.copyFileSync(srcPath, destPath);
        targetBackend = 'local';
      }
    }
  } catch {
    res.status(500).json({ error: 'Failed to copy file' });
    return;
  }
  const ext = path.extname(srcMeta.originalName);
  const base = ext ? srcMeta.originalName.slice(0, -ext.length) : srcMeta.originalName;
  const copyName = sanitizeFilename(req.body?.name || `${base} (Copy)${ext}`);
  const meta: ServerFileMeta = {
    storageKey: newKey,
    ownerId: user.uid,
    originalName: copyName,
    mimeType: srcMeta.mimeType,
    category: srcMeta.category,
    sizeBytes: srcMeta.sizeBytes,
    storageBackend: targetBackend,
    createdAt: new Date().toISOString(),
  };
  fileMetaStore[newKey] = meta;
  persistFileMeta();
  res.status(201).json(meta);
});

// 5d. Bulk Download as ZIP Archive
app.post('/api/files/zip-download', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const items = Array.isArray(req.body?.files) ? req.body.files.slice(0, 100) : [];
  const archiveName = sanitizeFilename(String(req.body?.archiveName || 'TeraDrive_Files.zip'));
  if (!user || items.length === 0) {
    res.status(400).json({ error: 'No files selected' });
    return;
  }
  const validEntries: { storageKey: string; name: string }[] = [];
  const usedNames = new Set<string>();
  for (const item of items) {
    const key = typeof item?.storageKey === 'string' ? item.storageKey : '';
    const name = typeof item?.name === 'string' ? item.name : '';
    if (!SAFE_KEY_RE.test(key)) continue;
    if (!canAccessFile(key, user)) continue;
    const meta = fileMetaStore[key];
    if (!meta) continue;
    if (!(await storedBlobExists(key))) continue;
    validEntries.push({
      storageKey: key,
      name: deduplicateZipName(name || meta.originalName, usedNames),
    });
  }
  if (validEntries.length === 0) {
    res.status(404).json({ error: 'No accessible files found to archive' });
    return;
  }

  const finalZipName = archiveName.toLowerCase().endsWith('.zip') ? archiveName : `${archiveName}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'none');
  res.setHeader('Cache-Control', 'private, no-store, no-transform');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${finalZipName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(finalZipName)}`
  );

  const archive = createZipArchive(5);
  archive.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  archive.pipe(res);
  for (const entry of validEntries) {
    await appendStoredBlobToArchive(archive, entry.storageKey, entry.name);
  }
  try {
    await archive.finalize();
  } catch {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  }
});

// 5e. File Version History Endpoints
app.get('/api/files/:storageKey/versions', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const storageKey = String(req.params.storageKey || '');
  if (!user || !SAFE_KEY_RE.test(storageKey) || !canAccessFile(storageKey, user)) {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  const versions = versionStore[storageKey] || [];
  const exp = Math.floor(Date.now() / 1000) + 60 * 30;
  const token = signStreamToken({ scope: 'owner', storageKey, uid: user.uid, exp });
  res.json({ versions, token });
});

app.post('/api/files/:storageKey/versions', requireAuth, (req: AuthedRequest, res: Response) => {
  upload.single('file')(req, res, async (err: unknown) => {
    if (err || !req.file) {
      res.status(400).json({ error: 'Version upload failed' });
      return;
    }
    const user = req.user;
    const storageKey = String(req.params.storageKey || '');
    const cleanup = () => safeUnlink(req.file!.path);
    const role = user ? canAccessFile(storageKey, user) : null;
    if (!user || !role || role === 'viewer') {
      cleanup();
      res.status(403).json({ error: 'Not authorized to upload a new version' });
      return;
    }
    const meta = fileMetaStore[storageKey];
    if (!meta || !(await storedBlobExists(storageKey))) {
      cleanup();
      res.status(404).json({ error: 'File not found' });
      return;
    }
    const list = versionStore[storageKey] || [];
    const nextNum = list.length + 1;
    const versionId = `v_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const newBackend = getActiveStorageBackend();
    const prevBackend: StorageBackend = meta.storageBackend || 'local';

    try {
      // Archive current blob
      if (prevBackend === 'r2' && isR2Enabled()) {
        await copyR2Object(getR2BlobKey(storageKey), getR2VersionKey(storageKey, versionId));
      } else {
        const currentBlob = resolveBlobPath(storageKey);
        const vPath = resolveVersionPath(storageKey, versionId);
        if (!currentBlob || !vPath || !fs.existsSync(currentBlob)) {
          cleanup();
          res.status(404).json({ error: 'File not found' });
          return;
        }
        fs.mkdirSync(path.dirname(vPath), { recursive: true });
        fs.copyFileSync(currentBlob, vPath);
      }

      const archivedVersion: ServerFileVersion = {
        versionId,
        versionNumber: nextNum,
        sizeBytes: meta.sizeBytes,
        mimeType: meta.mimeType,
        storageBackend: prevBackend,
        createdAt: new Date().toISOString(),
        note: sanitizeFilename(String(req.body?.note || `v${nextNum}`)).slice(0, 80),
      };

      const nextMime = String(req.file.mimetype || meta.mimeType).slice(0, 128);
      if (newBackend === 'r2') {
        await putObjectFromFile(getR2BlobKey(storageKey), req.file.path, nextMime);
        cleanup();
      } else {
        const currentBlob = resolveBlobPath(storageKey);
        if (!currentBlob) {
          cleanup();
          res.status(500).json({ error: 'Invalid storage path' });
          return;
        }
        fs.renameSync(req.file.path, currentBlob);
      }

      meta.sizeBytes = req.file.size;
      meta.mimeType = nextMime;
      meta.storageBackend = newBackend;
      persistFileMeta();

      list.unshift(archivedVersion);
      versionStore[storageKey] = list.slice(0, 20);
      persistVersions();

      res.status(201).json({
        sizeBytes: meta.sizeBytes,
        mimeType: meta.mimeType,
        versions: versionStore[storageKey],
      });
    } catch {
      cleanup();
      res.status(500).json({ error: 'Failed to store new file version' });
    }
  });
});

app.post('/api/files/:storageKey/versions/:versionId/restore', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const storageKey = String(req.params.storageKey || '');
  const versionId = String(req.params.versionId || '');
  const role = user ? canAccessFile(storageKey, user) : null;
  if (!user || !role || role === 'viewer') {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  const list = versionStore[storageKey] || [];
  const targetVer = list.find((v) => v.versionId === versionId);
  if (!meta || !targetVer) {
    res.status(404).json({ error: 'Version not found' });
    return;
  }

  try {
    const prevBackend: StorageBackend = meta.storageBackend || 'local';
    const backupId = `v_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    if (prevBackend === 'r2' && isR2Enabled()) {
      await copyR2Object(getR2BlobKey(storageKey), getR2VersionKey(storageKey, backupId));
    } else {
      const currentBlob = resolveBlobPath(storageKey);
      const backupPath = resolveVersionPath(storageKey, backupId);
      if (currentBlob && backupPath && fs.existsSync(currentBlob)) {
        fs.mkdirSync(path.dirname(backupPath), { recursive: true });
        fs.copyFileSync(currentBlob, backupPath);
      }
    }
    list.unshift({
      versionId: backupId,
      versionNumber: list.reduce((m, x) => Math.max(m, x.versionNumber), 0) + 1,
      sizeBytes: meta.sizeBytes,
      mimeType: meta.mimeType,
      storageBackend: prevBackend,
      createdAt: new Date().toISOString(),
      note: 'Backup before restore',
    });

    const verBackend: StorageBackend = targetVer.storageBackend || 'local';
    if (verBackend === 'r2' && isR2Enabled()) {
      await copyR2Object(getR2VersionKey(storageKey, versionId), getR2BlobKey(storageKey));
      meta.storageBackend = 'r2';
    } else {
      const vPath = resolveVersionPath(storageKey, versionId);
      const currentBlob = resolveBlobPath(storageKey);
      if (!vPath || !currentBlob || !fs.existsSync(vPath)) {
        res.status(404).json({ error: 'Version blob not found' });
        return;
      }
      fs.copyFileSync(vPath, currentBlob);
      meta.storageBackend = 'local';
    }

    meta.sizeBytes = targetVer.sizeBytes;
    meta.mimeType = targetVer.mimeType;
    persistFileMeta();
    versionStore[storageKey] = list.slice(0, 20);
    persistVersions();

    res.json({
      sizeBytes: meta.sizeBytes,
      mimeType: meta.mimeType,
      versions: versionStore[storageKey],
    });
  } catch {
    res.status(500).json({ error: 'Failed to restore file version' });
  }
});

app.get('/api/files/:storageKey/versions/:versionId/download', async (req: Request, res: Response) => {
  const storageKey = String(req.params.storageKey || '');
  const versionId = String(req.params.versionId || '');
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.storageKey !== storageKey) {
    res.status(403).json({ error: 'Invalid or expired token' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  const ver = (versionStore[storageKey] || []).find((v) => v.versionId === versionId);
  if (!meta || !ver) {
    res.status(404).json({ error: 'Version not found' });
    return;
  }
  const filename = `v${ver.versionNumber}_${meta.originalName}`;
  if ((ver.storageBackend || 'local') === 'r2' && isR2Enabled()) {
    try {
      const obj = await getR2ObjectStream(getR2VersionKey(storageKey, versionId));
      const safeName = sanitizeFilename(filename);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
      );
      res.setHeader('Content-Type', 'application/octet-stream');
      if (obj.contentLength > 0) res.setHeader('Content-Length', String(obj.contentLength));
      obj.stream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(404).json({ error: 'Version not found in storage' });
    }
    return;
  }
  const vPath = resolveVersionPath(storageKey, versionId);
  if (!vPath || !fs.existsSync(vPath)) {
    res.status(404).json({ error: 'Version not found' });
    return;
  }
  streamFileWithRange(req, res, vPath, { mimeType: ver.mimeType, filename }, true);
});

// 5f. Collaborators Sync Routes (Email-based Viewer/Editor Access)
app.post('/api/collaborators/grant', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const collabId = String(req.body?.collabId || '');
  const storageKey = String(req.body?.storageKey || '');
  const fileId = String(req.body?.fileId || '');
  const targetEmail = String(req.body?.targetEmail || '').trim().toLowerCase();
  const role = req.body?.role === 'editor' ? 'editor' : 'viewer';
  if (!user || !SAFE_KEY_RE.test(collabId) || !SAFE_KEY_RE.test(storageKey) || !targetEmail.includes('@')) {
    res.status(400).json({ error: 'Invalid collaborator payload' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  if (!meta || meta.ownerId !== user.uid) {
    res.status(403).json({ error: 'Only the file owner can grant access' });
    return;
  }
  collabStore[collabId] = {
    collabId,
    storageKey,
    fileId,
    ownerId: user.uid,
    targetEmail,
    role,
    createdAt: new Date().toISOString(),
  };
  persistCollabs();
  res.status(201).json({ ok: true, collabId });
});

app.patch('/api/collaborators/:collabId', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const collabId = String(req.params.collabId || '');
  const record = collabStore[collabId];
  if (!user || !record || record.ownerId !== user.uid) {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  if (req.body?.role === 'editor' || req.body?.role === 'viewer') {
    record.role = req.body.role;
    persistCollabs();
  }
  res.json({ ok: true, role: record.role });
});

app.delete('/api/collaborators/:collabId', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const collabId = String(req.params.collabId || '');
  const record = collabStore[collabId];
  if (!user || (record && record.ownerId !== user.uid)) {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  delete collabStore[collabId];
  persistCollabs();
  res.json({ deleted: true });
});

// 6. Stream / Download / Text Preview (verified by HMAC token, R2 or Local)
app.get('/api/files/:storageKey/stream', async (req: Request, res: Response) => {
  const storageKey = String(req.params.storageKey || '');
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.storageKey !== storageKey) {
    res.status(403).json({ error: 'Invalid or expired stream token' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  if (!meta) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  monitoringEngine.recordEvent({
    ownerId: meta.ownerId,
    source: 'drive',
    operationType: 'preview',
    dataSource: 'app_tracked',
    bytes: meta.sizeBytes,
    success: true,
    statusCode: 200,
    storageKey,
  });
  await streamStoredBlob(
    req,
    res,
    storageKey,
    { mimeType: meta.mimeType, filename: meta.originalName, storageBackend: meta.storageBackend },
    false
  );
});

app.get('/api/files/:storageKey/download', async (req: Request, res: Response) => {
  const storageKey = String(req.params.storageKey || '');
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.storageKey !== storageKey) {
    res.status(403).json({ error: 'Invalid or expired download token' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  if (!meta) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  monitoringEngine.recordEvent({
    ownerId: meta.ownerId,
    source: 'drive',
    operationType: 'download',
    dataSource: 'app_tracked',
    bytes: meta.sizeBytes,
    success: true,
    statusCode: 200,
    storageKey,
  });
  await streamStoredBlob(
    req,
    res,
    storageKey,
    { mimeType: meta.mimeType, filename: meta.originalName, storageBackend: meta.storageBackend },
    true
  );
});

app.get('/api/files/:storageKey/text', async (req: Request, res: Response) => {
  const storageKey = String(req.params.storageKey || '');
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.storageKey !== storageKey) {
    res.status(403).json({ error: 'Invalid or expired token' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  if (!meta) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  const maxBytes = 256 * 1024;
  if ((meta.storageBackend || 'local') === 'r2' && isR2Enabled()) {
    try {
      const result = await readR2ObjectHead(getR2BlobKey(storageKey), maxBytes);
      res.json(result);
    } catch {
      res.status(404).json({ error: 'File not found' });
    }
    return;
  }
  const blobPath = resolveBlobPath(storageKey);
  if (!blobPath || !fs.existsSync(blobPath)) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  const stat = fs.statSync(blobPath);
  const fd = fs.openSync(blobPath, 'r');
  try {
    const readLen = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(readLen);
    fs.readSync(fd, buffer, 0, readLen, 0);
    res.json({
      text: buffer.toString('utf-8'),
      truncated: stat.size > maxBytes,
      totalBytes: stat.size,
    });
  } finally {
    fs.closeSync(fd);
  }
});

// 7. Delete file blob permanently (owner only, R2 or Local)
app.delete('/api/files/:storageKey', requireAuth, async (req: AuthedRequest, res: Response) => {
  const storageKey = String(req.params.storageKey || '');
  const uid = req.user?.uid;
  if (!SAFE_KEY_RE.test(storageKey) || !uid) {
    res.status(400).json({ error: 'Invalid file key' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  if (meta && meta.ownerId !== uid) {
    res.status(403).json({ error: 'Not authorized to delete this file' });
    return;
  }
  await deleteStoredBlob(storageKey, meta);
  delete fileMetaStore[storageKey];
  persistFileMeta();
  monitoringEngine.recordEvent({
    idempotencyKey: `drive_delete:${storageKey}:${Date.now()}`,
    ownerId: uid,
    source: 'drive',
    operationType: 'delete',
    dataSource: 'app_tracked',
    bytes: meta?.sizeBytes || 0,
    success: true,
    statusCode: 200,
    storageKey,
  });

  let sharesChanged = false;
  for (const [code, share] of Object.entries(shareMetaStore)) {
    if (share.storageKey === storageKey && share.ownerId === uid) {
      delete shareMetaStore[code];
      sharesChanged = true;
    }
  }
  if (sharesChanged) persistShareMeta();

  res.json({ deleted: true });
});

// ---- 8. Terabox-style Share Link Endpoints ----
async function rehydrateOwnedFileMeta(
  req: Request,
  uid: string,
  fileId: string,
  storageKey: string
): Promise<{ meta: ServerFileMeta | null; missingBlob?: boolean; notOwned?: boolean }> {
  const existing = fileMetaStore[storageKey];
  if (existing) {
    if (existing.ownerId !== uid) return { meta: null, notOwned: true };
    return { meta: existing };
  }

  if (Object.keys(fileMetaStore).length === 0 && isR2Enabled()) {
    await hydrateStoresFromR2IfMissing().catch(() => {});
    const hydrated = fileMetaStore[storageKey];
    if (hydrated) {
      if (hydrated.ownerId !== uid) return { meta: null, notOwned: true };
      return { meta: hydrated };
    }
  }

  if (!isSupabaseConfigured() || !SAFE_KEY_RE.test(fileId)) {
    return { meta: null };
  }
  const idToken = bearerTokenFromRequest(req);
  if (!idToken) return { meta: null };

  const rows = await supabaseRest<Array<Record<string, unknown>>>(
    `files?id=eq.${pgEqFilter(fileId)}&select=*`,
    { token: idToken }
  );
  const remoteRow = rows && rows.length > 0 ? rows[0] : null;
  if (!remoteRow || String(remoteRow.ownerId || '') !== uid || String(remoteRow.storageKey || '') !== storageKey) {
    return { meta: null, notOwned: true };
  }

  let backend: StorageBackend | null = null;
  let actualSize = Number(remoteRow.sizeBytes) || 0;
  if (isR2Enabled()) {
    try {
      const head = await headR2Object(getR2BlobKey(storageKey));
      if (head) {
        backend = 'r2';
        if (head.size > 0) actualSize = head.size;
      }
    } catch {
      /* check local disk fallback */
    }
  }
  if (!backend) {
    const blobPath = resolveBlobPath(storageKey);
    if (blobPath && fs.existsSync(blobPath)) {
      backend = 'local';
      try {
        actualSize = fs.statSync(blobPath).size;
      } catch {
        /* keep remote metadata size */
      }
    }
  }

  if (!backend) {
    return { meta: null, missingBlob: true };
  }

  const originalName = sanitizeFilename(
    String(remoteRow.originalName || remoteRow.name || 'file')
  );
  const mimeType =
    String(remoteRow.mimeType || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .slice(0, 128) || 'application/octet-stream';
  const category = detectCategory(mimeType, originalName);
  const restored: ServerFileMeta = {
    storageKey,
    ownerId: uid,
    originalName,
    mimeType,
    category,
    sizeBytes: Number.isFinite(actualSize) && actualSize >= 0 ? actualSize : 0,
    storageBackend: backend,
    createdAt: new Date().toISOString(),
  };
  fileMetaStore[storageKey] = restored;
  persistFileMeta();
  return { meta: restored };
}

app.post('/api/shares/register', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const shareCode = String(req.body?.shareCode || '').trim();
  const storageKey = String(req.body?.storageKey || '').trim();
  const fileId = String(req.body?.fileId || '').trim();
  const fileName = sanitizeFilename(String(req.body?.fileName || 'file'));
  const allowDownload = Boolean(req.body?.allowDownload ?? true);
  const expiresAt = typeof req.body?.expiresAt === 'string' ? req.body.expiresAt : null;
  const rawPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

  if (!SAFE_SHARE_CODE_RE.test(shareCode) || !SAFE_KEY_RE.test(storageKey)) {
    res.status(400).json({ error: 'Invalid share code or file key' });
    return;
  }

  const resolved = await rehydrateOwnedFileMeta(req, uid, fileId, storageKey);
  if (!resolved.meta) {
    if (resolved.missingBlob) {
      res.status(404).json({
        error: 'This file is missing from TeraDrive Object Storage (it may have been uploaded before cloud storage was active). Please re-upload the file and try again.',
      });
      return;
    }
    res.status(403).json({ error: 'File not found or not owned by you' });
    return;
  }
  const fileMeta = resolved.meta;

  const passwordHash = rawPassword ? await hashPassword(rawPassword) : null;
  const share: ServerShareMeta = {
    shareCode,
    storageKey,
    fileId,
    ownerId: uid,
    ownerName: req.user?.name || 'TeraDrive User',
    fileName,
    mimeType: fileMeta.mimeType,
    category: fileMeta.category,
    sizeBytes: fileMeta.sizeBytes,
    allowDownload,
    hasPassword: Boolean(passwordHash),
    passwordHash,
    expiresAt,
    isActive: true,
    viewCount: 0,
    downloadCount: 0,
    createdAt: new Date().toISOString(),
  };
  shareMetaStore[shareCode] = share;
  persistShareMeta();
  monitoringEngine.recordEvent({
    idempotencyKey: `share_create:${shareCode}`,
    ownerId: uid,
    source: 'share',
    operationType: 'share',
    dataSource: 'app_tracked',
    bytes: fileMeta.sizeBytes,
    success: true,
    statusCode: 201,
    storageKey,
  });
  res.status(201).json({
    shareCode,
    hasPassword: share.hasPassword,
    viewCount: share.viewCount,
    downloadCount: share.downloadCount,
  });
});

app.get('/api/shares/stats', requireAuth, (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  const stats: Record<string, { viewCount: number; downloadCount: number }> = {};
  for (const [code, share] of Object.entries(shareMetaStore)) {
    if (share.ownerId === uid) {
      stats[code] = { viewCount: share.viewCount, downloadCount: share.downloadCount };
    }
  }
  res.json({ stats });
});

app.patch('/api/shares/:shareCode', requireAuth, async (req: AuthedRequest, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const uid = req.user?.uid;
  const share = shareMetaStore[shareCode];
  if (!share) {
    res.status(404).json({ error: 'Share link not found' });
    return;
  }
  if (share.ownerId !== uid) {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  if (typeof req.body?.isActive === 'boolean') share.isActive = req.body.isActive;
  if (typeof req.body?.allowDownload === 'boolean') share.allowDownload = req.body.allowDownload;
  if (req.body?.expiresAt === null || typeof req.body?.expiresAt === 'string') {
    share.expiresAt = req.body.expiresAt;
  }
  if (req.body?.clearPassword === true) {
    share.passwordHash = null;
    share.hasPassword = false;
  } else if (typeof req.body?.password === 'string' && req.body.password.trim()) {
    share.passwordHash = await hashPassword(req.body.password.trim());
    share.hasPassword = true;
  }
  persistShareMeta();
  res.json({
    shareCode,
    isActive: share.isActive,
    allowDownload: share.allowDownload,
    hasPassword: share.hasPassword,
    expiresAt: share.expiresAt,
  });
});

app.delete('/api/shares/:shareCode', requireAuth, (req: AuthedRequest, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const uid = req.user?.uid;
  const share = shareMetaStore[shareCode];
  if (share && share.ownerId !== uid) {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  delete shareMetaStore[shareCode];
  persistShareMeta();
  res.json({ deleted: true });
});

function isShareExpired(share: { expiresAt: string | null }): boolean {
  if (!share.expiresAt) return false;
  return new Date(share.expiresAt).getTime() <= Date.now();
}

// ---- 8b. Folder Share Link Endpoints ----
app.post('/api/folder-shares/register', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const shareCode = String(req.body?.shareCode || '').trim();
  const folderId = String(req.body?.folderId || '').trim();
  const folderName = sanitizeFilename(String(req.body?.folderName || 'Shared Folder')).slice(0, 180);
  const rawFiles = Array.isArray(req.body?.files) ? req.body.files.slice(0, 300) : [];
  const allowDownload = Boolean(req.body?.allowDownload ?? true);
  const expiresAt = typeof req.body?.expiresAt === 'string' ? req.body.expiresAt : null;
  const rawPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

  if (!SAFE_SHARE_CODE_RE.test(shareCode) || !SAFE_KEY_RE.test(folderId)) {
    res.status(400).json({ error: 'Invalid share code or folder ID' });
    return;
  }

  const verifiedFiles: ServerFolderShareFile[] = [];
  let totalBytes = 0;
  for (const item of rawFiles) {
    const key = typeof item?.storageKey === 'string' ? item.storageKey : '';
    const itemFileId = typeof item?.fileId === 'string' ? item.fileId : '';
    const name = typeof item?.name === 'string' ? sanitizeFilename(item.name) : '';
    if (!SAFE_KEY_RE.test(key)) continue;
    const resolved = await rehydrateOwnedFileMeta(req, user.uid, itemFileId, key);
    if (!resolved.meta) continue;
    const meta = resolved.meta;
    verifiedFiles.push({
      storageKey: key,
      name: name || meta.originalName,
      mimeType: meta.mimeType,
      category: meta.category,
      sizeBytes: meta.sizeBytes,
    });
    totalBytes += meta.sizeBytes;
  }

  const passwordHash = rawPassword ? await hashPassword(rawPassword) : null;
  const entry: ServerFolderShareMeta = {
    shareCode,
    folderId,
    ownerId: user.uid,
    ownerName: user.name || 'TeraDrive User',
    folderName,
    files: verifiedFiles,
    totalBytes,
    allowDownload,
    hasPassword: Boolean(passwordHash),
    passwordHash,
    expiresAt,
    isActive: true,
    viewCount: 0,
    downloadCount: 0,
    createdAt: new Date().toISOString(),
  };
  folderShareStore[shareCode] = entry;
  persistFolderShareMeta();
  res.status(201).json({
    shareCode,
    fileCount: verifiedFiles.length,
    totalBytes,
    hasPassword: entry.hasPassword,
  });
});

app.get('/api/folder-shares/stats', requireAuth, (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  const stats: Record<string, { viewCount: number; downloadCount: number }> = {};
  for (const [code, s] of Object.entries(folderShareStore)) {
    if (s.ownerId === uid) {
      stats[code] = { viewCount: s.viewCount, downloadCount: s.downloadCount };
    }
  }
  res.json({ stats });
});

app.patch('/api/folder-shares/:shareCode', requireAuth, async (req: AuthedRequest, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const uid = req.user?.uid;
  const share = folderShareStore[shareCode];
  if (!share) {
    res.status(404).json({ error: 'Folder share not found' });
    return;
  }
  if (share.ownerId !== uid) {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  if (typeof req.body?.isActive === 'boolean') share.isActive = req.body.isActive;
  if (typeof req.body?.allowDownload === 'boolean') share.allowDownload = req.body.allowDownload;
  if (req.body?.expiresAt === null || typeof req.body?.expiresAt === 'string') {
    share.expiresAt = req.body.expiresAt;
  }
  if (req.body?.clearPassword === true) {
    share.passwordHash = null;
    share.hasPassword = false;
  } else if (typeof req.body?.password === 'string' && req.body.password.trim()) {
    share.passwordHash = await hashPassword(req.body.password.trim());
    share.hasPassword = true;
  }
  persistFolderShareMeta();
  res.json({
    shareCode,
    isActive: share.isActive,
    allowDownload: share.allowDownload,
    hasPassword: share.hasPassword,
    expiresAt: share.expiresAt,
  });
});

app.delete('/api/folder-shares/:shareCode', requireAuth, (req: AuthedRequest, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const uid = req.user?.uid;
  const share = folderShareStore[shareCode];
  if (share && share.ownerId !== uid) {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  delete folderShareStore[shareCode];
  persistFolderShareMeta();
  res.json({ deleted: true });
});

app.get('/api/folder-shares/:shareCode/file/:storageKey/stream', async (req: Request, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const storageKey = String(req.params.storageKey || '');
  const share = folderShareStore[shareCode];
  if (!share || !share.isActive || isShareExpired(share)) {
    res.status(404).json({ error: 'Folder share unavailable' });
    return;
  }
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.scope !== 'share' || tokenPayload.shareCode !== shareCode) {
    res.status(403).json({ error: 'Valid share token required' });
    return;
  }
  const entry = share.files.find((f) => f.storageKey === storageKey);
  if (!entry) {
    res.status(404).json({ error: 'File not found in shared folder' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  await streamStoredBlob(
    req,
    res,
    storageKey,
    { mimeType: entry.mimeType, filename: entry.name, storageBackend: meta?.storageBackend },
    false
  );
});

app.get('/api/folder-shares/:shareCode/file/:storageKey/download', async (req: Request, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const storageKey = String(req.params.storageKey || '');
  const share = folderShareStore[shareCode];
  if (!share || !share.isActive || isShareExpired(share)) {
    res.status(404).json({ error: 'Folder share unavailable' });
    return;
  }
  if (!share.allowDownload) {
    res.status(403).json({ error: 'Downloading is disabled' });
    return;
  }
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.scope !== 'share' || tokenPayload.shareCode !== shareCode) {
    res.status(403).json({ error: 'Valid share token required' });
    return;
  }
  const entry = share.files.find((f) => f.storageKey === storageKey);
  if (!entry || !(await storedBlobExists(storageKey))) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  share.downloadCount += 1;
  persistFolderShareMeta();
  const meta = fileMetaStore[storageKey];
  await streamStoredBlob(
    req,
    res,
    storageKey,
    { mimeType: entry.mimeType, filename: entry.name, storageBackend: meta?.storageBackend },
    true
  );
});

app.get('/api/folder-shares/:shareCode/zip', async (req: Request, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const share = folderShareStore[shareCode];
  if (!share || !share.isActive || isShareExpired(share)) {
    res.status(404).json({ error: 'Folder share unavailable' });
    return;
  }
  if (!share.allowDownload) {
    res.status(403).json({ error: 'Downloading is disabled' });
    return;
  }
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.scope !== 'share' || tokenPayload.shareCode !== shareCode) {
    res.status(403).json({ error: 'Valid share token required' });
    return;
  }
  const usedNames = new Set<string>();
  const entries: { storageKey: string; name: string }[] = [];
  for (const f of share.files) {
    if (await storedBlobExists(f.storageKey)) {
      entries.push({ storageKey: f.storageKey, name: deduplicateZipName(f.name, usedNames) });
    }
  }
  if (entries.length === 0) {
    res.status(404).json({ error: 'Shared folder is empty' });
    return;
  }
  share.downloadCount += 1;
  persistFolderShareMeta();
  const zipName = `${sanitizeFilename(share.folderName)}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'none');
  res.setHeader('Cache-Control', 'private, no-store, no-transform');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${zipName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(zipName)}`
  );
  const archive = createZipArchive(5);
  archive.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  archive.pipe(res);
  for (const entry of entries) {
    await appendStoredBlobToArchive(archive, entry.storageKey, entry.name);
  }
  try {
    await archive.finalize();
  } catch {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  }
});

app.get('/api/shares/:shareCode/info', (req: Request, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  if (!SAFE_SHARE_CODE_RE.test(shareCode)) {
    res.status(400).json({ error: 'Invalid share code' });
    return;
  }
  const fileShare = shareMetaStore[shareCode];
  if (fileShare && fileShare.isActive) {
    const expired = isShareExpired(fileShare);
    if (!expired) {
      fileShare.viewCount += 1;
      persistShareMeta();
    }
    res.json({
      shareType: 'file',
      shareCode: fileShare.shareCode,
      fileName: fileShare.fileName,
      ownerName: fileShare.ownerName,
      mimeType: fileShare.mimeType,
      category: fileShare.category,
      sizeBytes: fileShare.sizeBytes,
      allowDownload: fileShare.allowDownload,
      hasPassword: fileShare.hasPassword,
      expiresAt: fileShare.expiresAt,
      expired,
      viewCount: fileShare.viewCount,
      downloadCount: fileShare.downloadCount,
      createdAt: fileShare.createdAt,
    });
    return;
  }

  const folderShare = folderShareStore[shareCode];
  if (folderShare && folderShare.isActive) {
    const expired = isShareExpired(folderShare);
    if (!expired) {
      folderShare.viewCount += 1;
      persistFolderShareMeta();
    }
    res.json({
      shareType: 'folder',
      shareCode: folderShare.shareCode,
      fileName: folderShare.folderName,
      ownerName: folderShare.ownerName,
      mimeType: 'application/x-folder',
      category: 'other',
      sizeBytes: folderShare.totalBytes,
      fileCount: folderShare.files.length,
      allowDownload: folderShare.allowDownload,
      hasPassword: folderShare.hasPassword,
      expiresAt: folderShare.expiresAt,
      expired,
      viewCount: folderShare.viewCount,
      downloadCount: folderShare.downloadCount,
      createdAt: folderShare.createdAt,
    });
    return;
  }

  res.status(404).json({ error: 'Share link not found or revoked' });
});

app.post('/api/shares/:shareCode/verify', async (req: Request, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const fileShare = shareMetaStore[shareCode];
  if (fileShare && fileShare.isActive && !isShareExpired(fileShare)) {
    if (fileShare.hasPassword) {
      const pw = typeof req.body?.password === 'string' ? req.body.password : '';
      const ok = await verifyPassword(pw, fileShare.passwordHash);
      if (!ok) {
        res.status(403).json({ error: 'Incorrect passcode' });
        return;
      }
    }
    const exp = Math.floor(Date.now() / 1000) + 60 * 30;
    const token = signStreamToken({
      scope: 'share',
      storageKey: fileShare.storageKey,
      shareCode: fileShare.shareCode,
      exp,
    });
    res.json({ token, expiresAt: exp * 1000 });
    return;
  }

  const folderShare = folderShareStore[shareCode];
  if (folderShare && folderShare.isActive && !isShareExpired(folderShare)) {
    if (folderShare.hasPassword) {
      const pw = typeof req.body?.password === 'string' ? req.body.password : '';
      const ok = await verifyPassword(pw, folderShare.passwordHash);
      if (!ok) {
        res.status(403).json({ error: 'Incorrect passcode' });
        return;
      }
    }
    const exp = Math.floor(Date.now() / 1000) + 60 * 30;
    const token = signStreamToken({
      scope: 'share',
      storageKey: folderShare.folderId,
      shareCode: folderShare.shareCode,
      exp,
    });
    res.json({ token, expiresAt: exp * 1000, files: folderShare.files });
    return;
  }

  res.status(404).json({ error: 'Share link unavailable or expired' });
});

app.get('/api/shares/:shareCode/stream', async (req: Request, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const share = shareMetaStore[shareCode];
  if (!share || !share.isActive || isShareExpired(share)) {
    res.status(404).json({ error: 'Share link unavailable' });
    return;
  }
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.scope !== 'share' || tokenPayload.shareCode !== shareCode) {
    res.status(403).json({ error: 'Valid share token required' });
    return;
  }
  const meta = fileMetaStore[share.storageKey];
  await streamStoredBlob(
    req,
    res,
    share.storageKey,
    { mimeType: share.mimeType, filename: share.fileName, storageBackend: meta?.storageBackend },
    false
  );
});

app.get('/api/shares/:shareCode/download', async (req: Request, res: Response) => {
  const shareCode = String(req.params.shareCode || '');
  const share = shareMetaStore[shareCode];
  if (!share || !share.isActive || isShareExpired(share)) {
    res.status(404).json({ error: 'Share link unavailable' });
    return;
  }
  if (!share.allowDownload) {
    res.status(403).json({ error: 'Downloading is disabled for this share link' });
    return;
  }
  const tokenPayload = verifyStreamToken(typeof req.query.token === 'string' ? req.query.token : undefined);
  if (!tokenPayload || tokenPayload.scope !== 'share' || tokenPayload.shareCode !== shareCode) {
    res.status(403).json({ error: 'Valid share token required' });
    return;
  }
  if (!(await storedBlobExists(share.storageKey))) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  share.downloadCount += 1;
  persistShareMeta();
  const meta = fileMetaStore[share.storageKey];
  monitoringEngine.recordEvent({
    ownerId: share.ownerId,
    source: 'share',
    operationType: 'download',
    dataSource: 'app_tracked',
    bytes: share.sizeBytes,
    success: true,
    statusCode: 200,
    storageKey: share.storageKey,
  });
  await streamStoredBlob(
    req,
    res,
    share.storageKey,
    { mimeType: share.mimeType, filename: share.fileName, storageBackend: meta?.storageBackend },
    true
  );
});

app.post('/api/shares/:shareCode/save-to-drive', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  const shareCode = String(req.params.shareCode || '');
  const share = shareMetaStore[shareCode];
  if (!uid || !share || !share.isActive || isShareExpired(share)) {
    res.status(404).json({ error: 'Share link unavailable' });
    return;
  }
  if (share.hasPassword) {
    const tokenPayload = verifyStreamToken(typeof req.body?.token === 'string' ? req.body.token : undefined);
    if (!tokenPayload || tokenPayload.scope !== 'share' || tokenPayload.shareCode !== shareCode) {
      res.status(403).json({ error: 'Unlock the share link before saving' });
      return;
    }
  }
  const saveUsage = getOwnerUsageStats(uid);
  if (saveUsage.usedBytes + share.sizeBytes > saveUsage.quotaBytes) {
    res.status(413).json({ error: 'Insufficient storage quota to save this file to your Drive.' });
    return;
  }
  const srcMeta = fileMetaStore[share.storageKey];
  const newKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
  let targetBackend: StorageBackend = srcMeta?.storageBackend || 'local';
  try {
    if (targetBackend === 'r2' && isR2Enabled()) {
      await copyR2Object(getR2BlobKey(share.storageKey), getR2BlobKey(newKey));
    } else {
      const srcPath = resolveBlobPath(share.storageKey);
      if (!srcPath || !fs.existsSync(srcPath)) {
        res.status(404).json({ error: 'Source file not found' });
        return;
      }
      if (isR2Enabled()) {
        await putObjectFromFile(getR2BlobKey(newKey), srcPath, share.mimeType);
        targetBackend = 'r2';
      } else {
        const destPath = resolveBlobPath(newKey);
        if (!destPath) {
          res.status(500).json({ error: 'Could not allocate storage key' });
          return;
        }
        fs.copyFileSync(srcPath, destPath);
        targetBackend = 'local';
      }
    }
  } catch {
    res.status(500).json({ error: 'Failed to save file to Drive' });
    return;
  }
  const newMeta: ServerFileMeta = {
    storageKey: newKey,
    ownerId: uid,
    originalName: share.fileName,
    mimeType: share.mimeType,
    category: share.category,
    sizeBytes: share.sizeBytes,
    storageBackend: targetBackend,
    createdAt: new Date().toISOString(),
  };
  fileMetaStore[newKey] = newMeta;
  persistFileMeta();
  res.status(201).json(newMeta);
});

// ---- 9. Public Pricing Plans & Payoza Payment Gateway Routes ----
app.get('/api/plans', (_req: Request, res: Response) => {
  res.json({
    plans: plansStore,
    freeQuotaBytes: getFreeStarterQuotaBytes(),
  });
});

app.get('/api/payments/config', requireAuth, async (req: AuthedRequest, res: Response) => {
  await hydratePayozaSettingsIfNeeded(req);
  const configured = isPayozaCheckoutConfigured(paymentSettingsStore);
  if (configured && paymentSettingsStore.payozaBaseUrl) {
    const warmUrl = normalizePayozaBaseUrl(paymentSettingsStore.payozaBaseUrl);
    assertSafeRemoteUrl(warmUrl)
      .then(() => fetch(warmUrl, { method: 'GET', signal: AbortSignal.timeout(40000) }))
      .catch(() => {});
  }
  res.json({
    payozaConfigured: configured,
    payozaWebhookReady: Boolean(paymentSettingsStore.payozaWebhookSecret),
    payozaWebsiteId: paymentSettingsStore.payozaWebsiteId,
    payozaBaseUrlConfigured: Boolean(paymentSettingsStore.payozaBaseUrl),
    instructionsBn: paymentSettingsStore.instructionsBn,
    instructionsEn: paymentSettingsStore.instructionsEn,
    storageBackend: toPublicStorageBackend(),
    presignSupported: isR2PresignedEnabled(),
  });
});

app.get('/api/payments/my-quota', requireAuth, (req: AuthedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const paidOrders = Object.values(payozaOrdersStore)
    .filter((o) => o.uid === uid && o.status === 'paid')
    .sort((a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime())
    .map((o) => {
      const paidAt = o.paidAt || o.createdAt;
      const expiresAt = getOrderEffectiveExpiryIso(o);
      return {
        orderId: o.orderId,
        planId: o.planId,
        billingCycle: o.billingCycle,
        quotaBytes: o.quotaBytes,
        amountBdt: o.amountBdt,
        amountUsd: o.amountUsd,
        currency: o.currency,
        transactionId: o.transactionId || '',
        invoiceNumber: o.invoiceNumber || formatInvoiceNumber(o.orderId, paidAt),
        paidAt,
        expiresAt,
        isActive: isOrderSubscriptionActive(o),
      };
    });
  const overrideVal = Number(userQuotasStore[uid] || 0);
  const subSummary = getSubscriptionSummary(uid);
  res.json({
    verifiedQuotaBytes: getServerVerifiedQuotaBytes(uid),
    effectiveQuotaBytes: getEffectiveOwnerQuotaBytes(uid),
    freePlanQuotaBytes: getFreeStarterQuotaBytes(),
    maxUploadBytes: getEffectiveMaxUploadBytes(uid),
    presignSupported: isR2PresignedEnabled(),
    hasManualOverride: Number.isFinite(overrideVal) && overrideVal > 0,
    activeSubscription: subSummary.activeSubscription,
    expiredSubscription: subSummary.expiredSubscription,
    paidOrders,
  });
});

app.get('/api/payments/orders/:orderId/invoice', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const orderId = String(req.params.orderId || '').trim();
  const order = payozaOrdersStore[orderId];
  if (!user || !order || (order.uid !== user.uid && !user.isAdmin)) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }
  if (order.status !== 'paid') {
    res.status(400).json({ error: 'Invoice is only available for paid orders' });
    return;
  }
  const paidAt = order.paidAt || order.createdAt;
  const expiresAt = getOrderEffectiveExpiryIso(order);
  const plan = plansStore.find((p) => p.id === order.planId);
  res.json({
    invoiceNumber: order.invoiceNumber || formatInvoiceNumber(order.orderId, paidAt),
    orderId: order.orderId,
    issuedAt: paidAt,
    paidAt,
    expiresAt,
    customerName: order.name,
    customerEmail: order.email,
    planId: order.planId,
    planName: plan?.nameEn || order.planId.toUpperCase(),
    billingCycle: order.billingCycle,
    quotaBytes: order.quotaBytes,
    quotaLabel: plan?.quotaLabelEn || formatQuotaGbLabel(order.quotaBytes),
    amountUsd: order.amountUsd,
    amountBdt: order.amountBdt,
    currency: order.currency,
    paymentMethod: 'Payoza Wallet (OTP Verified)',
    transactionId: order.transactionId || '',
    receiptNumber: order.receiptNumber || '',
    paymentId: order.paymentId || '',
    status: 'paid',
  });
});

app.post('/api/payments/payoza/create-checkout', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const planSpec = computeAuthoritativePlanOrder(
    String(req.body?.planId || ''),
    String(req.body?.billingCycle || 'monthly'),
    plansStore
  );
  if (!planSpec) {
    res.status(400).json({ error: 'Invalid plan or billing cycle' });
    return;
  }

  await hydratePayozaSettingsIfNeeded(req);
  const baseUrl = normalizePayozaBaseUrl(paymentSettingsStore.payozaBaseUrl);
  const websiteId = paymentSettingsStore.payozaWebsiteId.trim();
  if (!baseUrl || !websiteId) {
    res.status(503).json({
      error: 'PAYOZA_NOT_CONFIGURED',
      message: 'Payoza Website ID and Base URL are not configured yet. Set them in Admin Panel → Webhooks & Environment Secrets.',
    });
    return;
  }

  try {
    await assertSafeRemoteUrl(baseUrl);
  } catch {
    res.status(400).json({ error: 'Configured PAYOZA_BASE_URL is invalid or blocked' });
    return;
  }

  const rawCustomerEmail =
    typeof req.body?.customerEmail === 'string' && req.body.customerEmail.trim()
      ? req.body.customerEmail.trim().toLowerCase()
      : user.email.trim().toLowerCase();

  if (
    !rawCustomerEmail ||
    rawCustomerEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawCustomerEmail)
  ) {
    res.status(400).json({ error: 'Please enter a valid Payoza account email (Gmail)' });
    return;
  }

  const amountUsdStr = planSpec.amountUsd.toFixed(2);
  const serviceName = `TeraDrive ${planSpec.planName} (${planSpec.billingCycle})`;
  const orderId = `pz_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const endpoint = `${baseUrl}/api/v1/checkout/requests`;

  const reqHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (paymentSettingsStore.payozaApiKey) {
    reqHeaders['X-Payoza-Key'] = paymentSettingsStore.payozaApiKey;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);

  try {
    const gatewayResp = await fetch(endpoint, {
      method: 'POST',
      headers: reqHeaders,
      signal: controller.signal,
      body: JSON.stringify({
        websiteId,
        customerEmail: rawCustomerEmail,
        amountUsd: amountUsdStr,
        serviceName,
        orderId,
      }),
    });

    const rawText = await gatewayResp.text();
    let parsed: unknown = {};
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {
      parsed = {};
    }

    if (!gatewayResp.ok) {
      const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
      const rawErrMsg =
        (typeof errObj.error === 'string' && errObj.error) ||
        (typeof errObj.message === 'string' && errObj.message) ||
        `Payoza gateway returned HTTP ${gatewayResp.status}`;
      const friendlyMsg = /unknown or unauthorized website/i.test(rawErrMsg)
        ? `Payoza rejected Website ID "${websiteId}". Double-check PAYOZA_WEBSITE_ID in Admin Panel → Webhooks & Secrets.`
        : rawErrMsg;
      res.status(502).json({ error: friendlyMsg.slice(0, 240) });
      return;
    }

    const extracted = extractPayozaCheckoutResponse(parsed);
    if (!extracted.payozaRequestId && !extracted.checkoutUrl) {
      res.status(502).json({ error: 'Payoza gateway did not return a valid request ID' });
      return;
    }

    const nowMs = Date.now();
    const parsedOtpMs = extracted.otpExpiresAtUtc ? Date.parse(extracted.otpExpiresAtUtc) : NaN;
    const rawOtpSec = Number.isFinite(parsedOtpMs) ? Math.round((parsedOtpMs - nowMs) / 1000) : NaN;
    const otpDurationSeconds =
      Number.isFinite(rawOtpSec) && rawOtpSec >= 10 && rawOtpSec <= 120 ? rawOtpSec : 60;
    const effectiveOtpExpiresAtUtc =
      Number.isFinite(rawOtpSec) && rawOtpSec >= 10 && rawOtpSec <= 120
        ? extracted.otpExpiresAtUtc
        : new Date(nowMs + otpDurationSeconds * 1000).toISOString();

    const otpDashboardUrl = `${baseUrl}/dashboard?tab=otp-requests`;
    const order: PayozaOrderRecord = {
      orderId,
      uid: user.uid,
      email: user.email,
      name: user.name,
      planId: planSpec.planId,
      billingCycle: planSpec.billingCycle,
      quotaBytes: planSpec.quotaBytes,
      amountBdt: planSpec.amountBdt,
      amountUsd: planSpec.amountUsd,
      currency: 'USD',
      status: 'pending',
      payozaRequestId: extracted.payozaRequestId || undefined,
      checkoutUrl: extracted.checkoutUrl || undefined,
      expiresAtUtc: extracted.expiresAtUtc || undefined,
      otpExpiresAtUtc: effectiveOtpExpiresAtUtc,
      createdAt: new Date(nowMs).toISOString(),
    };
    payozaOrdersStore[orderId] = order;
    persistPayozaOrders();

    res.status(201).json({
      orderId,
      payozaRequestId: extracted.payozaRequestId || null,
      checkoutUrl: extracted.checkoutUrl || null,
      otpDashboardUrl,
      payozaStatus: extracted.status || 'awaiting_otp',
      expiresAtUtc: extracted.expiresAtUtc || null,
      otpExpiresAtUtc: effectiveOtpExpiresAtUtc,
      otpDurationSeconds,
      serverNowUtc: new Date(nowMs).toISOString(),
      status: order.status,
      planId: order.planId,
      billingCycle: order.billingCycle,
      serviceName,
      amountBdt: order.amountBdt,
      amountUsd: order.amountUsd,
      currency: order.currency,
    });
  } catch (err) {
    console.error('Payoza checkout error:', err);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    res.status(502).json({
      error: isTimeout
        ? 'Payoza gateway timed out while waking up. Please wait 5 seconds and click Pay again.'
        : 'Could not reach the Payoza API gateway. Verify PAYOZA_BASE_URL and network access.',
    });
  } finally {
    clearTimeout(timeout);
  }
});

app.post('/api/payments/payoza/verify-otp', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

  if (!orderId || !/^\d{6}$/.test(otp)) {
    res.status(400).json({ error: 'A valid orderId and 6-digit OTP are required' });
    return;
  }

  const order = payozaOrdersStore[orderId];
  if (!order || order.uid !== user.uid) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  if (order.status === 'paid') {
    res.json({
      success: true,
      verified: true,
      settled: true,
      orderId: order.orderId,
      transactionId: order.transactionId || '',
      receiptNumber: order.receiptNumber || '',
      verifiedQuotaBytes: getServerVerifiedQuotaBytes(user.uid),
    });
    return;
  }

  if (!order.payozaRequestId) {
    res.status(400).json({ error: 'Missing Payoza checkout request reference' });
    return;
  }

  const baseUrl = normalizePayozaBaseUrl(paymentSettingsStore.payozaBaseUrl);
  if (!baseUrl) {
    res.status(503).json({ error: 'PAYOZA_BASE_URL is not configured' });
    return;
  }

  try {
    await assertSafeRemoteUrl(baseUrl);
  } catch {
    res.status(400).json({ error: 'Configured PAYOZA_BASE_URL is invalid or blocked' });
    return;
  }

  const endpoint = `${baseUrl}/api/v1/checkout/requests/${encodeURIComponent(order.payozaRequestId)}/verify-otp`;
  const reqHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (paymentSettingsStore.payozaApiKey) {
    reqHeaders['X-Payoza-Key'] = paymentSettingsStore.payozaApiKey;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);

  try {
    const verifyResp = await fetch(endpoint, {
      method: 'POST',
      headers: reqHeaders,
      signal: controller.signal,
      body: JSON.stringify({ otp }),
    });

    const rawText = await verifyResp.text();
    let data: Record<string, unknown> = {};
    try {
      data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      data = {};
    }

    if (!verifyResp.ok) {
      const errMsg =
        (typeof data.error === 'string' && data.error) ||
        (typeof data.message === 'string' && data.message) ||
        `OTP verification failed (HTTP ${verifyResp.status})`;
      res.status(verifyResp.status >= 400 && verifyResp.status < 500 ? 400 : 502).json({
        success: false,
        error: errMsg.slice(0, 240),
      });
      return;
    }

    const settlement = (
      data.settlement && typeof data.settlement === 'object' ? data.settlement : {}
    ) as Record<string, unknown>;
    const reqInfo = (
      data.request && typeof data.request === 'object' ? data.request : {}
    ) as Record<string, unknown>;

    const settled = Boolean(data.settled === true || settlement.settled === true || reqInfo.status === 'settled');
    if (!settled) {
      const settleErr =
        (typeof settlement.error === 'string' && settlement.error) ||
        (typeof data.error === 'string' && data.error) ||
        'Payoza wallet could not be charged. Check your balance and request a fresh OTP.';
      res.status(402).json({
        success: false,
        verified: Boolean(data.verified),
        settled: false,
        error: settleErr.slice(0, 240),
      });
      return;
    }

    const paymentId =
      (typeof settlement.paymentId === 'string' && settlement.paymentId) ||
      (typeof reqInfo.paymentId === 'string' && reqInfo.paymentId) ||
      '';
    const transactionId =
      (typeof settlement.transactionId === 'string' && settlement.transactionId) ||
      (typeof reqInfo.transactionId === 'string' && reqInfo.transactionId) ||
      '';
    const receiptNumber =
      (typeof settlement.receiptNumber === 'string' && settlement.receiptNumber) ||
      (typeof reqInfo.receiptNumber === 'string' && reqInfo.receiptNumber) ||
      '';

    const nowIso = new Date().toISOString();
    order.status = 'paid';
    order.paidAt = nowIso;
    order.subscriptionExpiresAt = computeSubscriptionExpiryIso(nowIso, order.billingCycle);
    order.invoiceNumber = order.invoiceNumber || formatInvoiceNumber(order.orderId, nowIso);
    order.webhookEvent = 'otp.settled';
    if (paymentId) order.paymentId = paymentId.slice(0, 128);
    if (transactionId) order.transactionId = transactionId.slice(0, 128);
    if (receiptNumber) order.receiptNumber = receiptNumber.slice(0, 128);
    persistPayozaOrders();

    recordAudit(
      user.email,
      'payoza_otp_settled',
      order.orderId,
      `Activated ${order.planId} (${order.quotaBytes} bytes, expires ${order.subscriptionExpiresAt}) via Payoza OTP${transactionId ? ` · Trx ${transactionId}` : ''}`
    );

    res.json({
      success: true,
      verified: true,
      settled: true,
      orderId: order.orderId,
      invoiceNumber: order.invoiceNumber,
      subscriptionExpiresAt: order.subscriptionExpiresAt,
      paymentId: order.paymentId || '',
      transactionId: order.transactionId || '',
      receiptNumber: order.receiptNumber || '',
      verifiedQuotaBytes: getServerVerifiedQuotaBytes(user.uid),
    });
  } catch (err) {
    console.error('Payoza verify-otp error:', err);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    res.status(502).json({
      success: false,
      error: isTimeout
        ? 'Payoza verification timed out. Please try verifying again.'
        : 'Could not reach Payoza to verify OTP. Please try again.',
    });
  } finally {
    clearTimeout(timeout);
  }
});

app.get('/api/payments/payoza/status', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const orderId = typeof req.query.orderId === 'string' ? req.query.orderId.trim() : '';
  if (!user || !orderId) {
    res.status(400).json({ error: 'orderId is required' });
    return;
  }
  const order = payozaOrdersStore[orderId];
  if (!order || order.uid !== user.uid) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({
    orderId: order.orderId,
    status: order.status,
    planId: order.planId,
    billingCycle: order.billingCycle,
    quotaBytes: order.quotaBytes,
    transactionId: order.transactionId || '',
    receiptNumber: order.receiptNumber || '',
    paidAt: order.paidAt || null,
    verifiedQuotaBytes: getServerVerifiedQuotaBytes(user.uid),
  });
});

app.post('/api/payments/payoza/webhook', (req: RawBodyRequest, res: Response) => {
  const secret = paymentSettingsStore.payozaWebhookSecret;
  if (!secret) {
    res.status(503).json({ error: 'PAYOZA_WEBHOOK_SECRET is not configured on the server' });
    return;
  }

  const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf-8');
  const sigHeader = String(
    req.headers['x-payoza-signature'] ||
      req.headers['payoza-signature'] ||
      req.headers['x-webhook-signature'] ||
      req.headers['x-signature'] ||
      ''
  );
  const timestampHeader = typeof req.headers['x-payoza-timestamp'] === 'string'
    ? req.headers['x-payoza-timestamp']
    : undefined;

  if (!verifyPayozaWebhookSignature(rawBody, sigHeader, secret, timestampHeader)) {
    res.status(401).json({ error: 'Invalid or missing Payoza webhook signature' });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const eventHeader = typeof req.headers['x-payoza-event'] === 'string'
    ? req.headers['x-payoza-event'].trim().toLowerCase()
    : '';
  const rawEvent = (eventHeader || String(body.event || body.type || '')).trim().toLowerCase();

  if (rawEvent === 'payment.test') {
    res.status(200).json({ ok: true, received: 'test' });
    return;
  }

  const data = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;
  const meta = (
    (data.metadata && typeof data.metadata === 'object' ? data.metadata : null) ||
    (body.metadata && typeof body.metadata === 'object' ? body.metadata : {})
  ) as Record<string, unknown>;

  if (
    paymentSettingsStore.payozaWebsiteId &&
    typeof data.websiteId === 'string' &&
    data.websiteId.trim() &&
    data.websiteId.trim() !== paymentSettingsStore.payozaWebsiteId.trim()
  ) {
    res.status(400).json({ error: 'Webhook websiteId mismatch' });
    return;
  }

  const incomingPaymentId =
    (typeof data.paymentId === 'string' && data.paymentId.trim()) ||
    (typeof body.paymentId === 'string' && body.paymentId.trim()) ||
    '';

  if (incomingPaymentId) {
    const alreadyByPayment = Object.values(payozaOrdersStore).find(
      (o) => o.paymentId === incomingPaymentId && o.status === 'paid'
    );
    if (alreadyByPayment) {
      res.status(200).json({
        received: true,
        activated: true,
        idempotent: true,
        orderId: alreadyByPayment.orderId,
      });
      return;
    }
  }

  const orderIdCandidates = [
    meta.orderId,
    meta.order_id,
    data.orderId,
    data.order_id,
    data.externalId,
    data.external_id,
    data.reference,
    body.orderId,
    body.order_id,
    body.externalId,
    body.external_id,
    body.reference,
  ];
  const reqIdCandidates = [
    data.requestId,
    data.request_id,
    data.checkoutId,
    data.checkout_id,
    data.id,
    body.requestId,
    body.request_id,
    body.checkoutId,
    body.checkout_id,
  ];

  let order: PayozaOrderRecord | undefined;
  for (const cand of orderIdCandidates) {
    if (typeof cand === 'string' && payozaOrdersStore[cand.trim()]) {
      order = payozaOrdersStore[cand.trim()];
      break;
    }
  }
  if (!order) {
    for (const cand of reqIdCandidates) {
      if (typeof cand === 'string' && cand.trim()) {
        const needle = cand.trim();
        order = Object.values(payozaOrdersStore).find((o) => o.payozaRequestId === needle);
        if (order) break;
      }
    }
  }

  if (!order) {
    res.status(200).json({ received: true, activated: false, reason: 'order_not_found' });
    return;
  }

  const rawStatus = String(data.status || body.status || '').trim().toLowerCase();
  const isPaid = PAID_WEBHOOK_STATES.has(rawStatus) || PAID_WEBHOOK_STATES.has(rawEvent);
  const isFailed = FAILED_WEBHOOK_STATES.has(rawStatus) || FAILED_WEBHOOK_STATES.has(rawEvent);

  if (order.status === 'paid') {
    res.status(200).json({ received: true, activated: true, idempotent: true, orderId: order.orderId });
    return;
  }

  if (isPaid) {
    const paidUsdRaw = data.amountUsd ?? body.amountUsd ?? data.amount ?? body.amount;
    if (paidUsdRaw !== undefined && paidUsdRaw !== null && paidUsdRaw !== '') {
      const paidUsd = Number(paidUsdRaw);
      if (Number.isFinite(paidUsd) && paidUsd < order.amountUsd - 0.01) {
        recordAudit(
          'payoza-webhook',
          'payoza_amount_mismatch',
          order.orderId,
          `Expected ${order.amountUsd} USD, received ${paidUsd}`
        );
        res.status(400).json({ error: 'Paid amount is less than expected order total' });
        return;
      }
    }

    const txId =
      (typeof data.transactionId === 'string' && data.transactionId) ||
      (typeof data.transaction_id === 'string' && data.transaction_id) ||
      (typeof body.transactionId === 'string' && body.transactionId) ||
      (typeof body.transaction_id === 'string' && body.transaction_id) ||
      '';
    const receiptNo =
      (typeof data.receiptNumber === 'string' && data.receiptNumber) ||
      (typeof body.receiptNumber === 'string' && body.receiptNumber) ||
      '';

    const paidIso = new Date().toISOString();
    order.status = 'paid';
    order.paidAt = paidIso;
    order.subscriptionExpiresAt = computeSubscriptionExpiryIso(paidIso, order.billingCycle);
    order.invoiceNumber = order.invoiceNumber || formatInvoiceNumber(order.orderId, paidIso);
    order.webhookEvent = (rawEvent || rawStatus || 'payment.succeeded').slice(0, 80);
    if (incomingPaymentId) order.paymentId = incomingPaymentId.slice(0, 128);
    if (txId) order.transactionId = txId.slice(0, 128);
    if (receiptNo) order.receiptNumber = receiptNo.slice(0, 128);
    persistPayozaOrders();

    recordAudit(
      'payoza-webhook',
      'payoza_webhook_paid',
      order.orderId,
      `Activated ${order.planId} (${order.quotaBytes} bytes, expires ${order.subscriptionExpiresAt}) for ${order.email}${txId ? ` · Trx ${txId}` : ''}`
    );
    res.status(200).json({ received: true, activated: true, orderId: order.orderId });
    return;
  }

  if (isFailed) {
    order.status = 'failed';
    order.webhookEvent = (rawEvent || rawStatus || 'failed').slice(0, 80);
    persistPayozaOrders();
    res.status(200).json({ received: true, activated: false, orderId: order.orderId, status: 'failed' });
    return;
  }

  res.status(200).json({ received: true, activated: false, orderId: order.orderId });
});

// ---- 10. Secured Admin Panel Routes ----
app.get('/api/admin/status', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const admin = Boolean(user && user.isAdmin);
  if (!admin) {
    res.json({ isAdmin: false });
    return;
  }
  const passcodeRequired = Boolean(getConfiguredAdminPasscode());
  const headerToken = typeof req.headers['x-admin-session'] === 'string'
    ? req.headers['x-admin-session'].trim()
    : '';
  const unlocked = !passcodeRequired || verifyAdminSessionToken(headerToken, user!.uid);
  res.json({
    isAdmin: true,
    passcodeRequired,
    unlocked,
    storageBackend: getActiveStorageBackend(),
    r2: getR2Status(),
    payozaConfigured: isPayozaCheckoutConfigured(paymentSettingsStore),
    payozaWebhookSecretSet: Boolean(paymentSettingsStore.payozaWebhookSecret),
  });
});

app.post('/api/admin/unlock', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  if (!user || !user.isAdmin) {
    res.status(403).json({ error: 'Admin access denied' });
    return;
  }
  const configured = getConfiguredAdminPasscode();
  if (!configured) {
    // Fail closed in production: an unset passcode must never grant admin access
    // (otherwise a bare admin-session token could unlock the console).
    if (process.env.NODE_ENV === 'production') {
      console.error('Admin unlock refused: ADMIN_PASSCODE is not configured in production.');
      res.status(503).json({ error: 'Admin access is not configured on this server.' });
      return;
    }
    res.json({ unlocked: true, adminSessionToken: signAdminSessionToken(user) });
    return;
  }
  const input = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
  if (!input || !safeCompareSecret(input, configured)) {
    recordAudit(user.email, 'admin_unlock_failed', 'admin_panel', 'Invalid passcode attempt');
    res.status(403).json({ error: 'Invalid admin passcode' });
    return;
  }
  recordAudit(user.email, 'admin_unlocked', 'admin_panel', 'Admin session unlocked');
  res.json({ unlocked: true, adminSessionToken: signAdminSessionToken(user) });
});

app.get('/api/admin/overview', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const allMetas = Object.values(fileMetaStore);
  let totalBytes = 0;
  let r2Files = 0;
  let localFiles = 0;
  let apiFiles = 0;
  for (const m of allMetas) {
    totalBytes += m.sizeBytes || 0;
    if ((m.storageBackend || 'local') === 'r2') r2Files += 1;
    else localFiles += 1;
    if (m.source === 'api') apiFiles += 1;
  }
  const activeFileShares = Object.values(shareMetaStore).filter((s) => s.isActive && !isShareExpired(s)).length;
  const activeFolderShares = Object.values(folderShareStore).filter((s) => s.isActive && !isShareExpired(s)).length;
  const allOrders = Object.values(payozaOrdersStore);
  const paidOrders = allOrders.filter((o) => o.status === 'paid').length;
  const activeApiKeys = Object.values(apiKeysStore).filter((k) => k.isActive).length;

  res.json({
    storageBackend: getActiveStorageBackend(),
    r2: getR2Status(),
    passcodeConfigured: Boolean(getConfiguredAdminPasscode()),
    payozaConfigured: isPayozaCheckoutConfigured(paymentSettingsStore),
    payozaWebhookSecretSet: Boolean(paymentSettingsStore.payozaWebhookSecret),
    payozaWebsiteId: paymentSettingsStore.payozaWebsiteId,
    payozaBaseUrl: paymentSettingsStore.payozaBaseUrl,
    stats: {
      totalFiles: allMetas.length,
      r2Files,
      localFiles,
      apiFiles,
      activeApiKeys,
      totalBytes,
      activeFileShares,
      activeFolderShares,
      collaborators: Object.keys(collabStore).length,
      payozaOrders: allOrders.length,
      payozaPaidOrders: paidOrders,
    },
    recentAudit: auditLogStore.slice(0, 12),
  });
});

app.post('/api/admin/user-quota', requireAdmin, (req: AuthedRequest, res: Response) => {
  const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
  const quotaBytes = Number(req.body?.quotaBytes);
  const minBytes = 100 * 1024 * 1024;
  const maxBytes = 10 * 1024 * 1024 * 1024 * 1024;
  if (!uid || !Number.isFinite(quotaBytes) || quotaBytes < minBytes || quotaBytes > maxBytes) {
    res.status(400).json({ error: 'Valid uid and quotaBytes (100 MB - 10 TB) required' });
    return;
  }
  userQuotasStore[uid] = Math.floor(quotaBytes);
  persistUserQuotas();
  recordAudit(
    req.user!.email,
    'user_quota_updated',
    uid,
    `Updated quota override to ${userQuotasStore[uid]} bytes`
  );
  res.json({ ok: true, uid, quotaBytes: userQuotasStore[uid] });
});

// Removes every stored object and database row owned by the given user
// (blobs, file metadata, shares, collaborators and the quota override).
// The login account itself is left untouched — callers delete it separately.
// Returns the number of files that were removed.
async function purgeUserOwnedData(uid: string, targetEmail: string): Promise<number> {
  const ownedKeys = Object.values(fileMetaStore)
    .filter((m) => m.ownerId === uid)
    .map((m) => m.storageKey);
  for (const key of ownedKeys) {
    const meta = fileMetaStore[key];
    if (!meta) continue;
    await deleteStoredBlob(key, meta);
    delete fileMetaStore[key];
  }
  if (ownedKeys.length) persistFileMeta();

  let sharesChanged = false;
  for (const [code, share] of Object.entries(shareMetaStore)) {
    if (share.ownerId === uid) {
      delete shareMetaStore[code];
      sharesChanged = true;
    }
  }
  if (sharesChanged) persistShareMeta();

  let folderSharesChanged = false;
  for (const [code, share] of Object.entries(folderShareStore)) {
    if (share.ownerId === uid) {
      delete folderShareStore[code];
      folderSharesChanged = true;
    }
  }
  if (folderSharesChanged) persistFolderShareMeta();

  let collabsChanged = false;
  for (const [id, collab] of Object.entries(collabStore)) {
    if (collab.ownerId === uid) {
      delete collabStore[id];
      collabsChanged = true;
    }
  }
  if (collabsChanged) persistCollabs();

  if (uid in userQuotasStore) {
    delete userQuotasStore[uid];
    persistUserQuotas();
  }

  for (const table of ['files', 'folders', 'shareLinks', 'folderShares', 'upgradeRequests']) {
    await supabaseAdminRest(`${table}?ownerId=eq.${pgEqFilter(uid)}`, { method: 'DELETE' });
  }
  if (targetEmail) {
    await supabaseAdminRest(`collaborators?targetEmail=ilike.${pgEqFilter(targetEmail)}`, {
      method: 'DELETE',
    });
  }
  await supabaseAdminRest(`userProfiles?uid=eq.${pgEqFilter(uid)}`, { method: 'DELETE' });

  return ownedKeys.length;
}

// Permanently deletes a user: their login account, stored files, shares and
// database rows. Admin-only. The admin's own account cannot be deleted.
app.post('/api/admin/users/:uid/delete', requireAdmin, async (req: AuthedRequest, res: Response) => {
  const uid = String(req.params.uid || '').trim();
  if (!uid) {
    res.status(400).json({ error: 'Valid uid required' });
    return;
  }
  if (uid === req.user!.uid) {
    res.status(400).json({ error: 'You cannot delete your own account' });
    return;
  }
  // Deleting the login account needs the privileged key; fail fast rather than
  // half-deleting local data and leaving the account behind.
  if (!isSupabaseAdminConfigured()) {
    res.status(500).json({
      error: 'User deletion requires the SUPABASE_SERVICE_ROLE_KEY environment variable.',
    });
    return;
  }
  const targetEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';

  const filesRemoved = await purgeUserOwnedData(uid, targetEmail);

  // 5. Delete the login account.
  const authDeleted = await deleteSupabaseAuthUser(uid);
  if (!authDeleted) {
    recordAudit(
      req.user!.email,
      'user_delete_failed',
      uid,
      `Failed to remove auth account for ${targetEmail || uid}`
    );
    res.status(502).json({
      error: 'Could not remove the login account. Check SUPABASE_SERVICE_ROLE_KEY and try again.',
      authDeleted: false,
    });
    return;
  }

  recordAudit(
    req.user!.email,
    'user_deleted',
    uid,
    `Deleted user ${targetEmail || uid} (${filesRemoved} files)`
  );
  res.json({ deleted: true, authDeleted: true, filesRemoved });
});

// Self-service account deletion: a signed-in user permanently removes their own
// login account, stored files, shares and database rows.
app.post('/api/account/delete', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user!.uid;
  if (!isSupabaseAdminConfigured()) {
    res.status(500).json({
      error: 'Account deletion requires the SUPABASE_SERVICE_ROLE_KEY environment variable.',
    });
    return;
  }

  const filesRemoved = await purgeUserOwnedData(uid, req.user!.email || '');

  const authDeleted = await deleteSupabaseAuthUser(uid);
  if (!authDeleted) {
    recordAudit(
      req.user!.email,
      'account_delete_failed',
      uid,
      'Failed to remove auth account (self-service)'
    );
    res.status(502).json({
      error: 'Could not remove the login account. Check SUPABASE_SERVICE_ROLE_KEY and try again.',
      authDeleted: false,
    });
    return;
  }

  recordAudit(
    req.user!.email,
    'account_deleted',
    uid,
    `Self-service account deletion (${filesRemoved} files)`
  );
  res.json({ deleted: true, authDeleted: true, filesRemoved });
});

app.get('/api/admin/plans', requireAdmin, (_req: AuthedRequest, res: Response) => {
  res.json({ plans: plansStore });
});

app.put('/api/admin/plans', requireAdmin, (req: AuthedRequest, res: Response) => {
  const check = sanitizeStoragePlans(req.body?.plans);
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }
  plansStore = check.plans;
  persistPlans();
  const summary = plansStore
    .map((p) => `${p.nameEn}(${p.quotaLabelEn}:$${p.monthlyUsd}/mo)`)
    .join(', ');
  recordAudit(req.user!.email, 'plans_updated', 'storage_pricing_plans', summary.slice(0, 400));
  res.json({ plans: plansStore });
});

app.post('/api/admin/plans/reset', requireAdmin, (req: AuthedRequest, res: Response) => {
  plansStore = DEFAULT_SERVER_PLANS.map((p) => ({ ...p }));
  persistPlans();
  recordAudit(req.user!.email, 'plans_reset', 'storage_pricing_plans', 'Reset storage & pricing list to defaults');
  res.json({ plans: plansStore });
});

app.get('/api/admin/payoza-orders', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const items = Object.values(payozaOrdersStore)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 200);
  res.json({ items });
});

app.get('/api/admin/files', requireAdmin, (req: AuthedRequest, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const list = Object.values(fileMetaStore)
    .filter((m) => {
      if (!q) return true;
      return (
        m.originalName.toLowerCase().includes(q) ||
        m.ownerId.toLowerCase().includes(q) ||
        m.storageKey.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 200);
  res.json({ items: list });
});

app.delete('/api/admin/files/:storageKey', requireAdmin, async (req: AuthedRequest, res: Response) => {
  const storageKey = String(req.params.storageKey || '');
  if (!SAFE_KEY_RE.test(storageKey)) {
    res.status(400).json({ error: 'Invalid file key' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  if (!meta) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  await deleteStoredBlob(storageKey, meta);
  delete fileMetaStore[storageKey];
  persistFileMeta();

  let sharesChanged = false;
  for (const [code, share] of Object.entries(shareMetaStore)) {
    if (share.storageKey === storageKey) {
      delete shareMetaStore[code];
      sharesChanged = true;
    }
  }
  if (sharesChanged) persistShareMeta();

  recordAudit(
    req.user!.email,
    'file_deleted',
    storageKey,
    `Deleted "${meta.originalName}" (${meta.sizeBytes} bytes, owner ${meta.ownerId})`
  );
  res.json({ deleted: true });
});

app.get('/api/admin/settings', requireAdmin, async (req: AuthedRequest, res: Response) => {
  await hydratePayozaSettingsIfNeeded(req);
  res.json({
    payoza: {
      webhookSecretSet: Boolean(paymentSettingsStore.payozaWebhookSecret),
      apiKeySet: Boolean(paymentSettingsStore.payozaApiKey),
      websiteId: paymentSettingsStore.payozaWebsiteId,
      baseUrl: paymentSettingsStore.payozaBaseUrl,
      webhookUrl: resolvePayozaWebhookUrl(req),
      instructionsBn: paymentSettingsStore.instructionsBn,
      instructionsEn: paymentSettingsStore.instructionsEn,
    },
    r2: getR2Status(),
    passcodeConfigured: Boolean(getConfiguredAdminPasscode()),
    adminRole: 'admin',
  });
});

app.put('/api/admin/settings', requireAdmin, async (req: AuthedRequest, res: Response) => {
  const websiteId = typeof req.body?.payozaWebsiteId === 'string'
    ? req.body.payozaWebsiteId.trim().slice(0, 128)
    : paymentSettingsStore.payozaWebsiteId;

  const rawBaseUrl = typeof req.body?.payozaBaseUrl === 'string'
    ? normalizePayozaBaseUrl(req.body.payozaBaseUrl).slice(0, 500)
    : paymentSettingsStore.payozaBaseUrl;

  if (rawBaseUrl) {
    try {
      await assertSafeRemoteUrl(rawBaseUrl);
    } catch {
      res.status(400).json({
        error: 'PAYOZA_BASE_URL must be a valid public http:// or https:// URL',
      });
      return;
    }
  }

  let nextWebhookSecret = paymentSettingsStore.payozaWebhookSecret;
  if (req.body?.clearWebhookSecret === true) {
    nextWebhookSecret = '';
  } else if (typeof req.body?.payozaWebhookSecret === 'string' && req.body.payozaWebhookSecret.trim()) {
    nextWebhookSecret = req.body.payozaWebhookSecret.trim().slice(0, 512);
  }

  let nextApiKey = paymentSettingsStore.payozaApiKey;
  if (req.body?.clearApiKey === true) {
    nextApiKey = '';
  } else if (typeof req.body?.payozaApiKey === 'string' && req.body.payozaApiKey.trim()) {
    nextApiKey = req.body.payozaApiKey.trim().slice(0, 512);
  }

  const instructionsBn = typeof req.body?.instructionsBn === 'string'
    ? req.body.instructionsBn.trim().slice(0, 600)
    : paymentSettingsStore.instructionsBn;
  const instructionsEn = typeof req.body?.instructionsEn === 'string'
    ? req.body.instructionsEn.trim().slice(0, 600)
    : paymentSettingsStore.instructionsEn;

  paymentSettingsStore = {
    payozaWebhookSecret: nextWebhookSecret,
    payozaApiKey: nextApiKey,
    payozaWebsiteId: websiteId,
    payozaBaseUrl: rawBaseUrl,
    instructionsBn,
    instructionsEn,
  };
  persistSettings();

  recordAudit(
    req.user!.email,
    'payoza_settings_updated',
    'payoza_env_secrets',
    `Website ID: ${websiteId || 'unset'} · Base URL: ${rawBaseUrl || 'unset'} · Secret: ${nextWebhookSecret ? 'set' : 'unset'} · API Key: ${nextApiKey ? 'set' : 'unset'}`
  );

  res.json({
    payoza: {
      webhookSecretSet: Boolean(paymentSettingsStore.payozaWebhookSecret),
      apiKeySet: Boolean(paymentSettingsStore.payozaApiKey),
      websiteId: paymentSettingsStore.payozaWebsiteId,
      baseUrl: paymentSettingsStore.payozaBaseUrl,
      webhookUrl: resolvePayozaWebhookUrl(req),
      instructionsBn: paymentSettingsStore.instructionsBn,
      instructionsEn: paymentSettingsStore.instructionsEn,
    },
  });
});

app.get('/api/admin/audit', requireAdmin, (_req: AuthedRequest, res: Response) => {
  res.json({ items: auditLogStore });
});

app.post('/api/admin/audit', requireAdmin, (req: AuthedRequest, res: Response) => {
  const action = String(req.body?.action || '').trim();
  const target = String(req.body?.target || '').trim();
  const details = String(req.body?.details || '').trim();
  if (!action) {
    res.status(400).json({ error: 'Action is required' });
    return;
  }
  const entry = recordAudit(req.user!.email, action, target || 'system', details);
  res.status(201).json({ entry });
});

app.get('/api/admin/support', requireAdmin, (_req: AuthedRequest, res: Response) => {
  res.json({ items: supportTicketsStore.slice(0, 150) });
});

app.patch('/api/admin/support/:ticketId', requireAdmin, (req: AuthedRequest, res: Response) => {
  const ticketId = String(req.params.ticketId || '').trim();
  const ticket = supportTicketsStore.find((t) => t.id === ticketId);
  if (!ticket) {
    res.status(404).json({ error: 'Support ticket not found' });
    return;
  }
  const rawStatus = req.body?.status;
  if (rawStatus === 'open' || rawStatus === 'in_progress' || rawStatus === 'resolved') {
    ticket.status = rawStatus;
  }
  if (typeof req.body?.adminNote === 'string') {
    ticket.adminNote = req.body.adminNote.trim().slice(0, 500);
  }
  ticket.updatedAt = new Date().toISOString();
  persistSupportTickets();
  recordAudit(
    req.user!.email,
    'support_ticket_updated',
    ticket.id,
    `Marked "${ticket.subject}" as ${ticket.status}`
  );
  res.json({ ticket });
});

// ---- 11. Developer Console (API Key Management, protected by Supabase Auth) ----
function formatApiFileResponse(meta: ServerFileMeta, origin: string) {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24; // 24 hours signed media token
  const token = signStreamToken({ scope: 'api', storageKey: meta.storageKey, uid: meta.ownerId, exp });
  const encodedKey = encodeURIComponent(meta.storageKey);
  const streamUrl = `${origin}/api/v1/files/${encodedKey}/stream?token=${encodeURIComponent(token)}`;
  const downloadUrl = `${origin}/api/v1/files/${encodedKey}/download?token=${encodeURIComponent(token)}`;
  const cdnUrl = meta.publicAccess ? `${origin}/api/cdn/${encodedKey}` : null;
  return {
    id: meta.storageKey,
    name: meta.originalName,
    mimeType: meta.mimeType,
    category: meta.category,
    sizeBytes: meta.sizeBytes,
    storageBackend: toPublicStorageBackend(meta.storageBackend || 'local'),
    folder: meta.folderTag || 'default',
    publicAccess: Boolean(meta.publicAccess),
    streamUrl,
    downloadUrl,
    cdnUrl,
    createdAt: meta.createdAt,
  };
}

app.get('/api/developer/keys', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const origin = resolvePublicAppOrigin(req);
  const keys = Object.values(apiKeysStore)
    .filter((k) => k.ownerId === user.uid)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(toPublicApiKeySummary);

  const apiFiles = Object.values(fileMetaStore)
    .filter((m) => m.ownerId === user.uid && m.source === 'api')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 100)
    .map((m) => formatApiFileResponse(m, origin));

  const stats = getOwnerUsageStats(user.uid);
  res.json({
    keys,
    apiFiles,
    stats: {
      ...stats,
      storageBackend: toPublicStorageBackend(),
      baseUrl: origin,
    },
  });
});

app.post('/api/developer/sync-quota', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  res.json({ ok: true, stats: getOwnerUsageStats(user.uid) });
});

app.post('/api/developer/keys', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const existingKeys = Object.values(apiKeysStore).filter((k) => k.ownerId === user.uid);
  if (existingKeys.length >= 12) {
    res.status(400).json({ error: 'Maximum 12 API keys per account allowed' });
    return;
  }
  const name = sanitizeFilename(String(req.body?.name || 'External Website Key')).slice(0, 60);
  const scopes = normalizeScopes(req.body?.scopes);
  const allowedOrigins = sanitizeAllowedOrigins(req.body?.allowedOrigins);

  const { rawKey, keyPrefix, keyHash } = generateApiKeyPair();
  const keyId = `ak_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  const record: ApiKeyRecord = {
    keyId,
    ownerId: user.uid,
    ownerEmail: user.email,
    name: name || 'External Website Key',
    keyPrefix,
    keyHash,
    scopes,
    allowedOrigins,
    isActive: true,
    requestCount: 0,
    uploadBytes: 0,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  apiKeysStore[keyId] = record;
  persistApiKeys();

  res.status(201).json({
    key: toPublicApiKeySummary(record),
    rawKey,
  });
});

app.patch('/api/developer/keys/:keyId', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const keyId = String(req.params.keyId || '');
  const record = apiKeysStore[keyId];
  if (!user || !record || record.ownerId !== user.uid) {
    res.status(404).json({ error: 'API key not found' });
    return;
  }
  if (typeof req.body?.isActive === 'boolean') {
    record.isActive = req.body.isActive;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    record.name = sanitizeFilename(req.body.name).slice(0, 60);
  }
  if (Array.isArray(req.body?.scopes)) {
    record.scopes = normalizeScopes(req.body.scopes);
  }
  if (req.body?.allowedOrigins !== undefined) {
    record.allowedOrigins = sanitizeAllowedOrigins(req.body.allowedOrigins);
  }
  persistApiKeys();
  res.json({ key: toPublicApiKeySummary(record) });
});

app.delete('/api/developer/keys/:keyId', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const keyId = String(req.params.keyId || '');
  const record = apiKeysStore[keyId];
  if (!user || !record || record.ownerId !== user.uid) {
    res.status(404).json({ error: 'API key not found' });
    return;
  }
  delete apiKeysStore[keyId];
  persistApiKeys();
  res.json({ deleted: true });
});

app.delete('/api/developer/files/:storageKey', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user;
  const storageKey = String(req.params.storageKey || '');
  if (!user || !SAFE_KEY_RE.test(storageKey)) {
    res.status(400).json({ error: 'Invalid file ID' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  if (!meta || meta.ownerId !== user.uid || meta.source !== 'api') {
    res.status(404).json({ error: 'API file not found' });
    return;
  }
  await deleteStoredBlob(storageKey, meta);
  delete fileMetaStore[storageKey];
  persistFileMeta();
  res.json({ deleted: true });
});

// ---- 12. External Website Storage REST API (/api/v1/*) & Public CDN (/api/cdn/*) ----
const apiV1RateLimit = createSimpleRateLimiter(120, 60_000); // 120 req/min per key/IP
let lastApiPersistAt = 0;

function persistApiKeysThrottled(): void {
  const now = Date.now();
  if (now - lastApiPersistAt > 5000) {
    lastApiPersistAt = now;
    persistApiKeys();
  }
}

function extractRawApiKey(req: Request): string {
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const candidate = authHeader.slice(7).trim();
    if (candidate.startsWith('td_live_')) return candidate;
  }
  return '';
}

interface ApiAuthedRequest extends Request {
  apiKeyRecord?: ApiKeyRecord;
}

// Scoped non-credentialed CORS ONLY for /api/v1/* and /api/cdn/*
app.use('/api/v1', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader(
    'Access-Control-Allow-Methods',
    'GET, POST, DELETE, OPTIONS'
  );
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-API-Key, X-File-Name, X-File-Mime, X-Public-Access, X-Folder-Tag'
  );
  res.setHeader('Access-Control-Max-Age', '600');
  // Never set Access-Control-Allow-Credentials on external API routes
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (req.method === 'OPTIONS') {
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.status(204).end();
    return;
  }
  next();
});

app.use('/api/cdn', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

function requireApiKey(requiredScope: ApiKeyScope) {
  return (req: ApiAuthedRequest, res: Response, next: NextFunction): void => {
    const rawKey = extractRawApiKey(req);
    if (!rawKey) {
      res.status(401).json({
        error: 'Missing API key. Pass X-API-Key or Authorization: Bearer td_live_...',
      });
      return;
    }
    const record = verifyApiKeyFromStore(rawKey, apiKeysStore);
    if (!record || !record.isActive) {
      res.status(401).json({ error: 'Invalid or revoked API key' });
      return;
    }

    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (reqOrigin) {
      if (record.allowedOrigins.length > 0) {
        if (!record.allowedOrigins.includes(reqOrigin)) {
          res.status(403).json({ error: 'Origin is not allowed for this API key' });
          return;
        }
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader('Vary', 'Origin');
      } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
    }

    if (!record.scopes.includes(requiredScope)) {
      res.status(403).json({
        error: `API key lacks required "${requiredScope}" permission`,
      });
      return;
    }

    const limitStatus = apiV1RateLimit(`${record.keyId}:${req.ip || 'unknown'}`);
    if (!limitStatus.allowed) {
      monitoringEngine.recordEvent({
        ownerId: record.ownerId,
        source: 's3_api',
        operationType: 'rate_limit',
        dataSource: 'app_tracked',
        bytes: 0,
        success: false,
        statusCode: 429,
        apiKeyId: record.keyId,
        apiKeyPrefix: record.keyPrefix,
        endpoint: `${req.method} ${req.path}`,
        errorCode: 'RATE_LIMIT_EXCEEDED',
      });
      res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
      res.status(429).json({ error: 'Rate limit exceeded. Slow down requests.' });
      return;
    }

    record.requestCount += 1;
    record.lastUsedAt = new Date().toISOString();
    persistApiKeysThrottled();
    req.apiKeyRecord = record;
    next();
  };
}

app.get('/api/v1/quota', requireApiKey('read'), (req: ApiAuthedRequest, res: Response) => {
  const keyRec = req.apiKeyRecord!;
  const stats = getOwnerUsageStats(keyRec.ownerId);
  res.json({
    ...stats,
    storageBackend: toPublicStorageBackend(),
  });
});

app.post('/api/v1/upload', requireApiKey('upload'), (req: ApiAuthedRequest, res: Response) => {
  const keyRec = req.apiKeyRecord!;
  const contentType = (req.headers['content-type'] || '').toLowerCase();
  const origin = resolvePublicAppOrigin(req);

  const finalizeExternalUpload = async (
    tmpOrDiskPath: string,
    originalName: string,
    mimeType: string,
    sizeBytes: number,
    publicAccess: boolean,
    folderTag: string
  ) => {
    const capCheck = checkUserUploadCapacity(keyRec.ownerId, sizeBytes);
    if (!capCheck.ok) {
      safeUnlink(tmpOrDiskPath);
      const usage = getOwnerUsageStats(keyRec.ownerId);
      res.status(capCheck.status).json({
        error: capCheck.error,
        usedBytes: usage.usedBytes,
        quotaBytes: usage.quotaBytes,
        maxUploadBytes: usage.maxUploadBytes,
      });
      return;
    }

    const storageKey = `f_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
    const cleanName = sanitizeFilename(originalName || 'file');
    const cleanMime = String(mimeType || 'application/octet-stream').split(';')[0].trim().slice(0, 128) || 'application/octet-stream';
    const category = detectCategory(cleanMime, cleanName);
    const backend = getActiveStorageBackend();

    try {
      if (backend === 'r2') {
        await putObjectFromFile(getR2BlobKey(storageKey), tmpOrDiskPath, cleanMime);
        safeUnlink(tmpOrDiskPath);
      } else {
        const destPath = resolveBlobPath(storageKey);
        if (!destPath) {
          safeUnlink(tmpOrDiskPath);
          res.status(500).json({ error: 'Invalid storage path' });
          return;
        }
        fs.renameSync(tmpOrDiskPath, destPath);
      }

      const meta: ServerFileMeta = {
        storageKey,
        ownerId: keyRec.ownerId,
        originalName: cleanName,
        mimeType: cleanMime,
        category,
        sizeBytes,
        storageBackend: backend,
        source: 'api',
        apiKeyId: keyRec.keyId,
        folderTag: sanitizeFilename(folderTag || 'default').slice(0, 64) || 'default',
        publicAccess,
        createdAt: new Date().toISOString(),
      };
      fileMetaStore[storageKey] = meta;
      persistFileMeta();

      keyRec.uploadBytes += sizeBytes;
      persistApiKeys();
      monitoringEngine.recordEvent({
        idempotencyKey: `api_put:${storageKey}`,
        ownerId: keyRec.ownerId,
        source: 's3_api',
        operationType: 'api_put',
        dataSource: 'app_tracked',
        bytes: sizeBytes,
        success: true,
        statusCode: 201,
        storageKey,
        bucketTag: meta.folderTag || 'default',
        apiKeyId: keyRec.keyId,
        apiKeyPrefix: keyRec.keyPrefix,
      });

      res.status(201).json({
        file: formatApiFileResponse(meta, origin),
      });
    } catch (err) {
      console.error('External API upload error:', err);
      safeUnlink(tmpOrDiskPath);
      res.status(500).json({ error: 'Failed to persist uploaded file' });
    }
  };

  if (contentType.includes('multipart/form-data')) {
    upload.single('file')(req, res, async (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'File exceeds the 250 MB per-file upload limit' });
          return;
        }
        res.status(400).json({ error: 'Multipart file upload failed' });
        return;
      }
      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({ error: 'No "file" field found in multipart/form-data request' });
        return;
      }
      const publicFlag =
        req.body?.public === true ||
        req.body?.public === 'true' ||
        req.body?.public === '1' ||
        req.headers['x-public-access'] === 'true';
      const folderTag =
        typeof req.body?.folder === 'string' && req.body.folder.trim()
          ? req.body.folder.trim()
          : typeof req.headers['x-folder-tag'] === 'string'
            ? req.headers['x-folder-tag']
            : 'default';

      await finalizeExternalUpload(
        uploaded.path,
        uploaded.originalname || 'file',
        uploaded.mimetype || 'application/octet-stream',
        uploaded.size,
        Boolean(publicFlag),
        folderTag
      );
    });
    return;
  }

  // Raw binary upload mode (e.g. fetch(url, { method: 'POST', headers: { 'X-API-Key': ..., 'X-File-Name': ... }, body: blob }))
  let rawName = 'file';
  const headerName = req.headers['x-file-name'];
  if (typeof headerName === 'string' && headerName.trim()) {
    try {
      rawName = decodeURIComponent(headerName.trim());
    } catch {
      rawName = headerName.trim();
    }
  }
  const headerMime =
    typeof req.headers['x-file-mime'] === 'string' && req.headers['x-file-mime'].trim()
      ? req.headers['x-file-mime'].trim()
      : contentType && !contentType.includes('application/json')
        ? contentType
        : 'application/octet-stream';
  const publicFlag = req.headers['x-public-access'] === 'true' || req.query.public === 'true';
  const folderTag =
    typeof req.headers['x-folder-tag'] === 'string'
      ? req.headers['x-folder-tag']
      : typeof req.query.folder === 'string'
        ? req.query.folder
        : 'default';

  const tmpName = `api_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}.part`;
  const tmpPath = path.resolve(TEMP_DIR, tmpName);
  if (!tmpPath.startsWith(TEMP_DIR + path.sep)) {
    res.status(500).json({ error: 'Invalid temporary path' });
    return;
  }

  let receivedBytes = 0;
  let aborted = false;
  let responded = false;
  const writeStream = fs.createWriteStream(tmpPath);

  const fail = (status: number, message: string) => {
    if (responded) return;
    responded = true;
    aborted = true;
    writeStream.destroy();
    safeUnlink(tmpPath);
    res.status(status).json({ error: message });
  };

  req.on('data', (chunk: Buffer) => {
    if (aborted) return;
    receivedBytes += chunk.length;
    if (receivedBytes > MAX_UPLOAD_BYTES) {
      fail(413, 'File exceeds the 250 MB per-file upload limit');
      req.destroy();
      return;
    }
    if (!writeStream.write(chunk)) {
      req.pause();
      writeStream.once('drain', () => {
        if (!aborted) req.resume();
      });
    }
  });
  req.on('aborted', () => fail(499, 'Upload aborted'));
  req.on('error', () => fail(400, 'Upload stream failed'));
  writeStream.on('error', () => fail(500, 'Failed to write temporary upload'));

  req.on('end', () => {
    if (aborted) return;
    writeStream.end(async () => {
      if (responded || aborted) return;
      if (receivedBytes === 0) {
        fail(400, 'Empty request body. Send multipart/form-data ("file") or raw binary body.');
        return;
      }
      responded = true;
      await finalizeExternalUpload(tmpPath, rawName, headerMime, receivedBytes, publicFlag, folderTag);
    });
  });
});

app.get('/api/v1/files', requireApiKey('read'), (req: ApiAuthedRequest, res: Response) => {
  const keyRec = req.apiKeyRecord!;
  const origin = resolvePublicAppOrigin(req);
  const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
  const folder = typeof req.query.folder === 'string' ? req.query.folder.trim().toLowerCase() : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const limitRaw = Number(req.query.limit || 50);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.floor(limitRaw)), 200) : 50;

  const items = Object.values(fileMetaStore)
    .filter((m) => {
      if (m.ownerId !== keyRec.ownerId || m.source !== 'api') return false;
      if (category && m.category !== category) return false;
      if (folder && (m.folderTag || 'default').toLowerCase() !== folder) return false;
      if (q && !m.originalName.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit)
    .map((m) => formatApiFileResponse(m, origin));

  monitoringEngine.recordEvent({
    ownerId: keyRec.ownerId,
    source: 's3_api',
    operationType: 'api_list',
    dataSource: 'app_tracked',
    bytes: 0,
    success: true,
    statusCode: 200,
    bucketTag: folder || 'default',
    apiKeyId: keyRec.keyId,
    apiKeyPrefix: keyRec.keyPrefix,
  });
  res.json({ files: items, total: items.length });
});

app.get('/api/v1/files/:fileId', requireApiKey('read'), (req: ApiAuthedRequest, res: Response) => {
  const keyRec = req.apiKeyRecord!;
  const fileId = String(req.params.fileId || '');
  if (!SAFE_KEY_RE.test(fileId)) {
    res.status(400).json({ error: 'Invalid fileId' });
    return;
  }
  const meta = fileMetaStore[fileId];
  if (!meta || meta.ownerId !== keyRec.ownerId || meta.source !== 'api') {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  res.json({ file: formatApiFileResponse(meta, resolvePublicAppOrigin(req)) });
});

async function handleApiV1StreamOrDownload(req: ApiAuthedRequest, res: Response, forceAttachment: boolean): Promise<void> {
  const fileId = String(req.params.fileId || '');
  if (!SAFE_KEY_RE.test(fileId)) {
    res.status(400).json({ error: 'Invalid fileId' });
    return;
  }
  const meta = fileMetaStore[fileId];
  if (!meta || meta.source !== 'api') {
    res.status(404).json({ error: 'File not found' });
    return;
  }

  let authorized = false;
  const rawKey = extractRawApiKey(req);
  if (rawKey) {
    const keyRec = verifyApiKeyFromStore(rawKey, apiKeysStore);
    if (keyRec && keyRec.isActive && keyRec.scopes.includes('read') && keyRec.ownerId === meta.ownerId) {
      if (typeof req.headers.origin === 'string' && req.headers.origin.trim()) {
        const reqOrigin = req.headers.origin.trim();
        if (keyRec.allowedOrigins.length > 0 && !keyRec.allowedOrigins.includes(reqOrigin)) {
          res.status(403).json({ error: 'Origin is not allowed for this API key' });
          return;
        }
        res.setHeader('Access-Control-Allow-Origin', keyRec.allowedOrigins.length > 0 ? reqOrigin : '*');
      }
      authorized = true;
    }
  }
  if (!authorized && typeof req.query.token === 'string') {
    const payload = verifyStreamToken(req.query.token);
    if (payload && payload.scope === 'api' && payload.storageKey === fileId && payload.uid === meta.ownerId) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      authorized = true;
    }
  }
  if (!authorized) {
    res.status(401).json({ error: 'Valid X-API-Key or signed stream token required' });
    return;
  }

  monitoringEngine.recordEvent({
    ownerId: meta.ownerId,
    source: 's3_api',
    operationType: 'api_get',
    dataSource: 'app_tracked',
    bytes: meta.sizeBytes,
    success: true,
    statusCode: 200,
    storageKey: fileId,
    bucketTag: meta.folderTag || 'default',
  });
  await streamStoredBlob(
    req,
    res,
    fileId,
    { mimeType: meta.mimeType, filename: meta.originalName, storageBackend: meta.storageBackend },
    forceAttachment
  );
}

app.get('/api/v1/files/:fileId/stream', (req: ApiAuthedRequest, res: Response) => {
  void handleApiV1StreamOrDownload(req, res, false);
});

app.get('/api/v1/files/:fileId/download', (req: ApiAuthedRequest, res: Response) => {
  void handleApiV1StreamOrDownload(req, res, true);
});

app.delete('/api/v1/files/:fileId', requireApiKey('delete'), async (req: ApiAuthedRequest, res: Response) => {
  const keyRec = req.apiKeyRecord!;
  const fileId = String(req.params.fileId || '');
  if (!SAFE_KEY_RE.test(fileId)) {
    res.status(400).json({ error: 'Invalid fileId' });
    return;
  }
  const meta = fileMetaStore[fileId];
  if (!meta || meta.ownerId !== keyRec.ownerId || meta.source !== 'api') {
    monitoringEngine.recordEvent({
      ownerId: keyRec.ownerId,
      source: 's3_api',
      operationType: 'api_delete',
      dataSource: 'app_tracked',
      bytes: 0,
      success: false,
      statusCode: 404,
      storageKey: fileId,
      apiKeyId: keyRec.keyId,
      apiKeyPrefix: keyRec.keyPrefix,
      errorCode: 'NotFound',
    });
    res.status(404).json({ error: 'File not found' });
    return;
  }
  await deleteStoredBlob(fileId, meta);
  delete fileMetaStore[fileId];
  persistFileMeta();
  monitoringEngine.recordEvent({
    idempotencyKey: `api_delete:${fileId}:${Date.now()}`,
    ownerId: keyRec.ownerId,
    source: 's3_api',
    operationType: 'api_delete',
    dataSource: 'app_tracked',
    bytes: meta.sizeBytes,
    success: true,
    statusCode: 200,
    storageKey: fileId,
    bucketTag: meta.folderTag || 'default',
    apiKeyId: keyRec.keyId,
    apiKeyPrefix: keyRec.keyPrefix,
  });
  res.json({ deleted: true, fileId });
});

// Public CDN route for files explicitly uploaded with public=true via /api/v1/upload
// Security: active content (HTML/SVG/JS) is automatically forced to attachment + octet-stream by streamStoredBlob
app.get('/api/cdn/:storageKey', async (req: Request, res: Response) => {
  const storageKey = String(req.params.storageKey || '');
  if (!SAFE_KEY_RE.test(storageKey)) {
    res.status(400).json({ error: 'Invalid media key' });
    return;
  }
  const meta = fileMetaStore[storageKey];
  if (!meta || meta.source !== 'api' || !meta.publicAccess) {
    res.status(404).json({ error: 'Media not found or not public' });
    return;
  }
  monitoringEngine.recordEvent({
    ownerId: meta.ownerId,
    source: 'cdn',
    operationType: 'api_get',
    dataSource: 'app_tracked',
    bytes: meta.sizeBytes,
    success: true,
    statusCode: 200,
    storageKey,
    bucketTag: meta.folderTag || 'default',
  });
  await streamStoredBlob(
    req,
    res,
    storageKey,
    { mimeType: meta.mimeType, filename: meta.originalName, storageBackend: meta.storageBackend },
    false
  );
});

// ---- 12b. Partner Provisioning API (/api/partner/*) ----
// Lets a trusted external app (e.g. Build Studio) auto-create a free TeraDrive
// account for one of its own users and hand back a ready-to-use API key so that
// user's project media can be stored in TeraDrive without a manual signup.
const PARTNER_KEY_HEADER = 'x-partner-key';
const partnerRateLimit = createSimpleRateLimiter(120, 60_000);
const partnerProvisionRateLimit = createSimpleRateLimiter(20, 60_000);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requirePartnerSecret(req: Request, res: Response, next: NextFunction): void {
  if (!PARTNER_API_SECRET) {
    res.status(503).json({
      error: 'Partner API is disabled: PARTNER_API_SECRET is not configured on TeraDrive.',
    });
    return;
  }
  const headerValue = req.headers[PARTNER_KEY_HEADER];
  const provided =
    typeof headerValue === 'string' && headerValue.trim()
      ? headerValue.trim()
      : bearerTokenFromRequest(req);
  if (!provided || !timingSafeEqualStr(provided, PARTNER_API_SECRET)) {
    res.status(401).json({ error: 'Invalid partner key' });
    return;
  }
  const limit = partnerRateLimit(req.ip || 'unknown');
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({ error: 'Rate limit exceeded. Slow down requests.' });
    return;
  }
  next();
}

app.use('/api/partner', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Partner-Key');
  res.setHeader('Access-Control-Max-Age', '600');
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    if (origin) res.setHeader('Vary', 'Origin');
    res.status(204).end();
    return;
  }
  next();
});

function sanitizePartnerTag(raw: unknown): string {
  const tag = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') : '';
  return tag.slice(0, 40) || 'build-studio';
}

// Every key the Partner API issues is named with this prefix, which lets us find
// and revoke partner-issued keys reliably (independent of the partner tag).
const PARTNER_KEY_NAME_PREFIX = 'Build Studio · ';

function partnerKeyName(tag: string): string {
  return `${PARTNER_KEY_NAME_PREFIX}${tag}`;
}

// Removes every API key previously issued by the Partner API for the given owner,
// so exactly one live partner key exists per provisioned account. Matching by the
// well-known name prefix (not the exact tag) guarantees key rotation never leaves
// an orphaned active key behind when the partner tag changes.
function revokePartnerKeys(uid: string): void {
  let changed = false;
  for (const [keyId, record] of Object.entries(apiKeysStore)) {
    if (
      record.ownerId === uid &&
      typeof record.name === 'string' &&
      record.name.startsWith(PARTNER_KEY_NAME_PREFIX)
    ) {
      delete apiKeysStore[keyId];
      changed = true;
    }
  }
  if (changed) persistApiKeys();
}

async function ensureUserProfileRow(
  uid: string,
  email: string,
  name: string,
  quotaBytes: number
): Promise<void> {
  const existing = await supabaseAdminRest<Array<{ uid?: string }>>(
    `userProfiles?uid=eq.${pgEqFilter(uid)}&select=uid&limit=1`
  );
  if (Array.isArray(existing) && existing.length > 0) return;
  const now = new Date().toISOString();
  await supabaseAdminRest('userProfiles', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates',
    body: {
      uid,
      email,
      displayName: name,
      photoURL: '',
      quotaBytes,
      usedBytes: 0,
      language: 'en',
      theme: 'light',
      createdAt: now,
      updatedAt: now,
    },
  });
}

function generateProvisionalPassword(): string {
  return `td_${crypto.randomBytes(18).toString('base64url')}Aa1!`;
}

async function provisionPartnerAccount(input: {
  email: string;
  name: string;
  partner: string;
  origins: string[];
  scopes: ApiKeyScope[];
  req: Request;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const { email, name, partner, origins, scopes, req } = input;

  if (!isSupabaseAdminConfigured()) {
    return {
      status: 503,
      body: {
        error:
          'TeraDrive provisioning is unavailable: SUPABASE_SERVICE_ROLE_KEY is not configured.',
      },
    };
  }

  const existing = partnerAccountsStore[email];
  let uid = existing?.uid || '';
  let created = false;

  if (!uid) {
    const createdUser = await createSupabaseAuthUser({
      email,
      password: generateProvisionalPassword(),
      displayName: name,
    });
    if (createdUser) {
      uid = createdUser.uid;
      created = true;
    } else {
      // The account may already exist inside Supabase (e.g. a manual signup).
      const found = await findSupabaseAuthUserByEmail(email);
      if (found) uid = found.uid;
    }
  }

  if (!uid) {
    return {
      status: 502,
      body: { error: 'Could not create or locate a TeraDrive account for this email.' },
    };
  }

  revokePartnerKeys(uid);

  const quotaBytes = getFreeStarterQuotaBytes();
  await ensureUserProfileRow(uid, email, name, quotaBytes);

  const { rawKey, keyPrefix, keyHash } = generateApiKeyPair();
  const keyId = `key_${crypto.randomBytes(10).toString('hex')}`;
  const record: ApiKeyRecord = {
    keyId,
    ownerId: uid,
    ownerEmail: email,
    name: partnerKeyName(partner),
    keyPrefix,
    keyHash,
    scopes,
    allowedOrigins: origins,
    isActive: true,
    requestCount: 0,
    uploadBytes: 0,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  apiKeysStore[keyId] = record;
  persistApiKeys();

  const now = new Date().toISOString();
  partnerAccountsStore[email] = {
    email,
    uid,
    name,
    partner,
    keyId,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  persistPartnerAccounts();

  const usage = getOwnerUsageStats(uid);
  const origin = resolvePublicAppOrigin(req);

  return {
    status: created ? 201 : 200,
    body: {
      account: { uid, email, name, isNew: created },
      // Shown only once — the partner app must persist this and keep it secret.
      apiKey: rawKey,
      keyId,
      keyPrefix,
      scopes,
      allowedOrigins: origins,
      quota: {
        quotaBytes: usage.quotaBytes,
        usedBytes: usage.usedBytes,
        remainingBytes: usage.remainingBytes,
        maxUploadBytes: usage.maxUploadBytes,
      },
      endpoints: {
        baseUrl: origin,
        upload: `${origin}/api/v1/upload`,
        files: `${origin}/api/v1/files`,
        quota: `${origin}/api/v1/quota`,
      },
      storageBackend: toPublicStorageBackend(),
    },
  };
}

app.post('/api/partner/provision', requirePartnerSecret, async (req: Request, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'A valid "email" is required.' });
    return;
  }
  const limit = partnerProvisionRateLimit(`provision:${req.ip || 'unknown'}`);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({ error: 'Too many provisioning requests. Slow down.' });
    return;
  }
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const name = (rawName || email.split('@')[0]).slice(0, 80);
  const partner = sanitizePartnerTag(req.body?.partner);
  const origins = sanitizeAllowedOrigins(req.body?.origins);
  const scopes = normalizeScopes(req.body?.scopes);

  const result = await provisionPartnerAccount({ email, name, partner, origins, scopes, req });
  res.status(result.status).json(result.body);
});

app.post('/api/partner/rotate-key', requirePartnerSecret, async (req: Request, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'A valid "email" is required.' });
    return;
  }
  const account = partnerAccountsStore[email];
  if (!account) {
    res.status(404).json({
      error: 'No provisioned account for this email. Call /api/partner/provision first.',
    });
    return;
  }
  const existingKey = account.keyId ? apiKeysStore[account.keyId] : undefined;
  const partner = sanitizePartnerTag(req.body?.partner || account.partner);
  const origins =
    req.body?.origins !== undefined
      ? sanitizeAllowedOrigins(req.body.origins)
      : existingKey?.allowedOrigins || [];
  const scopes =
    req.body?.scopes !== undefined
      ? normalizeScopes(req.body.scopes)
      : existingKey?.scopes || (['upload', 'read'] as ApiKeyScope[]);

  const result = await provisionPartnerAccount({
    email,
    name: account.name,
    partner,
    origins,
    scopes,
    req,
  });
  res.status(result.status).json(result.body);
});

app.get('/api/partner/account', requirePartnerSecret, (req: Request, res: Response) => {
  const email = String(req.query.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'A valid "email" query param is required.' });
    return;
  }
  const account = partnerAccountsStore[email];
  if (!account) {
    res.status(404).json({ error: 'No provisioned account for this email.' });
    return;
  }
  const key = account.keyId ? apiKeysStore[account.keyId] : undefined;
  const usage = getOwnerUsageStats(account.uid);
  res.json({
    account: {
      uid: account.uid,
      email: account.email,
      name: account.name,
      partner: account.partner,
      createdAt: account.createdAt,
    },
    key: key ? toPublicApiKeySummary(key) : null,
    quota: {
      quotaBytes: usage.quotaBytes,
      usedBytes: usage.usedBytes,
      remainingBytes: usage.remainingBytes,
      maxUploadBytes: usage.maxUploadBytes,
    },
    baseUrl: resolvePublicAppOrigin(req),
    storageBackend: toPublicStorageBackend(),
  });
});

app.post('/api/partner/deprovision', requirePartnerSecret, (req: Request, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'A valid "email" is required.' });
    return;
  }
  const account = partnerAccountsStore[email];
  if (!account) {
    res.json({ ok: true, alreadyGone: true });
    return;
  }
  revokePartnerKeys(account.uid);
  delete partnerAccountsStore[email];
  persistPartnerAccounts();
  res.json({ ok: true, revokedKeyId: account.keyId, uid: account.uid });
});

// ---- 13. Public Support Ticket Submission ----
const supportRateLimiter = createSimpleRateLimiter(8, 10 * 60_000);

app.post('/api/support', async (req: Request, res: Response) => {
  const limit = supportRateLimiter(req.ip || 'unknown');
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({ error: 'Too many support submissions. Please try again later.' });
    return;
  }

  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 140) : '';
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 2000) : '';
  const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim().toLowerCase() : 'general';
  const category = (['general', 'billing', 'api', 'abuse', 'bug'].includes(rawCategory)
    ? rawCategory
    : 'general') as SupportTicketRecord['category'];

  if (name.length < 2) {
    res.status(400).json({ error: 'Please enter your name (at least 2 characters).' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (subject.length < 3) {
    res.status(400).json({ error: 'Please enter a brief subject.' });
    return;
  }
  if (message.length < 10) {
    res.status(400).json({ error: 'Message must be at least 10 characters.' });
    return;
  }

  let uid: string | undefined;
  const supportToken = bearerTokenFromRequest(req);
  if (supportToken) {
    try {
      const user = await verifyAccessToken(supportToken);
      uid = user.uid;
    } catch {
      /* optional auth */
    }
  }

  const nowIso = new Date().toISOString();
  const ticket: SupportTicketRecord = {
    id: `sup_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    name,
    email,
    uid,
    category,
    subject,
    message,
    status: 'open',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  supportTicketsStore.unshift(ticket);
  if (supportTicketsStore.length > 300) {
    supportTicketsStore = supportTicketsStore.slice(0, 300);
  }
  persistSupportTickets();

  res.status(201).json({
    ok: true,
    ticketId: ticket.id,
    createdAt: ticket.createdAt,
  });
});

// ---- 13b. Usage & Cost Monitoring Routes (Admin RBAC + Isolated Customer Self-Usage) ----
registerMonitoringRoutes({
  app,
  engine: monitoringEngine,
  requireAuth,
  requireAdmin,
  getFiles: () => Object.values(fileMetaStore),
  getOrders: () => Object.values(payozaOrdersStore),
  getApiKeys: () => Object.values(apiKeysStore),
  getPlans: () => plansStore,
  getFreeQuotaBytes: getFreeStarterQuotaBytes,
  getUserQuotaOverride: (uid: string) => userQuotasStore[uid],
  isOrderActive: isOrderSubscriptionActive,
  recordAudit: (adminEmail, action, target, details) => {
    recordAudit(adminEmail, action, target, details);
  },
  persistMonitoringNow,
});

// Always return JSON for unmatched /api/* routes or unexpected Express errors
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api/')) {
    console.error('API error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Server error while handling request' });
    }
    return;
  }
  next(err);
});

// ---- Vite Dev Middleware / Static Prod Serving ----
async function startServer(): Promise<void> {
  cleanupStaleTempArtifacts();
  await hydrateStoresFromR2IfMissing().catch((err) => {
    console.warn('Warning: R2 store hydration failed:', err);
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      console.warn('Warning: dist/index.html not found. Run "npm run build" before starting in production.');
    }
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use('/assets', (_req, res) => {
      res.status(404).end();
    });
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
      })
    );
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('Application build not found. Run npm run build first.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexHtmlPath);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`TeraDrive server running on port ${PORT} (${isProd ? 'production' : 'development'}, storage=${getActiveStorageBackend()})`);
    if (isProd && !process.env.STREAM_TOKEN_SECRET) {
      console.warn('Notice: STREAM_TOKEN_SECRET is not set; temporary stream/share links will reset on restart.');
    }
    if (isProd && !isR2Enabled()) {
      console.warn('Notice: Cloudflare R2 credentials are not set; files are currently stored on ephemeral local disk.');
    }
    // Initial monitoring backfill & alert evaluation + background 5-minute rollup job
    const recompute = (app.locals as Record<string, unknown>).runMonitoringRecompute;
    if (typeof recompute === 'function') {
      try {
        (recompute as () => unknown)();
      } catch (err) {
        console.warn('Initial monitoring recompute warning:', err);
      }
      setInterval(() => {
        try {
          (recompute as () => unknown)();
        } catch (err) {
          console.warn('Scheduled monitoring recompute warning:', err);
        }
      }, 5 * 60 * 1000).unref();
    }
  });

  let shuttingDown = false;
  const handleShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, flushing R2 metadata and shutting down gracefully...`);
    try {
      persistMonitoringNow();
    } catch {
      /* ignore shutdown persist error */
    }
    await flushPendingR2SystemSyncs();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => void handleShutdown('SIGTERM'));
  process.on('SIGINT', () => void handleShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start TeraDrive server:', err);
  process.exit(1);
});
