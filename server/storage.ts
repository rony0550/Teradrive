import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'stream';
import fs from 'fs';
import path from 'path';

export type StorageBackend = 'r2' | 'local';
export type R2OpClass = 'class_a' | 'class_b' | 'free';

export interface R2OperationEvent {
  action: 'PutObject' | 'CopyObject' | 'DeleteObject' | 'HeadObject' | 'GetObject' | 'PresignPut';
  opClass: R2OpClass;
  objectKey: string;
  success: boolean;
  bytes?: number;
  errorCode?: string;
}

type R2OperationObserver = (event: R2OperationEvent) => void;
let r2OperationObserver: R2OperationObserver | null = null;

export function setR2OperationObserver(observer: R2OperationObserver | null): void {
  r2OperationObserver = observer;
}

function emitR2Op(event: R2OperationEvent): void {
  if (!r2OperationObserver) return;
  try {
    r2OperationObserver(event);
  } catch {
    /* never interrupt storage I/O due to telemetry observer */
  }
}

export interface R2ConfigStatus {
  enabled: boolean;
  bucket: string | null;
  accountIdMasked: string | null;
  presignedUploadsEnabled: boolean;
}

const R2_ACCOUNT_ID = (process.env.R2_ACCOUNT_ID || '').trim();
const R2_ACCESS_KEY_ID = (process.env.R2_ACCESS_KEY_ID || '').trim();
const R2_SECRET_ACCESS_KEY = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
const R2_BUCKET_NAME = (process.env.R2_BUCKET_NAME || '').trim();
const R2_PRESIGNED_UPLOADS = (process.env.R2_PRESIGNED_UPLOADS || '').trim().toLowerCase() === 'true';

const r2Enabled = Boolean(
  R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME
);

const s3Client: S3Client | null = r2Enabled
  ? new S3Client({
      region: 'auto',
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    })
  : null;

export function isR2Enabled(): boolean {
  return r2Enabled && s3Client !== null;
}

export function isR2PresignedEnabled(): boolean {
  return isR2Enabled() && R2_PRESIGNED_UPLOADS;
}

export function getActiveStorageBackend(): StorageBackend {
  return isR2Enabled() ? 'r2' : 'local';
}

export function getR2Status(): R2ConfigStatus {
  const masked =
    R2_ACCOUNT_ID.length > 6
      ? `${R2_ACCOUNT_ID.slice(0, 4)}…${R2_ACCOUNT_ID.slice(-4)}`
      : R2_ACCOUNT_ID
        ? '****'
        : null;
  return {
    enabled: isR2Enabled(),
    bucket: isR2Enabled() ? R2_BUCKET_NAME : null,
    accountIdMasked: masked,
    presignedUploadsEnabled: isR2PresignedEnabled(),
  };
}

export function getR2BlobKey(storageKey: string): string {
  return `blobs/${storageKey}.bin`;
}

export function getR2VersionKey(storageKey: string, versionId: string): string {
  return `versions/${storageKey}/${versionId}.bin`;
}

export function getR2SystemKey(fileName: string): string {
  return `_system/${fileName}`;
}

export async function getR2PresignedPutUrl(
  objectKey: string,
  contentType: string,
  expiresInSeconds = 900
): Promise<string> {
  if (!s3Client || !isR2Enabled()) {
    throw new Error('Cloudflare R2 is not configured');
  }
  const cmd = new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
    ContentType: contentType || 'application/octet-stream',
  });
  return getSignedUrl(s3Client, cmd, { expiresIn: expiresInSeconds });
}

export async function putObjectFromFile(
  objectKey: string,
  localFilePath: string,
  contentType: string
): Promise<void> {
  if (!s3Client || !isR2Enabled()) {
    throw new Error('Cloudflare R2 is not configured');
  }
  const stream = fs.createReadStream(localFilePath);
  const stat = fs.statSync(localFilePath);
  try {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: objectKey,
        Body: stream,
        ContentLength: stat.size,
        ContentType: contentType || 'application/octet-stream',
      })
    );
    emitR2Op({ action: 'PutObject', opClass: 'class_a', objectKey, success: true, bytes: stat.size });
  } catch (err) {
    emitR2Op({
      action: 'PutObject',
      opClass: 'class_a',
      objectKey,
      success: false,
      bytes: stat.size,
      errorCode: err instanceof Error ? err.name : 'Error',
    });
    throw err;
  }
}

export async function putObjectFromBuffer(
  objectKey: string,
  buffer: Buffer,
  contentType: string
): Promise<void> {
  if (!s3Client || !isR2Enabled()) {
    throw new Error('Cloudflare R2 is not configured');
  }
  try {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: objectKey,
        Body: buffer,
        ContentLength: buffer.byteLength,
        ContentType: contentType || 'application/octet-stream',
      })
    );
    emitR2Op({ action: 'PutObject', opClass: 'class_a', objectKey, success: true, bytes: buffer.byteLength });
  } catch (err) {
    emitR2Op({
      action: 'PutObject',
      opClass: 'class_a',
      objectKey,
      success: false,
      bytes: buffer.byteLength,
      errorCode: err instanceof Error ? err.name : 'Error',
    });
    throw err;
  }
}

