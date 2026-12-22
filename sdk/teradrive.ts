/**
 * TeraDrive Media SDK
 * ---------------------------------------------------------------------------
 * A single, dependency-free client for the TeraDrive external storage API.
 * It runs both in the browser (React / Vue / plain JS) and in Node 18+.
 *
 * Two pieces are exported:
 *   1. TeraDriveClient   — media operations (upload / list / get / delete / quota).
 *                          Uses a per-user "td_live_..." API key.
 *   2. TeraDrivePartner  — server-side provisioning (create a TeraDrive account +
 *                          API key for one of your app's users). Keep the partner
 *                          secret on YOUR server only, never in the browser.
 *
 * Docs: see sdk/README.md
 */

export type TeraDriveScope = 'upload' | 'read' | 'delete';

export type TeraDriveFileCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'archive'
  | 'code'
  | 'other';

export interface TeraDriveFile {
  /** Stable file id — used in stream/download/cdn URLs. */
  id: string;
  name: string;
  mimeType: string;
  category: TeraDriveFileCategory;
  sizeBytes: number;
  storageBackend: 'teradrive' | 'local';
  folder: string;
  publicAccess: boolean;
  /** Signed URL (valid ~24h) that streams the file inline. */
  streamUrl: string;
  /** Signed URL (valid ~24h) that forces a download. */
  downloadUrl: string;
  /** Permanent public URL — only present when uploaded with `public: true`. */
  cdnUrl: string | null;
  createdAt: string;
}

export interface TeraDriveQuota {
  usedBytes: number;
  apiUsedBytes: number;
  fileCount: number;
  apiFileCount: number;
  quotaBytes: number;
  remainingBytes: number;
  maxUploadBytes: number;
  storageBackend?: 'teradrive' | 'local';
}

export interface UploadOptions {
  /** Free-form grouping tag, e.g. a project id ("project-42"). Default: "default". */
  folder?: string;
  /** `true` returns a permanent `cdnUrl` you can embed in <img>/<video>. Default: true. */
  public?: boolean;
  signal?: AbortSignal;
  /** 0–100 upload progress (needs XMLHttpRequest, i.e. the browser). */
  onProgress?: (percent: number) => void;
}

export interface ListOptions {
  category?: TeraDriveFileCategory;
  folder?: string;
  /** Case-insensitive name search. */
  q?: string;
  limit?: number;
}

export class TeraDriveError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'TeraDriveError';
    this.status = status;
    this.code = code;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  return (baseUrl || '').trim().replace(/\/+$/, '');
}

const DEFAULT_BASE_URL =
  (typeof process !== 'undefined' && process?.env?.TERADRIVE_BASE_URL) ||
  'http://localhost:3000';

