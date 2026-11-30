import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import { z, ZodError } from 'zod';
import { loadConfig } from './config';
import {
  createUploadUrl,
  createDownloadUrl,
  deleteObject,
  deleteObjects,
  headObject,
  listObjects,
  publicUrlFor,
  renameObject,
  copyObject,
  createR2Client,
  checkR2Connection,
  getTempSummary,
  cleanupTempObjects,
  getTempLifecycleStatus,
  ensureTempLifecycleRules,
} from './r2';
import { generateObjectKey } from './utils/keygen';
import {
  buildTempObjectKey,
  inferContentType,
  isValidR2Endpoint,
  normalizePrefix,
  normalizeTempRoot,
  sanitizeFilename,
  sanitizeRelativeDir,
} from './utils/path';
import type { S3Client } from '@aws-sdk/client-s3';

const cfg = loadConfig();
const app = express();

function timingSafeTokenMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractAuthToken(req: express.Request): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerToken = req.headers['x-auth-token'];
  if (typeof headerToken === 'string') {
    return headerToken.trim();
  }
  return '';
}

function isRequestAuthenticated(req: express.Request): boolean {
  if (!cfg.authToken) return true;
  const provided = extractAuthToken(req);
  if (!provided) return false;
  return timingSafeTokenMatch(cfg.authToken, provided);
}

function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (isRequestAuthenticated(req)) return next();
  return res.status(401).json({ error: 'Unauthorized: invalid or missing access token', authRequired: true });
}

// Parse optional dynamic R2 config from headers (opt-in only, SSRF-protected)
function getR2Config(req: express.Request): { client?: S3Client; bucket?: string; publicUrl?: string } {
  const publicUrlHeader = typeof req.headers['x-r2-public-url'] === 'string'
    ? req.headers['x-r2-public-url'].trim().replace(/\/+$/, '')
    : undefined;

  if (!cfg.allowHeaderCredentials) {
    return { publicUrl: publicUrlHeader || cfg.publicBaseUrl };
  }

  const endpoint = typeof req.headers['x-r2-endpoint'] === 'string' ? req.headers['x-r2-endpoint'].trim() : '';
  const accessKey = typeof req.headers['x-r2-access-key'] === 'string' ? req.headers['x-r2-access-key'].trim() : '';
  const secretKey = typeof req.headers['x-r2-secret-key'] === 'string' ? req.headers['x-r2-secret-key'].trim() : '';
  const bucket = typeof req.headers['x-r2-bucket'] === 'string' ? req.headers['x-r2-bucket'].trim() : '';

  if (endpoint && accessKey && secretKey) {
    if (!isValidR2Endpoint(endpoint)) {
      const err: any = new Error('Invalid R2 endpoint: must be https://*.r2.cloudflarestorage.com');
      err.status = 400;
      throw err;
    }
    return {
      client: createR2Client({ endpoint, accessKeyId: accessKey, secretAccessKey: secretKey }),
      bucket: bucket || cfg.bucket,
      publicUrl: publicUrlHeader || cfg.publicBaseUrl,
    };
  }

  return { publicUrl: publicUrlHeader || cfg.publicBaseUrl };
}

function decodeKeyParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    const err: any = new Error('Invalid URL-encoded object key');
    err.status = 400;
    throw err;
  }
}

// CORS setup
if (cfg.allowOrigins === '*') {
  app.use(cors({ origin: true }));
} else {
  const allow = new Set(cfg.allowOrigins);
  app.use(cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      return cb(null, allow.has(origin));
    },
    credentials: false,
  }));
}

app.use(express.json({ limit: '10mb' }));
app.use(morgan('dev'));

// Health & public runtime capabilities check
app.get('/api/health', async (req, res, next) => {
  try {
    const authRequired = Boolean(cfg.authToken);
    const authenticated = isRequestAuthenticated(req);

    if (authRequired && !authenticated) {
      return res.json({
        ok: true,
        authRequired: true,
        authenticated: false,
      });
    }

    const deep = req.query.deep !== 'false';
    const { client, bucket, publicUrl } = getR2Config(req);
    const r2Check = deep ? await checkR2Connection(client, bucket) : { ok: true };

    return res.json({
      ok: r2Check.ok,
      r2Error: r2Check.error,
      authRequired,
      authenticated: true,
      bucket: bucket || cfg.bucket,
      publicBaseUrl: publicUrl || cfg.publicBaseUrl || null,
      defaultStrategy: cfg.keyStrategy,
      uploadEnv: cfg.uploadEnv,
      tempPrefix: cfg.tempPrefix,
      maxUploadSizeMb: cfg.maxUploadSizeMb ?? null,
      allowHeaderCredentials: cfg.allowHeaderCredentials,
    });
  } catch (err) {
    next(err);
  }
});