export async function readR2Json<T>(objectKey: string): Promise<T | null> {
  if (!s3Client || !isR2Enabled()) return null;
  try {
    const obj = await getR2ObjectStream(objectKey);
    const chunks: Buffer[] = [];
    for await (const chunk of obj.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString('utf-8');
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function writeR2Json(objectKey: string, data: unknown): Promise<void> {
  if (!s3Client || !isR2Enabled()) return;
  const buf = Buffer.from(JSON.stringify(data), 'utf-8');
  await putObjectFromBuffer(objectKey, buf, 'application/json');
}

export async function copyR2Object(srcKey: string, destKey: string): Promise<void> {
  if (!s3Client || !isR2Enabled()) {
    throw new Error('Cloudflare R2 is not configured');
  }
  try {
    await s3Client.send(
      new CopyObjectCommand({
        Bucket: R2_BUCKET_NAME,
        CopySource: `${R2_BUCKET_NAME}/${encodeURI(srcKey)}`,
        Key: destKey,
      })
    );
    emitR2Op({ action: 'CopyObject', opClass: 'class_a', objectKey: destKey, success: true });
  } catch (err) {
    emitR2Op({
      action: 'CopyObject',
      opClass: 'class_a',
      objectKey: destKey,
      success: false,
      errorCode: err instanceof Error ? err.name : 'Error',
    });
    throw err;
  }
}

export async function deleteR2Object(objectKey: string): Promise<void> {
  if (!s3Client || !isR2Enabled()) return;
  try {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: objectKey,
      })
    );
    emitR2Op({ action: 'DeleteObject', opClass: 'free', objectKey, success: true });
  } catch (err) {
    emitR2Op({
      action: 'DeleteObject',
      opClass: 'free',
      objectKey,
      success: false,
      errorCode: err instanceof Error ? err.name : 'Error',
    });
  }
}

export async function headR2Object(objectKey: string): Promise<{ size: number } | null> {
  if (!s3Client || !isR2Enabled()) return null;
  try {
    const out = await s3Client.send(
      new HeadObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: objectKey,
      })
    );
    emitR2Op({ action: 'HeadObject', opClass: 'class_b', objectKey, success: true });
    return { size: Number(out.ContentLength || 0) };
  } catch (err) {
    emitR2Op({
      action: 'HeadObject',
      opClass: 'class_b',
      objectKey,
      success: false,
      errorCode: err instanceof Error ? err.name : 'Error',
    });
    return null;
  }
}

export async function getR2ObjectStream(
  objectKey: string,
  range?: string
): Promise<{
  stream: Readable;
  contentLength: number;
  contentRange?: string;
  statusCode: 200 | 206;
}> {
  if (!s3Client || !isR2Enabled()) {
    throw new Error('Cloudflare R2 is not configured');
  }
  try {
    const out = await s3Client.send(
      new GetObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: objectKey,
        Range: range || undefined,
      })
    );
    if (!out.Body) {
      throw new Error('Empty response from Cloudflare R2');
    }
    const contentLength = Number(out.ContentLength || 0);
    emitR2Op({ action: 'GetObject', opClass: 'class_b', objectKey, success: true, bytes: contentLength });
    const statusCode: 200 | 206 = out.ContentRange ? 206 : 200;
    return {
      stream: out.Body as Readable,
      contentLength,
      contentRange: out.ContentRange || undefined,
      statusCode,
    };
  } catch (err) {
    emitR2Op({
      action: 'GetObject',
      opClass: 'class_b',
      objectKey,
      success: false,
      errorCode: err instanceof Error ? err.name : 'Error',
    });
    throw err;
  }
}

export async function readR2ObjectHead(
  objectKey: string,
  maxBytes: number
): Promise<{ text: string; truncated: boolean; totalBytes: number }> {
  const head = await headR2Object(objectKey);
  if (!head) {
    throw new Error('Object not found in Cloudflare R2');
  }
  const end = Math.max(0, Math.min(head.size - 1, maxBytes - 1));
  const range = head.size > 0 ? `bytes=0-${end}` : undefined;
  const obj = await getR2ObjectStream(objectKey, range);
  const chunks: Buffer[] = [];
  for await (const chunk of obj.stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const buf = Buffer.concat(chunks);
  return {
    text: buf.toString('utf-8'),
    truncated: head.size > maxBytes,
    totalBytes: head.size,
  };
}

export function safeUnlink(filePath: string): void {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    /* ignore */
  }
}

export function ensureLocalParent(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}
