import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  CopyObjectCommand,
  HeadObjectCommand,
  GetBucketLifecycleConfigurationCommand,
  PutBucketLifecycleConfigurationCommand,
  type LifecycleRule,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadConfig } from './config';
import {
  buildPublicUrl,
  computeTempExpiration,
  encodeS3KeyPath,
  getManagedTempLifecycleSpecs,
  isAccessDeniedError,
  isNoSuchLifecycleError,
  normalizeTempRoot,
  type TempTtlTier,
} from './utils/path';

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

// ---------- Temporary Mode: Full Prefix Scan, Cleanup & R2 Lifecycle ----------

type ListedTempItem = {
  key: string;
  size: number;
  lastModified: Date | null;
};

async function listAllObjectsByPrefix(
  prefix: string,
  client?: S3Client,
  bucket?: string,
  maxTotal = 10000
): Promise<{ items: ListedTempItem[]; truncated: boolean }> {
  const s3 = client || r2;
  const bucketName = bucket || cfg.bucket;
  const items: ListedTempItem[] = [];
  let continuationToken: string | undefined;
  let truncated = false;

  while (items.length < maxTotal) {
    const res = await s3.send(new ListObjectsV2Command({
      Bucket: bucketName,
      Prefix: prefix,
      MaxKeys: Math.min(1000, maxTotal - items.length),
      ContinuationToken: continuationToken,
    }));

    for (const o of res.Contents ?? []) {
      if (o.Key) {
        items.push({
          key: o.Key,
          size: o.Size ?? 0,
          lastModified: o.LastModified ?? null,
        });
      }
    }

    if (res.IsTruncated && res.NextContinuationToken) {
      continuationToken = res.NextContinuationToken;
    } else {
      break;
    }
  }

  if (items.length >= maxTotal && continuationToken) {
    truncated = true;
  }

  return { items, truncated };
}

export async function getTempSummary(
  tempRoot?: string,
  client?: S3Client,
  bucket?: string
) {
  const root = normalizeTempRoot(tempRoot || cfg.tempPrefix);
  const scanPrefix = `${root}/`;
  const { items, truncated } = await listAllObjectsByPrefix(scanPrefix, client, bucket);
  const nowMs = Date.now();

  const byTier: Record<string, { count: number; size: number; expiredCount: number }> = {
    '1d': { count: 0, size: 0, expiredCount: 0 },
    '7d': { count: 0, size: 0, expiredCount: 0 },
    '30d': { count: 0, size: 0, expiredCount: 0 },
    other: { count: 0, size: 0, expiredCount: 0 },
  };

  let totalCount = 0;
  let totalSize = 0;
  let expiredCount = 0;
  let expiredSize = 0;

  for (const item of items) {
    totalCount++;
    totalSize += item.size;
    const exp = computeTempExpiration(item.key, item.lastModified, root, nowMs);
    const bucketKey = exp.tier || 'other';
    byTier[bucketKey].count++;
    byTier[bucketKey].size += item.size;
    if (exp.expired) {
      expiredCount++;
      expiredSize += item.size;
      byTier[bucketKey].expiredCount++;
    }
  }

  return {
    tempRoot: root,
    tempPrefix: scanPrefix,
    totalCount,
    totalSize,
    expiredCount,
    expiredSize,
    byTier,
    truncated,
  };
}

export async function cleanupTempObjects(
  params: {
    mode: 'expired' | 'all';
    tempRoot?: string;
    tier?: TempTtlTier;
  },
  client?: S3Client,
  bucket?: string
) {
  const root = normalizeTempRoot(params.tempRoot || cfg.tempPrefix);
  const scanPrefix = params.tier ? `${root}/${params.tier}/` : `${root}/`;
  const { items } = await listAllObjectsByPrefix(scanPrefix, client, bucket);
  const nowMs = Date.now();

  const targets = params.mode === 'all'
    ? items
    : items.filter((it) => computeTempExpiration(it.key, it.lastModified, root, nowMs).expired);

  if (!targets.length) {
    return {
      ok: true,
      mode: params.mode,
      tempRoot: root,
      deletedCount: 0,
      freedBytes: 0,
      remainingCount: items.length,
      errors: [],
    };
  }

  const keys = targets.map((t) => t.key);
  const result = await deleteObjects(keys, client, bucket);
  const failedSet = new Set(result.errors.map((e) => e.key).filter(Boolean));
  const freedBytes = targets
    .filter((t) => !failedSet.has(t.key))
    .reduce((acc, t) => acc + t.size, 0);

  return {
    ok: result.ok,
    mode: params.mode,
    tempRoot: root,
    deletedCount: result.deletedCount,
    freedBytes,
    remainingCount: Math.max(0, items.length - result.deletedCount),
    errors: result.errors,
  };
}

function getRulePrefix(rule: LifecycleRule): string {
  const filterPrefix = rule.Filter?.Prefix;
  if (typeof filterPrefix === 'string') return filterPrefix;
  const legacyPrefix = (rule as any).Prefix;
  if (typeof legacyPrefix === 'string') return legacyPrefix;
  return '';
}

