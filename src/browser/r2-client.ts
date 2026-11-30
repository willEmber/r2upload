/**
 * Browser-side R2 client for standalone desktop app
 * Directly communicates with Cloudflare R2 using AWS SDK v3
 */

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
import {
  buildPublicUrl,
  buildTempObjectKey,
  computeTempExpiration,
  encodeS3KeyPath,
  extractExtension,
  getManagedTempLifecycleSpecs,
  inferContentType,
  isAccessDeniedError,
  isNoSuchLifecycleError,
  normalizePrefix,
  normalizeTempRoot,
  sanitizeFilename,
  sanitizeRelativeDir,
  type TempTtlTier,
} from '../utils/path';

export interface R2Config {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl?: string;
}

let r2Client: S3Client | null = null;
let currentConfig: R2Config | null = null;

function randomHex(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

// Generates a collision-resistant key matching backend structure:
// {prefix?}/{yyyy}/{mm}/{hash16}/{hash40}.{ext}
function generateHashKey(filename: string, prefix?: string): string {
  const now = new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = pad2(now.getUTCMonth() + 1);
  const ext = extractExtension(filename);
  const hash16 = randomHex(8);
  const hash40 = randomHex(20);
  const baseName = ext ? `${hash40}.${ext}` : hash40;
  const cleanPrefix = normalizePrefix(prefix);
  return [cleanPrefix, yyyy, mm, hash16, baseName].filter(Boolean).join('/');
}

function assertReady(): { client: S3Client; config: R2Config } {
  if (!r2Client || !currentConfig) {
    throw new Error('R2 客户端未初始化，请先在设置中配置 R2 凭证。');
  }
  return { client: r2Client, config: currentConfig };
}

export function initR2Client(config: R2Config): S3Client {
  if (r2Client) {
    try {
      r2Client.destroy();
    } catch {
      // ignore
    }
  }

  const normalized: R2Config = {
    endpoint: config.endpoint.trim().replace(/\/+$/, ''),
    accessKeyId: config.accessKeyId.trim(),
    secretAccessKey: config.secretAccessKey.trim(),
    bucket: config.bucket.trim(),
    publicBaseUrl: config.publicBaseUrl?.trim().replace(/\/+$/, '') || undefined,
  };

  currentConfig = normalized;
  r2Client = new S3Client({
    region: 'auto',
    endpoint: normalized.endpoint,
    credentials: {
      accessKeyId: normalized.accessKeyId,
      secretAccessKey: normalized.secretAccessKey,
    },
  });
  return r2Client;
}

export function resetR2Client(): void {
  if (r2Client) {
    try {
      r2Client.destroy();
    } catch {
      // ignore
    }
  }
  r2Client = null;
  currentConfig = null;
}

export function getR2Client(): S3Client | null {
  return r2Client;
}

export function getConfig(): R2Config | null {
  return currentConfig;
}

export function isConfigured(): boolean {
  return r2Client !== null && currentConfig !== null;
}

export async function createUploadUrl(
  filename: string,
  contentType: string,
  options?: {
    prefix?: string;
    relativePath?: string;
    strategy?: 'hash' | 'original';
    cacheControl?: string;
    expiresIn?: number;
    temporary?: boolean;
    tempTtl?: TempTtlTier;
    tempPrefix?: string;
  }
): Promise<{
  key: string;
  url: string;
  contentType: string;
  publicUrl: string | null;
  temporary: boolean;
  tempTtl: TempTtlTier | null;
  cacheControl: string;
}> {
  const { client, config } = assertReady();
  const resolvedType = inferContentType(filename, contentType);

  let key: string;
  let cacheControl: string;

  if (options?.temporary) {
    const ttl: TempTtlTier = options.tempTtl || '1d';
    key = buildTempObjectKey({
      tempRoot: options.tempPrefix,
      ttl,
      shortId: randomHex(4),
      filename,
      relativePath: options.relativePath,
    });
    cacheControl = options.cacheControl ?? 'no-store';
  } else {
    const strategy = options?.strategy || 'hash';
    const cleanPrefix = normalizePrefix(options?.prefix);
    const relDir = sanitizeRelativeDir(options?.relativePath);
    const combinedPrefix = [cleanPrefix, relDir].filter(Boolean).join('/');

    if (strategy === 'original') {
      const sanitized = sanitizeFilename(filename);
      key = combinedPrefix ? `${combinedPrefix}/${sanitized}` : sanitized;
    } else {
      key = generateHashKey(filename, combinedPrefix);
    }
    cacheControl = options?.cacheControl ?? 'public, max-age=31536000, immutable';
  }

  const cmd = new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    ContentType: resolvedType,
    CacheControl: cacheControl,
  });

  const ttlSeconds = Math.min(3600, Math.max(30, options?.expiresIn ?? 300));
  const url = await getSignedUrl(client, cmd, { expiresIn: ttlSeconds });
  const publicUrl = buildPublicUrl(config.publicBaseUrl, key);

  return {
    key,
    url,
    contentType: resolvedType,
    publicUrl,
    temporary: Boolean(options?.temporary),
    tempTtl: options?.temporary ? (options.tempTtl || '1d') : null,
    cacheControl,
  };
}

