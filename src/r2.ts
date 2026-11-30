import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  CopyObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadConfig } from './config';
import { buildPublicUrl, encodeS3KeyPath } from './utils/path';

const cfg = loadConfig();

// Default R2 client from .env
export const r2 = new S3Client({
  region: 'auto',
  endpoint: cfg.endpoint,
  credentials: {
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
  },
});

// Bounded cache for dynamic R2 clients (prevents socket/memory leaks)
const MAX_CACHED_CLIENTS = 16;
const clientCache = new Map<string, S3Client>();

export function createR2Client(config: {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
}): S3Client {
  const cleanEndpoint = config.endpoint.replace(/\/+$/, '');
  const cacheKey = `${cleanEndpoint}|${config.accessKeyId}|${config.secretAccessKey}`;
  const existing = clientCache.get(cacheKey);
  if (existing) return existing;

  if (clientCache.size >= MAX_CACHED_CLIENTS) {
    const oldestKey = clientCache.keys().next().value;
    if (oldestKey) {
      clientCache.get(oldestKey)?.destroy();
      clientCache.delete(oldestKey);
    }
  }

  const client = new S3Client({
    region: 'auto',
    endpoint: cleanEndpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  clientCache.set(cacheKey, client);
  return client;
}

export async function createUploadUrl(
  key: string,
  contentType: string,
  cacheControl?: string,
  client?: S3Client,
  bucket?: string,
  expiresIn?: number
) {
  const cmd = new PutObjectCommand({
    Bucket: bucket || cfg.bucket,
    Key: key,
    ContentType: contentType,
    CacheControl: cacheControl ?? 'public, max-age=31536000, immutable',
  });
  const ttl = expiresIn ?? cfg.presignExpiresIn;
  return getSignedUrl(client || r2, cmd, { expiresIn: ttl });
}

export async function createDownloadUrl(
  key: string,
  options?: {
    expiresIn?: number;
    download?: boolean;
    filename?: string;
  },
  client?: S3Client,
  bucket?: string
) {
  const ttl = Math.min(604800, Math.max(60, options?.expiresIn ?? 3600));
  let contentDisposition: string | undefined;
  if (options?.download) {
    const rawName = options.filename || key.split('/').pop() || 'download';
    const safeAscii = rawName.replace(/["\\\r\n]/g, '_');
    contentDisposition = `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(rawName)}`;
  }

  const cmd = new GetObjectCommand({
    Bucket: bucket || cfg.bucket,
    Key: key,
    ResponseContentDisposition: contentDisposition,
  });
  return getSignedUrl(client || r2, cmd, { expiresIn: ttl });
}

export async function listObjects(
  params: {
    prefix?: string;
    maxKeys?: number;
    continuationToken?: string;
    delimiter?: string;
  },
  client?: S3Client,
  bucket?: string
) {
  const { prefix = '', maxKeys = 100, continuationToken, delimiter } = params;
  return (client || r2).send(new ListObjectsV2Command({
    Bucket: bucket || cfg.bucket,
    Prefix: prefix,
    MaxKeys: maxKeys,
    ContinuationToken: continuationToken,
    Delimiter: delimiter || undefined,
  }));
}

export async function deleteObject(key: string, client?: S3Client, bucket?: string) {
  return (client || r2).send(new DeleteObjectCommand({ Bucket: bucket || cfg.bucket, Key: key }));
}

export async function deleteObjects(
  keys: string[],
  client?: S3Client,
  bucket?: string
): Promise<{ ok: boolean; deletedCount: number; errors: Array<{ key?: string; message?: string }> }> {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  if (!uniqueKeys.length) {
    return { ok: true, deletedCount: 0, errors: [] };
  }

  const bucketName = bucket || cfg.bucket;
  const s3 = client || r2;
  const errors: Array<{ key?: string; message?: string }> = [];
  let deletedCount = 0;

  // S3 / R2 DeleteObjects supports at most 1000 keys per batch
  const CHUNK_SIZE = 1000;
  for (let i = 0; i < uniqueKeys.length; i += CHUNK_SIZE) {
    const chunk = uniqueKeys.slice(i, i + CHUNK_SIZE);
    const res = await s3.send(new DeleteObjectsCommand({
      Bucket: bucketName,
      Delete: {
        Objects: chunk.map((Key) => ({ Key })),
        Quiet: false,
      },
    }));
    deletedCount += res.Deleted?.length ?? 0;
    if (res.Errors?.length) {
      for (const err of res.Errors) {
        errors.push({ key: err.Key, message: err.Message || err.Code || 'Delete failed' });
      }
    }
  }

  return { ok: errors.length === 0, deletedCount, errors };
}

export async function copyObject(oldKey: string, newKey: string, client?: S3Client, bucket?: string) {
  const bucketName = bucket || cfg.bucket;
  const encodedSource = `${encodeURIComponent(bucketName)}/${encodeS3KeyPath(oldKey)}`;
  return (client || r2).send(new CopyObjectCommand({
    Bucket: bucketName,
    Key: newKey,
    CopySource: encodedSource,
    MetadataDirective: 'COPY',
  }));
}

export async function renameObject(oldKey: string, newKey: string, client?: S3Client, bucket?: string) {
  if (oldKey === newKey) {
    return { ok: true, skipped: true };
  }
  await copyObject(oldKey, newKey, client, bucket);
  await deleteObject(oldKey, client, bucket);
  return { ok: true, skipped: false };
}

export async function headObject(key: string, client?: S3Client, bucket?: string) {
  return (client || r2).send(new HeadObjectCommand({ Bucket: bucket || cfg.bucket, Key: key }));
}

export async function checkR2Connection(client?: S3Client, bucket?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await (client || r2).send(new ListObjectsV2Command({
      Bucket: bucket || cfg.bucket,
      MaxKeys: 1,
    }));
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'R2 connection failed' };
  }
}

export function publicUrlFor(key: string, publicBaseUrl?: string) {
  return buildPublicUrl(publicBaseUrl || cfg.publicBaseUrl, key);
}
