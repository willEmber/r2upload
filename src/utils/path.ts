const MIME_TYPES: Record<string, string> = {
  // Images
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  // Video
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  m4v: 'video/x-m4v',
  // Audio
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  // Documents & Text
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  ts: 'text/typescript; charset=utf-8',
  yaml: 'text/yaml; charset=utf-8',
  yml: 'text/yaml; charset=utf-8',
  // Archives & Binaries
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  wasm: 'application/wasm',
  // Fonts
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  // Office
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/**
 * Normalize an object key prefix:
 * - Converts backslashes to forward slashes
 * - Strips control characters, leading/trailing slashes, and duplicate slashes
 * - Drops '.' and '..' path traversal segments
 */
export function normalizePrefix(prefix?: string): string {
  if (!prefix) return '';
  return prefix
    .trim()
    .replace(/\\/g, '/')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .join('/');
}

/**
 * Sanitize a single filename (without directory separators).
 */
export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[\\/\u0000-\u001f\u007f]/g, '_')
    .replace(/\s+/g, '-')
    .trim();
  return cleaned || 'file';
}

/**
 * Sanitize an optional relative folder path (e.g., from folder drag-and-drop).
 */
export function sanitizeRelativeDir(relativePath?: string): string {
  if (!relativePath) return '';
  const parts = relativePath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');
  if (parts.length <= 1) return '';
  // Remove filename at the end, sanitize each directory segment
  parts.pop();
  return parts.map(sanitizeFilename).join('/');
}

/**
 * Extract lowercase extension without leading dot.
 * Returns '' for dotfiles like '.gitignore' or trailing dots like 'file.'.
 */
export function extractExtension(filename: string): string {
  const base = filename.split(/[\\/]/).pop() || filename;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Encode an S3/R2 object key for URL paths while preserving '/' separators.
 */
export function encodeS3KeyPath(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Compose a safe, properly encoded public URL for an R2 object key.
 */
export function buildPublicUrl(baseUrl: string | undefined, key: string): string | null {
  if (!baseUrl) return null;
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  if (!cleanBase) return null;
  const encoded = encodeS3KeyPath(key);
  return encoded.startsWith('/') ? `${cleanBase}${encoded}` : `${cleanBase}/${encoded}`;
}

/**
 * Infer a reliable MIME Content-Type from filename when browser provides empty or generic type.
 */
export function inferContentType(filename: string, providedType?: string): string {
  const trimmed = (providedType || '').trim();
  if (trimmed && trimmed !== 'application/octet-stream') {
    return trimmed;
  }
  const ext = extractExtension(filename);
  if (ext && MIME_TYPES[ext]) {
    return MIME_TYPES[ext];
  }
  return trimmed || 'application/octet-stream';
}

/**
 * Validate R2 S3 endpoint URL to mitigate SSRF when header credentials are enabled.
 */
export function isValidR2Endpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.r2.cloudflarestorage.com');
  } catch {
    return false;
  }
}

// ---------- Temporary Mode Helpers ----------

export const DEFAULT_TEMP_PREFIX = '_tmp';
export const TEMP_TTL_TIERS = ['1d', '7d', '30d'] as const;
export type TempTtlTier = (typeof TEMP_TTL_TIERS)[number];

export const TEMP_TTL_DAYS: Record<TempTtlTier, number> = {
  '1d': 1,
  '7d': 7,
  '30d': 30,
};

export function normalizeTempRoot(prefix?: string): string {
  return normalizePrefix(prefix) || DEFAULT_TEMP_PREFIX;
}

export function isTempTtlTier(val?: string | null): val is TempTtlTier {
  return val === '1d' || val === '7d' || val === '30d';
}

/**
 * Build a readable, collision-safe temporary object key:
 * {_tmp}/{1d|7d|30d}/{shortId}/{relativeDir?}/{sanitizedFilename}
 */