// Protect all other API routes when AUTH_TOKEN is set
app.use('/api', requireAuth);

// Sign upload URL
const SignUploadBody = z.object({
  filename: z.string().min(1),
  contentType: z.string().optional(),
  prefix: z.string().optional(),
  relativePath: z.string().optional(),
  cacheControl: z.string().optional(),
  strategy: z.enum(['hash', 'original']).optional(),
  size: z.number().nonnegative().optional(),
  temporary: z.boolean().optional(),
  tempTtl: z.enum(['1d', '7d', '30d']).optional(),
  tempPrefix: z.string().optional(),
});

app.post('/api/sign-upload', async (req, res, next) => {
  try {
    const body = SignUploadBody.parse(req.body);
    if (cfg.maxUploadSizeMb && body.size !== undefined && body.size > cfg.maxUploadSizeMb * 1024 * 1024) {
      return res.status(413).json({
        error: `File exceeds maximum allowed size (${cfg.maxUploadSizeMb} MB)`,
      });
    }

    const { client, bucket, publicUrl } = getR2Config(req);
    const contentType = inferContentType(body.filename, body.contentType);

    let key: string;
    let resolvedCacheControl = body.cacheControl;

    if (body.temporary) {
      const ttl = body.tempTtl || '1d';
      const tempRoot = normalizeTempRoot(body.tempPrefix || cfg.tempPrefix);
      key = buildTempObjectKey({
        tempRoot,
        ttl,
        shortId: crypto.randomBytes(4).toString('hex'),
        filename: body.filename,
        relativePath: body.relativePath,
      });
      // Prevent long CDN caching on temporary files unless explicitly overridden
      resolvedCacheControl = body.cacheControl ?? 'no-store';
    } else {
      const strategy = body.strategy || cfg.keyStrategy;
      const cleanPrefix = normalizePrefix(body.prefix);
      const relDir = sanitizeRelativeDir(body.relativePath);
      const combinedPrefix = [cleanPrefix, relDir].filter(Boolean).join('/');

      if (strategy === 'original') {
        const base = sanitizeFilename(body.filename);
        key = combinedPrefix ? `${combinedPrefix}/${base}` : base;
      } else {
        key = generateObjectKey({
          env: cfg.uploadEnv,
          prefix: combinedPrefix,
          filename: body.filename,
        });
      }
    }

    const url = await createUploadUrl(key, contentType, resolvedCacheControl, client, bucket);
    res.json({
      key,
      url,
      contentType,
      publicUrl: publicUrlFor(key, publicUrl),
      temporary: Boolean(body.temporary),
      tempTtl: body.temporary ? (body.tempTtl || '1d') : null,
      cacheControl: resolvedCacheControl ?? 'public, max-age=31536000, immutable',
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Temporary Files Management & R2 Lifecycle ----------

app.get('/api/temp/summary', async (req, res, next) => {
  try {
    const tempRoot = typeof req.query.prefix === 'string' && req.query.prefix.trim()
      ? req.query.prefix.trim()
      : cfg.tempPrefix;
    const { client, bucket } = getR2Config(req);
    const summary = await getTempSummary(tempRoot, client, bucket);
    res.json(summary);
  } catch (err) {
    next(err);
  }
});

const TempCleanupBody = z.object({
  mode: z.enum(['expired', 'all']).default('expired'),
  tier: z.enum(['1d', '7d', '30d']).optional(),
  prefix: z.string().optional(),
});

app.post('/api/temp/cleanup', async (req, res, next) => {
  try {
    const body = TempCleanupBody.parse(req.body || {});
    const { client, bucket } = getR2Config(req);
    const result = await cleanupTempObjects(
      {
        mode: body.mode,
        tier: body.tier,
        tempRoot: body.prefix || cfg.tempPrefix,
      },
      client,
      bucket
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/temp/lifecycle', async (req, res, next) => {
  try {
    const tempRoot = typeof req.query.prefix === 'string' && req.query.prefix.trim()
      ? req.query.prefix.trim()
      : cfg.tempPrefix;
    const { client, bucket } = getR2Config(req);
    const status = await getTempLifecycleStatus(tempRoot, client, bucket);
    res.json(status);
  } catch (err) {
    next(err);
  }
});

const TempLifecycleBody = z.object({
  prefix: z.string().optional(),
});

app.post('/api/temp/lifecycle', async (req, res, next) => {
  try {
    const body = TempLifecycleBody.parse(req.body || {});
    const { client, bucket } = getR2Config(req);
    const result = await ensureTempLifecycleRules(body.prefix || cfg.tempPrefix, client, bucket);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// List objects (supports flat listing and folder browsing via delimiter)
app.get('/api/objects', async (req, res, next) => {
  try {
    const prefix = typeof req.query.prefix === 'string' ? req.query.prefix : '';
    const delimiter = typeof req.query.delimiter === 'string' ? req.query.delimiter : undefined;
    const rawMax = req.query.maxKeys !== undefined ? Number.parseInt(String(req.query.maxKeys), 10) : 100;
    const maxKeys = Number.isNaN(rawMax) ? 100 : Math.min(1000, Math.max(1, rawMax));
    const continuationToken = typeof req.query.continuationToken === 'string' ? req.query.continuationToken : undefined;
    const { client, bucket, publicUrl } = getR2Config(req);

    const out = await listObjects({ prefix, maxKeys, continuationToken, delimiter }, client, bucket);
    const commonPrefixes = (out.CommonPrefixes ?? [])
      .map((cp) => cp.Prefix)
      .filter((p): p is string => Boolean(p));

    res.json({
      isTruncated: out.IsTruncated ?? false,
      nextContinuationToken: out.NextContinuationToken ?? null,
      keyCount: out.KeyCount ?? 0,
      commonPrefixes,
      contents: (out.Contents ?? [])
        .filter((o) => Boolean(o.Key))
        .map((o) => ({
          key: o.Key!,
          size: o.Size ?? 0,
          eTag: o.ETag ?? null,
          lastModified: o.LastModified ?? null,
          storageClass: o.StorageClass ?? null,
          publicUrl: publicUrlFor(o.Key!, publicUrl),
        })),
      prefix: out.Prefix ?? prefix,
      delimiter: out.Delimiter ?? delimiter ?? null,
      publicBaseUrl: publicUrl || cfg.publicBaseUrl || null,
    });
  } catch (err) {
    next(err);
  }
});

// Presigned temporary download / share URL
const PresignGetBody = z.object({
  key: z.string().min(1),
  expiresIn: z.number().int().min(60).max(604800).optional(),
  download: z.boolean().optional(),
  filename: z.string().optional(),
});

app.post('/api/objects/presign-get', async (req, res, next) => {
  try {
    const body = PresignGetBody.parse(req.body);
    const { client, bucket } = getR2Config(req);
    const expiresIn = body.expiresIn ?? 3600;
    const url = await createDownloadUrl(
      body.key,
      { expiresIn, download: body.download, filename: body.filename },
      client,
      bucket
    );
    res.json({ key: body.key, url, expiresIn });
  } catch (err) {
    next(err);
  }
});

// Head object metadata via query parameter (proxy-safe for keys containing '/')
app.get('/api/objects/head', async (req, res, next) => {
  try {
    const key = typeof req.query.key === 'string' ? req.query.key : '';
    if (!key) {
      return res.status(400).json({ error: 'Missing required query parameter: key' });
    }
    const { client, bucket, publicUrl } = getR2Config(req);
    const h = await headObject(key, client, bucket);
    res.json({
      key,
      contentLength: h.ContentLength ?? null,
      eTag: h.ETag ?? null,
      contentType: h.ContentType ?? null,
      lastModified: h.LastModified ?? null,
      metadata: h.Metadata ?? {},
      cacheControl: h.CacheControl ?? null,
      publicUrl: publicUrlFor(key, publicUrl),
    });
  } catch (err) {
    next(err);
  }
});

// Backward-compatible wildcard head route
app.get('/api/objects/*/head', async (req, res, next) => {
  try {
    const key = decodeKeyParam((req.params as any)[0]);
    const { client, bucket, publicUrl } = getR2Config(req);
    const h = await headObject(key, client, bucket);
    res.json({
      key,
      contentLength: h.ContentLength ?? null,
      eTag: h.ETag ?? null,
      contentType: h.ContentType ?? null,
      lastModified: h.LastModified ?? null,
      metadata: h.Metadata ?? {},
      cacheControl: h.CacheControl ?? null,
      publicUrl: publicUrlFor(key, publicUrl),
    });
  } catch (err) {
    next(err);
  }
});

// Rename (copy + delete, protected against oldKey === newKey)
const RenameBody = z.object({
  oldKey: z.string().min(1),
  newKey: z.string().min(1),
});

app.post('/api/objects/rename', async (req, res, next) => {
  try {
    const { oldKey, newKey } = RenameBody.parse(req.body);
    const cleanNewKey = newKey.trim().replace(/^\/+/, '');
    if (!cleanNewKey) {
      return res.status(400).json({ error: 'newKey cannot be empty' });
    }
    const { client, bucket, publicUrl } = getR2Config(req);
    const result = await renameObject(oldKey, cleanNewKey, client, bucket);
    res.json({
      ok: true,
      skipped: result.skipped,
      key: cleanNewKey,
      publicUrl: publicUrlFor(cleanNewKey, publicUrl),
    });
  } catch (err) {
    next(err);
  }
});

// Batch ops: delete, move, or copy
const BatchBody = z.object({
  action: z.enum(['delete', 'move', 'copy']).default('delete'),
  keys: z.array(z.string().min(1)).min(1),
  targetPrefix: z.string().optional(), // empty string allowed to move/copy to bucket root
});

app.post('/api/objects/batch', async (req, res, next) => {
  try {
    const { action, keys, targetPrefix } = BatchBody.parse(req.body);
    const { client, bucket } = getR2Config(req);

    if (action === 'delete') {
      const result = await deleteObjects(keys, client, bucket);
      return res.json({
        ok: result.ok,
        count: result.deletedCount,
        errors: result.errors,
      });
    }

    if (targetPrefix === undefined) {
      return res.status(400).json({ error: 'targetPrefix is required for move/copy' });
    }

    const cleanTarget = normalizePrefix(targetPrefix);
    const items: Array<{ from: string; to: string }> = [];
    const skipped: Array<{ key: string; reason: string }> = [];
    const errors: Array<{ key: string; message: string }> = [];
    const seenDestinations = new Set<string>();

    for (const k of keys) {
      const file = k.split('/').pop() || k;
      const to = cleanTarget ? `${cleanTarget}/${file}` : file;

      if (to === k) {
        skipped.push({ key: k, reason: 'Destination equals source' });
        continue;
      }
      if (seenDestinations.has(to)) {
        skipped.push({ key: k, reason: `Filename collision at ${to}` });
        continue;
      }
      seenDestinations.add(to);

      try {
        if (action === 'copy') {
          await copyObject(k, to, client, bucket);
        } else {
          await renameObject(k, to, client, bucket);
        }
        items.push({ from: k, to });
      } catch (e: any) {
        errors.push({ key: k, message: e?.message || String(e) });
      }
    }

    res.json({
      ok: errors.length === 0,
      items,
      skipped,
      errors,
    });
  } catch (err) {
    next(err);
  }
});

// Delete object via query param (proxy-safe for keys containing '/')
app.delete('/api/objects', async (req, res, next) => {
  try {
    const key = typeof req.query.key === 'string' ? req.query.key : '';
    if (!key) {
      return res.status(400).json({ error: 'Missing required query parameter: key' });
    }
    const { client, bucket } = getR2Config(req);
    await deleteObject(key, client, bucket);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Backward-compatible wildcard delete route
app.delete('/api/objects/*', async (req, res, next) => {
  try {
    const key = decodeKeyParam((req.params as any)[0]);
    const { client, bucket } = getR2Config(req);
    await deleteObject(key, client, bucket);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Static frontend
app.use('/', express.static('public', { extensions: ['html'] }));

// Error handler
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation error: ' + err.issues.map((i) => `${i.path.join('.') || 'body'} ${i.message}`).join('; '),
      details: err.issues,
    });
  }
  const status = (err.$metadata && err.$metadata.httpStatusCode) || err.status || 500;
  const message = err.name ? `${err.name}: ${err.message || 'Server error'}` : (err.message || 'Server error');
  res.status(status).json({ error: message, details: err?.code || undefined });
});

app.listen(cfg.port, () => {
  // eslint-disable-next-line no-console
  console.log(`r2upload listening on http://localhost:${cfg.port}`);
});