export async function createDownloadUrl(
  key: string,
  options?: {
    expiresIn?: number;
    download?: boolean;
    filename?: string;
  }
): Promise<{ key: string; url: string; expiresIn: number }> {
  const { client, config } = assertReady();
  const expiresIn = Math.min(604800, Math.max(60, options?.expiresIn ?? 3600));

  let contentDisposition: string | undefined;
  if (options?.download) {
    const rawName = options.filename || key.split('/').pop() || 'download';
    const safeAscii = rawName.replace(/["\\\r\n]/g, '_');
    contentDisposition = `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(rawName)}`;
  }

  const cmd = new GetObjectCommand({
    Bucket: config.bucket,
    Key: key,
    ResponseContentDisposition: contentDisposition,
  });

  const url = await getSignedUrl(client, cmd, { expiresIn });
  return { key, url, expiresIn };
}

export async function listObjects(params: {
  prefix?: string;
  maxKeys?: number;
  continuationToken?: string;
  delimiter?: string;
}) {
  const { client, config } = assertReady();

  const { prefix = '', maxKeys = 100, continuationToken, delimiter } = params;
  const res = await client.send(
    new ListObjectsV2Command({
      Bucket: config.bucket,
      Prefix: prefix,
      MaxKeys: maxKeys,
      ContinuationToken: continuationToken,
      Delimiter: delimiter || undefined,
    })
  );

  const commonPrefixes = (res.CommonPrefixes ?? [])
    .map((cp) => cp.Prefix)
    .filter((p): p is string => Boolean(p));

  return {
    isTruncated: res.IsTruncated ?? false,
    nextContinuationToken: res.NextContinuationToken ?? null,
    keyCount: res.KeyCount ?? 0,
    commonPrefixes,
    contents: (res.Contents ?? [])
      .filter((o) => Boolean(o.Key))
      .map((o) => ({
        key: o.Key!,
        size: o.Size ?? 0,
        eTag: o.ETag ?? null,
        lastModified: o.LastModified ?? null,
        storageClass: o.StorageClass ?? null,
        publicUrl: buildPublicUrl(config.publicBaseUrl, o.Key!),
      })),
    prefix: res.Prefix ?? prefix,
    delimiter: res.Delimiter ?? delimiter ?? null,
    publicBaseUrl: config.publicBaseUrl || null,
  };
}

export async function deleteObject(key: string) {
  const { client, config } = assertReady();
  await client.send(
    new DeleteObjectCommand({
      Bucket: config.bucket,
      Key: key,
    })
  );
  return { ok: true };
}

export async function deleteObjects(keys: string[]) {
  const { client, config } = assertReady();
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  if (!uniqueKeys.length) {
    return { ok: true, count: 0, errors: [] };
  }

  const errors: Array<{ key?: string; message?: string }> = [];
  let deletedCount = 0;

  const CHUNK_SIZE = 1000;
  for (let i = 0; i < uniqueKeys.length; i += CHUNK_SIZE) {
    const chunk = uniqueKeys.slice(i, i + CHUNK_SIZE);
    const res = await client.send(
      new DeleteObjectsCommand({
        Bucket: config.bucket,
        Delete: {
          Objects: chunk.map((Key) => ({ Key })),
          Quiet: false,
        },
      })
    );
    deletedCount += res.Deleted?.length ?? 0;
    if (res.Errors?.length) {
      for (const err of res.Errors) {
        errors.push({ key: err.Key, message: err.Message || err.Code || 'Delete failed' });
      }
    }
  }

  return { ok: errors.length === 0, count: deletedCount, errors };
}

export async function copyObject(oldKey: string, newKey: string) {
  const { client, config } = assertReady();
  const encodedSource = `${encodeURIComponent(config.bucket)}/${encodeS3KeyPath(oldKey)}`;
  await client.send(
    new CopyObjectCommand({
      Bucket: config.bucket,
      Key: newKey,
      CopySource: encodedSource,
      MetadataDirective: 'COPY',
    })
  );
  return { ok: true };
}

export async function renameObject(oldKey: string, newKey: string) {
  const cleanNewKey = newKey.trim().replace(/^\/+/, '');
  if (!cleanNewKey) {
    throw new Error('新文件路径不能为空');
  }
  if (oldKey === cleanNewKey) {
    return { ok: true, skipped: true, key: cleanNewKey, publicUrl: publicUrlFor(cleanNewKey) };
  }
  await copyObject(oldKey, cleanNewKey);
  await deleteObject(oldKey);
  return { ok: true, skipped: false, key: cleanNewKey, publicUrl: publicUrlFor(cleanNewKey) };
}

export async function batchMoveOrCopy(
  action: 'move' | 'copy',
  keys: string[],
  targetPrefix: string
) {
  assertReady();
  const cleanTarget = normalizePrefix(targetPrefix);
  const items: Array<{ from: string; to: string }> = [];
  const skipped: Array<{ key: string; reason: string }> = [];
  const errors: Array<{ key: string; message: string }> = [];
  const seenDestinations = new Set<string>();

  for (const k of keys) {
    const file = k.split('/').pop() || k;
    const to = cleanTarget ? `${cleanTarget}/${file}` : file;

    if (to === k) {
      skipped.push({ key: k, reason: '目标路径与原路径相同' });
      continue;
    }
    if (seenDestinations.has(to)) {
      skipped.push({ key: k, reason: `存在同名文件冲突: ${to}` });
      continue;
    }
    seenDestinations.add(to);

    try {
      if (action === 'copy') {
        await copyObject(k, to);
      } else {
        await renameObject(k, to);
      }
      items.push({ from: k, to });
    } catch (e: any) {
      errors.push({ key: k, message: e?.message || String(e) });
    }
  }

  return { ok: errors.length === 0, items, skipped, errors };
}

export async function headObject(key: string) {
  const { client, config } = assertReady();
  const h = await client.send(
    new HeadObjectCommand({
      Bucket: config.bucket,
      Key: key,
    })
  );

  return {
    key,
    contentLength: h.ContentLength ?? null,
    eTag: h.ETag ?? null,
    contentType: h.ContentType ?? null,
    lastModified: h.LastModified ?? null,
    metadata: h.Metadata ?? {},
    cacheControl: h.CacheControl ?? null,
    publicUrl: buildPublicUrl(config.publicBaseUrl, key),
  };
}

export function publicUrlFor(key: string): string | null {
  return buildPublicUrl(currentConfig?.publicBaseUrl, key);
}

// ---------- Temporary Mode: Summary, Cleanup & R2 Lifecycle ----------

async function listAllObjectsByPrefix(prefix: string, maxTotal = 10000) {
  const { client, config } = assertReady();
  const items: Array<{ key: string; size: number; lastModified: Date | null }> = [];
  let continuationToken: string | undefined;
  let truncated = false;

  while (items.length < maxTotal) {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: config.bucket,
        Prefix: prefix,
        MaxKeys: Math.min(1000, maxTotal - items.length),
        ContinuationToken: continuationToken,
      })
    );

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

export async function getTempSummary(tempRoot?: string) {
  const root = normalizeTempRoot(tempRoot);
  const scanPrefix = `${root}/`;
  const { items, truncated } = await listAllObjectsByPrefix(scanPrefix);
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

export async function cleanupTempObjects(params: {
  mode: 'expired' | 'all';
  tempRoot?: string;
  tier?: TempTtlTier;
}) {
  const root = normalizeTempRoot(params.tempRoot);
  const scanPrefix = params.tier ? `${root}/${params.tier}/` : `${root}/`;
  const { items } = await listAllObjectsByPrefix(scanPrefix);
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
  const result = await deleteObjects(keys);
  const failedSet = new Set(result.errors.map((e) => e.key).filter(Boolean));
  const freedBytes = targets
    .filter((t) => !failedSet.has(t.key))
    .reduce((acc, t) => acc + t.size, 0);

  return {
    ok: result.ok,
    mode: params.mode,
    tempRoot: root,
    deletedCount: result.count,
    freedBytes,
    remainingCount: Math.max(0, items.length - result.count),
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

export async function getTempLifecycleStatus(tempRoot?: string) {
  const { client, config } = assertReady();
  const root = normalizeTempRoot(tempRoot);
  const specs = getManagedTempLifecycleSpecs(root);

  let existingRules: LifecycleRule[] = [];
  try {
    const res = await client.send(new GetBucketLifecycleConfigurationCommand({ Bucket: config.bucket }));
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
        bucket: config.bucket,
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
    bucket: config.bucket,
    activeTiers,
    missingTiers,
    specs,
    totalBucketRules: existingRules.length,
  };
}

export async function ensureTempLifecycleRules(tempRoot?: string) {
  const { client, config } = assertReady();
  const root = normalizeTempRoot(tempRoot);
  const specs = getManagedTempLifecycleSpecs(root);

  let existingRules: LifecycleRule[] = [];
  try {
    const res = await client.send(new GetBucketLifecycleConfigurationCommand({ Bucket: config.bucket }));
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
        bucket: config.bucket,
        specs,
        error: '当前 R2 API Token 无权修改 Bucket 生命周期规则，请使用 Admin Read & Write Token 或在 Cloudflare 控制台手动添加',
      };
    } else {
      throw err;
    }
  }

  const managedIds = new Set(specs.map((s) => s.id));
  const managedPrefixes = new Set(specs.map((s) => s.prefix));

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
    await client.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket: config.bucket,
        LifecycleConfiguration: { Rules: mergedRules },
      })
    );
  } catch (err: any) {
    if (isAccessDeniedError(err)) {
      return {
        ok: false,
        permissionDenied: true,
        configured: false,
        tempRoot: root,
        bucket: config.bucket,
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
    bucket: config.bucket,
    activeTiers: specs.map((s) => s.tier),
    missingTiers: [] as TempTtlTier[],
    specs,
    totalBucketRules: mergedRules.length,
  };
}

export async function checkHealth(): Promise<{ ok: boolean; error?: string; corsHint?: boolean }> {
  if (!r2Client || !currentConfig) {
    return { ok: false, error: '未配置 R2 凭证' };
  }

  try {
    await r2Client.send(
      new ListObjectsV2Command({
        Bucket: currentConfig.bucket,
        MaxKeys: 1,
      })
    );
    return { ok: true };
  } catch (e: any) {
    const msg = e?.message || '连接失败';
    const isCors = /failed to fetch|networkerror|load failed|cors/i.test(msg);
    return {
      ok: false,
      error: isCors ? '网络或 R2 CORS 限制导致连接失败（请检查存储桶 CORS 配置）' : msg,
      corsHint: isCors,
    };
  }
}