export function buildTempObjectKey(params: {
  tempRoot?: string;
  ttl: TempTtlTier;
  shortId: string;
  filename: string;
  relativePath?: string;
}): string {
  const root = normalizeTempRoot(params.tempRoot);
  const ttl: TempTtlTier = isTempTtlTier(params.ttl) ? params.ttl : '1d';
  const shortId = params.shortId.replace(/[^a-zA-Z0-9_-]/g, '') || 'tmp';
  const relDir = sanitizeRelativeDir(params.relativePath);
  const safeName = sanitizeFilename(params.filename);
  return [root, ttl, shortId, relDir, safeName].filter(Boolean).join('/');
}

export interface TempKeyInfo {
  isTemp: boolean;
  tier: TempTtlTier | null;
  ttlDays: number | null;
  originalFilename: string;
}

/**
 * Inspect whether an object key resides under the configured temporary root prefix
 * and extract its TTL tier directly from the path without needing HeadObject.
 */
export function parseTempKeyInfo(key: string, tempRoot?: string): TempKeyInfo {
  const root = normalizeTempRoot(tempRoot);
  const cleanKey = key.replace(/^\/+/, '');
  const prefixWithSlash = `${root}/`;
  const originalFilename = cleanKey.split('/').pop() || cleanKey;

  if (!cleanKey.startsWith(prefixWithSlash)) {
    return { isTemp: false, tier: null, ttlDays: null, originalFilename };
  }

  const rest = cleanKey.slice(prefixWithSlash.length);
  const firstSeg = rest.split('/')[0];
  if (isTempTtlTier(firstSeg)) {
    return {
      isTemp: true,
      tier: firstSeg,
      ttlDays: TEMP_TTL_DAYS[firstSeg],
      originalFilename,
    };
  }

  return { isTemp: true, tier: null, ttlDays: null, originalFilename };
}

export interface TempExpirationInfo extends TempKeyInfo {
  expiresAt: string | null;
  remainingMs: number | null;
  expired: boolean;
}

export function computeTempExpiration(
  key: string,
  lastModified: Date | string | null | undefined,
  tempRoot?: string,
  nowMs = Date.now()
): TempExpirationInfo {
  const info = parseTempKeyInfo(key, tempRoot);
  if (!info.isTemp || !info.ttlDays || !lastModified) {
    return { ...info, expiresAt: null, remainingMs: null, expired: false };
  }

  const lmMs = lastModified instanceof Date ? lastModified.getTime() : new Date(lastModified).getTime();
  if (Number.isNaN(lmMs)) {
    return { ...info, expiresAt: null, remainingMs: null, expired: false };
  }

  const expiresAtMs = lmMs + info.ttlDays * 86_400_000;
  const remainingMs = expiresAtMs - nowMs;
  return {
    ...info,
    expiresAt: new Date(expiresAtMs).toISOString(),
    remainingMs,
    expired: remainingMs <= 0,
  };
}

export interface ManagedTempLifecycleSpec {
  id: string;
  tier: TempTtlTier;
  prefix: string;
  days: number;
}

export function getManagedTempLifecycleSpecs(tempRoot?: string): ManagedTempLifecycleSpec[] {
  const root = normalizeTempRoot(tempRoot);
  return TEMP_TTL_TIERS.map((tier) => ({
    id: `r2upload-tmp-${tier}`,
    tier,
    prefix: `${root}/${tier}/`,
    days: TEMP_TTL_DAYS[tier],
  }));
}

export function isAccessDeniedError(err: any): boolean {
  const status = err?.$metadata?.httpStatusCode || err?.status;
  const code = String(err?.name || err?.Code || err?.code || '');
  const msg = String(err?.message || '');
  return (
    status === 403
    || /AccessDenied|Forbidden|Unauthorized/i.test(code)
    || /Access Denied|Unauthorized|Forbidden/i.test(msg)
  );
}

export function isNoSuchLifecycleError(err: any): boolean {
  const status = err?.$metadata?.httpStatusCode || err?.status;
  const code = String(err?.name || err?.Code || err?.code || '');
  return status === 404 || /NoSuchLifecycleConfiguration/i.test(code);
}

