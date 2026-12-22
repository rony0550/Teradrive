/**
 * Cloudflare R2 GraphQL Analytics integration (optional, server-only).
 * Never exposes tokens or fabricates provider metrics when credentials are absent.
 */

export interface CloudflareR2ProviderMetrics {
  available: boolean;
  source: 'cloudflare_api' | 'unavailable';
  fetchedAt: string;
  periodStart: string;
  periodEnd: string;
  reason?: string;
  bucketName?: string | null;
  storage?: {
    payloadSizeBytes: number;
    metadataSizeBytes: number;
    objectCount: number;
    averageGb: number;
  };
  operations?: {
    classA: number;
    classB: number;
    total: number;
    byAction: Record<string, number>;
  };
}

const CLASS_A_ACTIONS = new Set([
  'ListBuckets',
  'PutBucket',
  'ListObjects',
  'ListObjectsV2',
  'PutObject',
  'CopyObject',
  'CompleteMultipartUpload',
  'CreateMultipartUpload',
  'LifecycleStorageTierTransition',
  'ListMultipartUploads',
  'UploadPart',
  'UploadPartCopy',
  'PutBucketEncryption',
  'PutBucketCors',
  'PutBucketLifecycleConfiguration',
  'PutBucketNotification',
  'UpdateBucketCustomDomain',
]);

const CLASS_B_ACTIONS = new Set([
  'HeadBucket',
  'HeadObject',
  'GetObject',
  'UsageSummary',
  'GetBucketEncryption',
  'GetBucketLocation',
  'GetBucketCors',
  'GetBucketLifecycleConfiguration',
  'GetBucketNotification',
  'ListParts',
]);

interface CachedMetrics {
  key: string;
  expiresAt: number;
  data: CloudflareR2ProviderMetrics;
}

let metricsCache: CachedMetrics | null = null;

export function isCloudflareAnalyticsConfigured(): boolean {
  const token = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  return Boolean(token && accountId);
}

