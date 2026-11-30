import dotenv from 'dotenv';
import { normalizeTempRoot } from './utils/path';

dotenv.config();

export type AppConfig = {
  accountId?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl?: string; // e.g. https://img.example.com
  uploadEnv: string; // e.g. dev/stage/prod
  tempPrefix: string; // e.g. _tmp
  port: number;
  allowOrigins: string[] | '*';
  endpoint: string; // full https endpoint for R2 S3
  keyStrategy: 'hash' | 'original';
  presignExpiresIn: number; // seconds
  authToken?: string; // optional bearer token for web API protection
  allowHeaderCredentials: boolean; // opt-in for dynamic X-R2-* header creds
  maxUploadSizeMb?: number; // optional upload size limit in MB
};

function getEnv(name: string, required = true): string | undefined {
  const v = process.env[name];
  if (required && (!v || v.trim() === '')) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v?.trim();
}

function parseIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = getEnv(name, false);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function loadConfig(): AppConfig {
  const endpointEnv = getEnv('R2_ENDPOINT', false)?.replace(/\/+$/, '');
  const accountId = endpointEnv ? undefined : getEnv('R2_ACCOUNT_ID')!;
  const accessKeyId = getEnv('R2_ACCESS_KEY_ID')!;
  const secretAccessKey = getEnv('R2_SECRET_ACCESS_KEY')!;
  const bucket = getEnv('R2_BUCKET')!;
  const publicBaseUrl = getEnv('PUBLIC_BASE_URL', false)?.replace(/\/+$/, '') || undefined;
  const uploadEnv = getEnv('UPLOAD_ENV', false) || 'dev';
  const tempPrefix = normalizeTempRoot(getEnv('TEMP_PREFIX', false));

  const port = parseIntEnv('PORT', 3000, 1, 65535);
  const presignExpiresIn = parseIntEnv('PRESIGN_EXPIRES_IN', 300, 30, 3600);

  const allowOriginsRaw = getEnv('ALLOW_ORIGINS', false) || '*';
  const allowOrigins = allowOriginsRaw === '*'
    ? '*'
    : allowOriginsRaw.split(',').map((s) => s.trim()).filter(Boolean);

  const endpoint = endpointEnv || `https://${accountId}.r2.cloudflarestorage.com`;
  const rawStrategy = (getEnv('KEY_STRATEGY', false) || 'hash').toLowerCase();
  const keyStrategy: 'hash' | 'original' = rawStrategy === 'original' ? 'original' : 'hash';

  const authToken = getEnv('AUTH_TOKEN', false) || undefined;
  const allowHeaderCredentials = (getEnv('ALLOW_HEADER_CREDENTIALS', false) || 'false').toLowerCase() === 'true';

  const maxSizeRaw = getEnv('MAX_UPLOAD_SIZE_MB', false);
  const maxSizeParsed = maxSizeRaw ? Number.parseFloat(maxSizeRaw) : NaN;
  const maxUploadSizeMb = !Number.isNaN(maxSizeParsed) && maxSizeParsed > 0 ? maxSizeParsed : undefined;

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    publicBaseUrl,
    uploadEnv,
    tempPrefix,
    port,
    allowOrigins,
    endpoint,
    keyStrategy,
    presignExpiresIn,
    authToken,
    allowHeaderCredentials,
    maxUploadSizeMb,
  };
}
