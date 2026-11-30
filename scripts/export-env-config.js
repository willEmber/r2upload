/**
 * Local CLI helper: export R2 configuration from `.env` into a migration bundle
 * (JSON file and/or compact R2CFG2 migration token) for one-click import into
 * the Desktop or Android APK client.
 *
 * Usage:
 *   npm run export:env-config
 *   npm run export:env-config -- --out r2upload-config.json
 *   npm run export:env-config -- --password my-transfer-pass --out r2upload-config.json
 */

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const migration = require('../public/config-migration.js');

function parseArgs(argv) {
  const args = { envFile: '.env', out: '', password: '', name: '', tokenOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--env' || a === '-e') && argv[i + 1]) args.envFile = argv[++i];
    else if ((a === '--out' || a === '-o') && argv[i + 1]) args.out = argv[++i];
    else if ((a === '--password' || a === '-p') && argv[i + 1]) args.password = argv[++i];
    else if ((a === '--name' || a === '-n') && argv[i + 1]) args.name = argv[++i];
    else if (a === '--token-only') args.tokenOnly = true;
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log([
      'Usage: npm run export:env-config -- [options]',
      '',
      'Options:',
      '  -e, --env <path>        Path to .env file (default: .env)',
      '  -o, --out <path>        Write exported JSON bundle to file',
      '  -p, --password <pass>   Encrypt export using AES-256-GCM (recommended for chat transfer)',
      '  -n, --name <label>      Profile display name (default: R2_BUCKET)',
      '      --token-only        Print only the compact R2CFG2 migration token',
    ].join('\n'));
    return;
  }

  const envPath = path.resolve(process.cwd(), args.envFile);
  if (!fs.existsSync(envPath)) {
    console.error(`❌ Env file not found: ${envPath}`);
    process.exit(1);
  }

  const env = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const endpoint = (env.R2_ENDPOINT || (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : ''))
    .trim()
    .replace(/\/+$/, '');
  const accessKeyId = (env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = (env.R2_BUCKET || '').trim();

  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
    console.error('❌ Missing required R2 variables in .env (need R2_ENDPOINT or R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)');
    process.exit(1);
  }

  const cfg = {
    activeProfileId: 'env_default',
    profiles: [
      {
        id: 'env_default',
        name: args.name || bucket,
        r2Endpoint: endpoint,
        r2AccessKey: accessKeyId,
        r2SecretKey: secretAccessKey,
        r2Bucket: bucket,
        publicBaseOverride: (env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
        defaultPrefix: (env.UPLOAD_ENV || '').trim(),
        defaultStrategy: (env.KEY_STRATEGY || 'hash').toLowerCase() === 'original' ? 'original' : 'hash',
      },
    ],
    tempPrefix: (env.TEMP_PREFIX || '_tmp').trim(),
    theme: 'system',
    defaultCopyFormat: 'url',
  };

  const bundle = migration.buildExportBundle(cfg, { mode: 'desktop', scope: 'all', includePreferences: true });
  const token = await migration.encodeTransferToken(bundle, args.password);

  if (args.out) {
    const outPath = path.resolve(process.cwd(), args.out);
    const jsonText = await migration.serializeExportJson(bundle, args.password);
    fs.writeFileSync(outPath, jsonText, 'utf8');
    if (!args.tokenOnly) {
      console.log(`✅ Exported config JSON to: ${outPath}`);
    }
  }

  if (args.tokenOnly) {
    console.log(token);
    return;
  }

  console.log('');
  console.log(args.password
    ? '🔐 Encrypted migration token (paste into Desktop / Android APK -> 迁移配置 -> 导入):'
    : '⚠️  Plaintext migration token (contains R2 Secret Key — handle carefully or pass --password):');
  console.log('');
  console.log(token);
  console.log('');
}

main().catch((err) => {
  console.error('❌ Export failed:', err.message || err);
  process.exit(1);
});