export async function getTempLifecycleStatus(
  tempRoot?: string,
  client?: S3Client,
  bucket?: string
) {
  const root = normalizeTempRoot(tempRoot || cfg.tempPrefix);
  const specs = getManagedTempLifecycleSpecs(root);
  const bucketName = bucket || cfg.bucket;
  const s3 = client || r2;

  let existingRules: LifecycleRule[] = [];
  try {
    const res = await s3.send(new GetBucketLifecycleConfigurationCommand({ Bucket: bucketName }));
    existingRules = res.Rules ?? [];
  } catch (err: any) {
    if (isNoSuchLifecycleError(err)) {
      existingRules = [];
    } else if (isAccessDeniedError(err)) {
      return {
        ok: true,
        supported: false,
        permissionDenied: true,
        configured: false,
        tempRoot: root,
        bucket: bucketName,
        activeTiers: [] as TempTtlTier[],
        missingTiers: specs.map((s) => s.tier),
        specs,
        totalBucketRules: 0,
        error: '当前 R2 API Token 缺少 Bucket 级配置读取权限（需要 Admin Read & Write）',
      };
    } else {
      throw err;
    }
  }

  const activeTiers: TempTtlTier[] = [];
  const missingTiers: TempTtlTier[] = [];

  for (const spec of specs) {
    const matched = existingRules.some((rule) => {
      if (rule.Status !== 'Enabled') return false;
      const pfx = getRulePrefix(rule);
      const days = rule.Expiration?.Days;
      if (typeof days !== 'number' || days <= 0) return false;
      return (rule.ID === spec.id || pfx === spec.prefix) && days <= spec.days;
    });
    if (matched) activeTiers.push(spec.tier);
    else missingTiers.push(spec.tier);
  }

  return {
    ok: true,
    supported: true,
    permissionDenied: false,
    configured: missingTiers.length === 0,
    tempRoot: root,
    bucket: bucketName,
    activeTiers,
    missingTiers,
    specs,
    totalBucketRules: existingRules.length,
  };
}

export async function ensureTempLifecycleRules(
  tempRoot?: string,
  client?: S3Client,
  bucket?: string
) {
  const root = normalizeTempRoot(tempRoot || cfg.tempPrefix);
  const specs = getManagedTempLifecycleSpecs(root);
  const bucketName = bucket || cfg.bucket;
  const s3 = client || r2;

  let existingRules: LifecycleRule[] = [];
  try {
    const res = await s3.send(new GetBucketLifecycleConfigurationCommand({ Bucket: bucketName }));
    existingRules = res.Rules ?? [];
  } catch (err: any) {
    if (isNoSuchLifecycleError(err)) {
      existingRules = [];
    } else if (isAccessDeniedError(err)) {
      return {
        ok: false,
        permissionDenied: true,
        configured: false,
        tempRoot: root,
        bucket: bucketName,
        specs,
        error: '当前 R2 API Token 无权修改 Bucket 生命周期规则，请使用 Admin Read & Write Token 或在 Cloudflare 控制台手动添加',
      };
    } else {
      throw err;
    }
  }

  const managedIds = new Set(specs.map((s) => s.id));
  const managedPrefixes = new Set(specs.map((s) => s.prefix));

  // Preserve all non-managed bucket lifecycle rules untouched
  const preservedRules = existingRules.filter((rule) => {
    if (rule.ID && managedIds.has(rule.ID)) return false;
    const pfx = getRulePrefix(rule);
    if (managedPrefixes.has(pfx) && rule.Expiration?.Days !== undefined && !rule.Transitions?.length) {
      return false;
    }
    return true;
  });

  const newManagedRules: LifecycleRule[] = specs.map((spec) => ({
    ID: spec.id,
    Status: 'Enabled',
    Filter: { Prefix: spec.prefix },
    Expiration: { Days: spec.days },
  }));

  const mergedRules = [...preservedRules, ...newManagedRules];

  try {
    await s3.send(new PutBucketLifecycleConfigurationCommand({
      Bucket: bucketName,
      LifecycleConfiguration: { Rules: mergedRules },
    }));
  } catch (err: any) {
    if (isAccessDeniedError(err)) {
      return {
        ok: false,
        permissionDenied: true,
        configured: false,
        tempRoot: root,
        bucket: bucketName,
        specs,
        error: '当前 R2 API Token 无权写入 Bucket 生命周期规则，请在 Cloudflare 控制台或使用 Wrangler 手动配置',
      };
    }
    throw err;
  }

  return {
    ok: true,
    permissionDenied: false,
    configured: true,
    tempRoot: root,
    bucket: bucketName,
    activeTiers: specs.map((s) => s.tier),
    missingTiers: [] as TempTtlTier[],
    specs,
    totalBucketRules: mergedRules.length,
  };
}