async function parseJsonSafe(resp: Response): Promise<Record<string, unknown>> {
  try {
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/* ==========================================================================
 * TeraDriveClient — media operations with a per-user API key
 * ========================================================================== */

export interface TeraDriveClientOptions {
  /** TeraDrive origin, e.g. "https://teradrive.example.com". */
  baseUrl?: string;
  /** The user's API key, e.g. "td_live_...". */
  apiKey: string;
}

export class TeraDriveClient {
  readonly baseUrl: string;
  private apiKey: string;

  constructor(options: TeraDriveClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);
    this.apiKey = options.apiKey;
  }

  /** Replace the API key (e.g. after provisioning returns a fresh one). */
  setApiKey(apiKey: string): void {
    this.apiKey = apiKey;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return { 'X-API-Key': this.apiKey, ...(extra || {}) };
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const resp = await fetch(`${this.baseUrl}${path}`, init);
    if (!resp.ok) {
      const data = await parseJsonSafe(resp);
      throw new TeraDriveError(
        typeof data.error === 'string' ? data.error : `Request failed (${resp.status})`,
        resp.status,
        typeof data.code === 'string' ? data.code : undefined
      );
    }
    return (await resp.json()) as T;
  }

  /**
   * Upload a file (image, video, audio, PDF, zip, code…).
   * Returns the stored file record including `cdnUrl` when `public` is true.
   */
  async upload(file: File | Blob, nameOrOptions?: string | UploadOptions, maybeOptions?: UploadOptions): Promise<TeraDriveFile> {
    const fileName =
      typeof nameOrOptions === 'string'
        ? nameOrOptions
        : (file as File).name || 'upload.bin';
    const options: UploadOptions =
      typeof nameOrOptions === 'string' ? maybeOptions || {} : nameOrOptions || {};

    const form = new FormData();
    form.append('file', file, fileName);
    form.append('folder', options.folder || 'default');
    form.append('public', options.public === false ? 'false' : 'true');

    // Prefer XHR so we can report progress in the browser.
    if (typeof XMLHttpRequest !== 'undefined') {
      return this.uploadWithProgress<TeraDriveFile>(form, options);
    }

    const resp = await fetch(`${this.baseUrl}/api/v1/upload`, {
      method: 'POST',
      headers: this.headers(),
      body: form,
      signal: options.signal,
    });
    if (!resp.ok) {
      const data = await parseJsonSafe(resp);
      throw new TeraDriveError(
        typeof data.error === 'string' ? data.error : `Upload failed (${resp.status})`,
        resp.status
      );
    }
    const data = (await resp.json()) as { file: TeraDriveFile };
    options.onProgress?.(100);
    return data.file;
  }

  private uploadWithProgress<T>(form: FormData, options: UploadOptions): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${this.baseUrl}/api/v1/upload`);
      xhr.setRequestHeader('X-API-Key', this.apiKey);

      const onAbort = () => xhr.abort();
      options.signal?.addEventListener('abort', onAbort, { once: true });

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && options.onProgress) {
          options.onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onload = () => {
        options.signal?.removeEventListener('abort', onAbort);
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(xhr.responseText) as Record<string, unknown>;
        } catch {
          /* ignore */
        }
        if (xhr.status >= 200 && xhr.status < 300 && data.file) {
          resolve(data as unknown as T);
        } else {
          reject(
            new TeraDriveError(
              typeof data.error === 'string' ? data.error : `Upload failed (${xhr.status})`,
              xhr.status
            )
          );
        }
      };
      xhr.onerror = () => {
        options.signal?.removeEventListener('abort', onAbort);
        reject(new TeraDriveError('Network error while uploading', 0));
      };
      xhr.onabort = () => {
        options.signal?.removeEventListener('abort', onAbort);
        reject(new TeraDriveError('Upload aborted', 0));
      };
      xhr.send(form);
    });
  }

  /** List files uploaded through the API (newest first). */
  async list(options: ListOptions = {}): Promise<TeraDriveFile[]> {
    const params = new URLSearchParams();
    if (options.category) params.set('category', options.category);
    if (options.folder) params.set('folder', options.folder);
    if (options.q) params.set('q', options.q);
    if (options.limit) params.set('limit', String(options.limit));
    const qs = params.toString();
    const data = await this.request<{ files: TeraDriveFile[] }>(
      `/api/v1/files${qs ? `?${qs}` : ''}`,
      { headers: this.headers() }
    );
    return Array.isArray(data.files) ? data.files : [];
  }

  /** Fetch a single file record by id. */
  async get(fileId: string): Promise<TeraDriveFile> {
    const data = await this.request<{ file: TeraDriveFile }>(
      `/api/v1/files/${encodeURIComponent(fileId)}`,
      { headers: this.headers() }
    );
    return data.file;
  }

  /** Delete a file by id (needs the `delete` scope on the key). */
  async remove(fileId: string): Promise<void> {
    await this.request<{ deleted: boolean }>(
      `/api/v1/files/${encodeURIComponent(fileId)}`,
      { method: 'DELETE', headers: this.headers() }
    );
  }

  /** Storage usage + plan limits for the key owner. */
  async quota(): Promise<TeraDriveQuota> {
    return this.request<TeraDriveQuota>('/api/v1/quota', { headers: this.headers() });
  }

  /** Permanent public URL for a file uploaded with `public: true`. */
  cdnUrl(fileId: string): string {
    return `${this.baseUrl}/api/cdn/${encodeURIComponent(fileId)}`;
  }

  /**
   * Convenience: upload into a specific project folder and return the embeddable URL.
   * Handy for a "website builder" where every project has its own assets.
   */
  async uploadProjectMedia(
    projectId: string,
    file: File | Blob,
    options: UploadOptions = {}
  ): Promise<{ file: TeraDriveFile; url: string }> {
    const record = await this.upload(file, {
      ...options,
      folder: options.folder || projectId,
      public: options.public !== false,
    });
    return { file: record, url: record.cdnUrl || record.streamUrl };
  }
}

/* ==========================================================================
 * TeraDrivePartner — server-side provisioning (never expose the secret)
 * ========================================================================== */

export interface TeraDriveProvisionResult {
  account: { uid: string; email: string; name: string; isNew: boolean };
  /** Raw API key — returned only on provisioning. Persist it on your server. */
  apiKey: string;
  keyId: string;
  keyPrefix: string;
  scopes: TeraDriveScope[];
  allowedOrigins: string[];
  quota: Pick<TeraDriveQuota, 'quotaBytes' | 'usedBytes' | 'remainingBytes' | 'maxUploadBytes'>;
  endpoints: { baseUrl: string; upload: string; files: string; quota: string };
  storageBackend: 'teradrive' | 'local';
}

export interface TeraDriveAccountStatus {
  account: { uid: string; email: string; name: string; partner: string; createdAt: string };
  key: {
    keyId: string;
    name: string;
    keyPrefix: string;
    scopes: TeraDriveScope[];
    allowedOrigins: string[];
    isActive: boolean;
    requestCount: number;
    uploadBytes: number;
  } | null;
  quota: Pick<TeraDriveQuota, 'quotaBytes' | 'usedBytes' | 'remainingBytes' | 'maxUploadBytes'>;
  baseUrl: string;
  storageBackend: 'teradrive' | 'local';
}

export interface ProvisionOptions {
  email: string;
  name?: string;
  /** Partner tag stored on the key, defaults to "build-studio". */
  partner?: string;
  /** Your app's origins allowed to use the key from the browser. */
  origins?: string[];
  /** Key permissions. Defaults to ["upload", "read"]. Add "delete" if needed. */
  scopes?: TeraDriveScope[];
}

export interface TeraDrivePartnerOptions {
  baseUrl?: string;
  /** Shared secret from TeraDrive's PARTNER_API_SECRET env var. */
  partnerKey: string;
}

export class TeraDrivePartner {
  readonly baseUrl: string;
  private partnerKey: string;

  constructor(options: TeraDrivePartnerOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);
    this.partnerKey = options.partnerKey;
  }

  private async post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const resp = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Partner-Key': this.partnerKey,
      },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const data = await parseJsonSafe(resp);
      throw new TeraDriveError(
        typeof data.error === 'string' ? data.error : `Request failed (${resp.status})`,
        resp.status
      );
    }
    return (await resp.json()) as T;
  }

  /**
   * Create (or fetch) a TeraDrive account for one of your users and return a
   * ready-to-use API key. Idempotent per email: calling it again rotates the key.
   */
  provision(options: ProvisionOptions): Promise<TeraDriveProvisionResult> {
    return this.post<TeraDriveProvisionResult>('/api/partner/provision', {
      email: options.email,
      name: options.name,
      partner: options.partner,
      origins: options.origins,
      scopes: options.scopes,
    });
  }

  /** Issue a fresh API key for an already-provisioned account (invalidates the old one). */
  rotateKey(options: ProvisionOptions): Promise<TeraDriveProvisionResult> {
    return this.post<TeraDriveProvisionResult>('/api/partner/rotate-key', {
      email: options.email,
      partner: options.partner,
      origins: options.origins,
      scopes: options.scopes,
    });
  }

  /** Look up a provisioned account's status + current quota. */
  async account(email: string): Promise<TeraDriveAccountStatus> {
    const resp = await fetch(
      `${this.baseUrl}/api/partner/account?email=${encodeURIComponent(email)}`,
      { headers: { 'X-Partner-Key': this.partnerKey } }
    );
    if (!resp.ok) {
      const data = await parseJsonSafe(resp);
      throw new TeraDriveError(
        typeof data.error === 'string' ? data.error : `Request failed (${resp.status})`,
        resp.status
      );
    }
    return (await resp.json()) as TeraDriveAccountStatus;
  }

  /** Revoke the account's API key (the TeraDrive account + its files are kept). */
  async deprovision(email: string): Promise<{ ok: boolean }> {
    return this.post<{ ok: boolean }>('/api/partner/deprovision', { email });
  }
}
