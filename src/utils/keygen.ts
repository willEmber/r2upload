import crypto from 'crypto';
import { extractExtension, normalizePrefix } from './path';

function toHex(buf: Buffer, len = 32) {
  return buf.toString('hex').slice(0, len);
}

function pad2(n: number) {
  return n < 10 ? `0${n}` : String(n);
}

// Generates key like: {env}/{prefix?}/{yyyy}/{mm}/{hash16}/{hash}.{ext}
export function generateObjectKey(params: {
  env: string;
  filename: string;
  prefix?: string;
  now?: Date;
  contentHash?: string; // optional content hash if available
}): string {
  const env = normalizePrefix(params.env);
  const customPrefix = normalizePrefix(params.prefix);
  const now = params.now ?? new Date();

  const yyyy = String(now.getUTCFullYear());
  const mm = pad2(now.getUTCMonth() + 1);
  const ext = extractExtension(params.filename);

  const random = crypto.randomBytes(32);
  const base = `${params.filename}\n${now.toISOString()}\n${toHex(random, 64)}`;
  const sha256 = crypto.createHash('sha256').update(base).digest();
  const hash = params.contentHash ?? toHex(sha256, 40);
  const hashPrefix = toHex(sha256, 16);

  const baseName = ext ? `${hash}.${ext}` : hash;
  return [env, customPrefix, yyyy, mm, hashPrefix, baseName].filter(Boolean).join('/');
}