export async function fetchCloudflareR2Metrics(
  periodStartIso: string,
  periodEndIso: string
): Promise<CloudflareR2ProviderMetrics> {
  const token = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || '').trim() || null;
  const nowIso = new Date().toISOString();

  if (!accountId) {
    return {
      available: false,
      source: 'unavailable',
      fetchedAt: nowIso,
      periodStart: periodStartIso,
      periodEnd: periodEndIso,
      bucketName,
      reason: 'R2_ACCOUNT_ID is not configured on this server.',
    };
  }

  if (!token) {
    return {
      available: false,
      source: 'unavailable',
      fetchedAt: nowIso,
      periodStart: periodStartIso,
      periodEnd: periodEndIso,
      bucketName,
      reason:
        'CLOUDFLARE_API_TOKEN is not set. Showing application-tracked R2 SDK telemetry until a read-only Analytics token is configured.',
    };
  }

  const cacheKey = `${accountId}:${bucketName || 'all'}:${periodStartIso.slice(0, 10)}:${periodEndIso.slice(0, 10)}`;
  if (metricsCache && metricsCache.key === cacheKey && Date.now() < metricsCache.expiresAt) {
    return metricsCache.data;
  }

  const query = `
    query TeraDriveR2Metrics($accountTag: string!, $start: Time!, $end: Time!) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          r2StorageAdaptiveGroups(
            limit: 1000
            filter: { datetime_geq: $start, datetime_leq: $end }
          ) {
            max {
              payloadSize
              metadataSize
              objectCount
            }
          }
          r2OperationsAdaptiveGroups(
            limit: 1000
            filter: { datetime_geq: $start, datetime_leq: $end }
          ) {
            sum {
              requests
            }
            dimensions {
              actionType
            }
          }
        }
      }
    }
  `;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        variables: {
          accountTag: accountId,
          start: periodStartIso,
          end: periodEndIso,
        },
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      return {
        available: false,
        source: 'unavailable',
        fetchedAt: nowIso,
        periodStart: periodStartIso,
        periodEnd: periodEndIso,
        bucketName,
        reason: `Cloudflare Analytics API responded with HTTP ${resp.status}. Verify token permissions (Account Analytics: Read).`,
      };
    }

    const json = (await resp.json()) as {
      errors?: Array<{ message?: string }>;
      data?: {
        viewer?: {
          accounts?: Array<{
            r2StorageAdaptiveGroups?: Array<{
              max?: { payloadSize?: number; metadataSize?: number; objectCount?: number };
            }>;
            r2OperationsAdaptiveGroups?: Array<{
              sum?: { requests?: number };
              dimensions?: { actionType?: string };
            }>;
          }>;
        };
      };
    };

    if (Array.isArray(json.errors) && json.errors.length > 0) {
      const msg = String(json.errors[0]?.message || 'Cloudflare GraphQL error').slice(0, 220);
      return {
        available: false,
        source: 'unavailable',
        fetchedAt: nowIso,
        periodStart: periodStartIso,
        periodEnd: periodEndIso,
        bucketName,
        reason: `Cloudflare API error: ${msg}`,
      };
    }

    const account = json.data?.viewer?.accounts?.[0];
    if (!account) {
      return {
        available: false,
        source: 'unavailable',
        fetchedAt: nowIso,
        periodStart: periodStartIso,
        periodEnd: periodEndIso,
        bucketName,
        reason: 'No R2 analytics data returned for this account ID and date range.',
      };
    }

    const storageRows = account.r2StorageAdaptiveGroups || [];
    let maxPayload = 0;
    let maxMeta = 0;
    let maxCount = 0;
    let sumPayload = 0;
    for (const row of storageRows) {
      const payload = Number(row.max?.payloadSize || 0);
      const meta = Number(row.max?.metadataSize || 0);
      const count = Number(row.max?.objectCount || 0);
      sumPayload += payload;
      if (payload > maxPayload) maxPayload = payload;
      if (meta > maxMeta) maxMeta = meta;
      if (count > maxCount) maxCount = count;
    }
    const averageGb =
      storageRows.length > 0
        ? sumPayload / storageRows.length / (1024 * 1024 * 1024)
        : 0;

    const opRows = account.r2OperationsAdaptiveGroups || [];
    const byAction: Record<string, number> = {};
    let classA = 0;
    let classB = 0;
    let total = 0;
    for (const row of opRows) {
      const action = String(row.dimensions?.actionType || 'Unknown');
      const count = Number(row.sum?.requests || 0);
      if (count <= 0) continue;
      byAction[action] = (byAction[action] || 0) + count;
      total += count;
      if (CLASS_A_ACTIONS.has(action)) classA += count;
      else if (CLASS_B_ACTIONS.has(action)) classB += count;
    }

    const result: CloudflareR2ProviderMetrics = {
      available: true,
      source: 'cloudflare_api',
      fetchedAt: nowIso,
      periodStart: periodStartIso,
      periodEnd: periodEndIso,
      bucketName,
      storage: {
        payloadSizeBytes: maxPayload,
        metadataSizeBytes: maxMeta,
        objectCount: maxCount,
        averageGb: Number(averageGb.toFixed(6)),
      },
      operations: {
        classA,
        classB,
        total,
        byAction,
      },
    };

    metricsCache = {
      key: cacheKey,
      expiresAt: Date.now() + 5 * 60 * 1000, // 5 minute cache
      data: result,
    };
    return result;
  } catch {
    return {
      available: false,
      source: 'unavailable',
      fetchedAt: nowIso,
      periodStart: periodStartIso,
      periodEnd: periodEndIso,
      bucketName,
      reason: 'Could not reach Cloudflare Analytics API (timeout or network restriction).',
    };
  } finally {
    clearTimeout(timeout);
  }
}
