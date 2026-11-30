/* ==========================================================================
   R2 Upload Console - Config Export & Migration Codec (Browser + Node UMD)
   Supports full v2 config bundles, v1 legacy profiles, compact transfer tokens
   (R2CFG2: / R2CFG2E:), and optional PBKDF2-SHA256 + AES-256-GCM encryption.
   ========================================================================== */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.R2ConfigMigration = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BUNDLE_FORMAT = 'r2upload-config';
  const BUNDLE_VERSION = 2;
  const TOKEN_PREFIX_PLAIN = 'R2CFG2:';
  const TOKEN_PREFIX_ENCRYPTED = 'R2CFG2E:';
  const PBKDF2_ITERATIONS = 100000;
  const SALT_BYTES = 16;
  const IV_BYTES = 12;

  function normalizePrefix(prefix) {
    if (!prefix) return '';
    return String(prefix)
      .trim()
      .replace(/\\/g, '/')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '.' && s !== '..')
      .join('/');
  }

  function getCrypto() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto) {
      return globalThis.crypto;
    }
    if (typeof require === 'function') {
      try {
        const nodeCrypto = require('crypto');
        if (nodeCrypto.webcrypto) return nodeCrypto.webcrypto;
      } catch {
        // ignore
      }
    }
    return null;
  }

  function isEncryptionSupported() {
    const c = getCrypto();
    return Boolean(c && c.subtle && typeof c.getRandomValues === 'function');
  }

  function utf8ToBytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str);
    }
    return new Uint8Array(Buffer.from(str, 'utf8'));
  }

  function bytesToUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder().decode(bytes);
    }
    return Buffer.from(bytes).toString('utf8');
  }

  function toBase64Url(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let b64;
    if (typeof Buffer !== 'undefined' && typeof btoa === 'undefined') {
      b64 = Buffer.from(arr).toString('base64');
    } else {
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < arr.length; i += chunkSize) {
        const chunk = arr.subarray(i, Math.min(arr.length, i + chunkSize));
        binary += String.fromCharCode.apply(null, chunk);
      }
      b64 = btoa(binary);
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function fromBase64Url(str) {
    const clean = String(str || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!clean || !/^[A-Za-z0-9+/]*=*$/.test(clean)) {
      throw new Error('无效的 Base64 编码内容');
    }
    const padLen = (4 - (clean.length % 4)) % 4;
    const padded = clean + '='.repeat(padLen);
    if (typeof Buffer !== 'undefined' && typeof atob === 'undefined') {
      return new Uint8Array(Buffer.from(padded, 'base64'));
    }
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  function sanitizeProfile(raw, idx = 0) {
    const p = raw && typeof raw === 'object' ? raw : {};
    const bucket = String(p.r2Bucket || p.bucket || '').trim();
    const fallbackName = bucket || `配置 ${idx + 1}`;
    return {
      id: String(p.id || `imp_${Date.now().toString(36)}_${idx}`).trim() || `imp_${idx}`,
      name: String(p.name || fallbackName).trim() || fallbackName,
      r2Endpoint: String(p.r2Endpoint || p.endpoint || '').trim().replace(/\/+$/, ''),
      r2AccessKey: String(p.r2AccessKey || p.accessKeyId || '').trim(),
      r2SecretKey: String(p.r2SecretKey || p.secretAccessKey || '').trim(),
      r2Bucket: bucket,
      publicBaseOverride: String(p.publicBaseOverride || p.publicBaseUrl || '').trim().replace(/\/+$/, ''),
      defaultPrefix: normalizePrefix(p.defaultPrefix || ''),
      defaultStrategy: p.defaultStrategy === 'original' ? 'original' : 'hash',
    };
  }

  function isProfileEmpty(p) {
    return !p || (!p.r2Endpoint && !p.r2AccessKey && !p.r2SecretKey && !p.r2Bucket);
  }

  function extractPreferences(cfg) {
    const c = cfg && typeof cfg === 'object' ? cfg : {};
    const validThemes = new Set(['system', 'light', 'dark']);
    const validFormats = new Set(['url', 'markdown', 'html', 'bbcode']);
    const validBrowse = new Set(['folder', 'flat', 'temp']);
    const validView = new Set(['table', 'gallery']);
    const validTtl = new Set(['1d', '7d', '30d']);
    const pageSizeNum = Number(c.pageSize);
    return {
      theme: validThemes.has(c.theme) ? c.theme : 'system',
      defaultCopyFormat: validFormats.has(c.defaultCopyFormat) ? c.defaultCopyFormat : 'url',
      browseMode: validBrowse.has(c.browseMode) ? c.browseMode : 'folder',
      viewMode: validView.has(c.viewMode) ? c.viewMode : 'table',
      pageSize: [25, 50, 100].includes(pageSizeNum) ? pageSizeNum : 100,
      tempPrefix: normalizePrefix(c.tempPrefix || ''),
      hideTempInNormal: c.hideTempInNormal !== false,
      tempMode: Boolean(c.tempMode),
      tempTtl: validTtl.has(c.tempTtl) ? c.tempTtl : '1d',
      tempLinkMode: typeof c.tempLinkMode === 'string' && c.tempLinkMode.trim() ? c.tempLinkMode.trim() : 'public',
      tempAutoCopy: c.tempAutoCopy !== false,
    };
  }

  function buildExportBundle(cfg, options = {}) {
    const mode = options.mode === 'web' ? 'web' : 'desktop';
    const scope = options.scope === 'active' ? 'active' : 'all';
    const includePreferences = options.includePreferences !== false;
    const includeWebAuth = options.includeWebAuth !== false;

    const bundle = {
      format: BUNDLE_FORMAT,
      version: BUNDLE_VERSION,
      exportedAt: new Date().toISOString(),
      sourceMode: mode,
    };

    if (mode === 'desktop') {
      const allProfiles = Array.isArray(cfg.profiles) && cfg.profiles.length
        ? cfg.profiles.map((p, idx) => sanitizeProfile(p, idx))
        : [sanitizeProfile({
            id: cfg.activeProfileId || 'default',
            name: cfg.r2Bucket || '默认配置',
            r2Endpoint: cfg.r2Endpoint,
            r2AccessKey: cfg.r2AccessKey,
            r2SecretKey: cfg.r2SecretKey,
            r2Bucket: cfg.r2Bucket,
            publicBaseOverride: cfg.publicBaseOverride,
            defaultPrefix: cfg.defaultPrefix,
            defaultStrategy: cfg.defaultStrategy,
          }, 0)];

      if (scope === 'active') {
        const active = allProfiles.find((p) => p.id === cfg.activeProfileId) || allProfiles[0];
        bundle.activeProfileId = active.id;
        bundle.profiles = [active];
      } else {
        bundle.activeProfileId = cfg.activeProfileId || allProfiles[0].id;
        bundle.profiles = allProfiles;
      }
    } else {
      bundle.web = {
        apiBase: String(cfg.apiBase || '').trim().replace(/\/+$/, ''),
        authToken: includeWebAuth ? String(cfg.authToken || '').trim() : '',
        publicBaseOverride: String(cfg.publicBaseOverride || '').trim().replace(/\/+$/, ''),
        defaultPrefix: normalizePrefix(cfg.defaultPrefix || ''),
        defaultStrategy: cfg.defaultStrategy === 'original' ? 'original' : 'hash',
      };
      if (cfg.r2Endpoint && cfg.r2AccessKey && cfg.r2SecretKey && cfg.r2Bucket) {
        const p = sanitizeProfile({
          id: 'web_migrated',
          name: cfg.r2Bucket,
          r2Endpoint: cfg.r2Endpoint,
          r2AccessKey: cfg.r2AccessKey,
          r2SecretKey: cfg.r2SecretKey,
          r2Bucket: cfg.r2Bucket,
          publicBaseOverride: cfg.publicBaseOverride,
          defaultPrefix: cfg.defaultPrefix,
          defaultStrategy: cfg.defaultStrategy,
        }, 0);
        bundle.activeProfileId = p.id;
        bundle.profiles = [p];
      }
    }

    if (includePreferences) {
      bundle.preferences = extractPreferences(cfg);
    }

    return bundle;
  }

  async function deriveAesKey(password, salt, iterations = PBKDF2_ITERATIONS) {
    const c = getCrypto();
    if (!c || !c.subtle) {
      throw new Error('当前环境不支持 Web Crypto 加密（请使用 HTTPS、localhost 或桌面/安卓客户端）');
    }
    const baseKey = await c.subtle.importKey(
      'raw',
      utf8ToBytes(String(password)),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return c.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptBundle(bundle, password) {
    if (!password) {
      throw new Error('加密口令不能为空');
    }
    const c = getCrypto();
    if (!c || !c.subtle) {
      throw new Error('当前环境不支持 Web Crypto 加密（请使用 HTTPS、localhost 或桌面/安卓客户端）');
    }
    const salt = new Uint8Array(SALT_BYTES);
    const iv = new Uint8Array(IV_BYTES);
    c.getRandomValues(salt);
    c.getRandomValues(iv);

    const key = await deriveAesKey(password, salt, PBKDF2_ITERATIONS);
    const plaintext = utf8ToBytes(JSON.stringify(bundle));
    const cipherBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
    const ciphertext = new Uint8Array(cipherBuf);

    return {
      format: BUNDLE_FORMAT,
      version: BUNDLE_VERSION,
      encrypted: true,
      kdf: 'PBKDF2-SHA256',
      iterations: PBKDF2_ITERATIONS,
      cipher: 'AES-256-GCM',
      salt: toBase64Url(salt),
      iv: toBase64Url(iv),
      data: toBase64Url(ciphertext),
    };
  }

  async function decryptEnvelope(envelope, password) {
    if (!password) {
      throw new Error('该配置已加密，请输入解密口令');
    }
    const salt = fromBase64Url(envelope.salt);
    const iv = fromBase64Url(envelope.iv);
    const ciphertext = fromBase64Url(envelope.data);
    const iterations = Number(envelope.iterations) || PBKDF2_ITERATIONS;

    const key = await deriveAesKey(password, salt, iterations);
    const c = getCrypto();
    let plainBuf;
    try {
      plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    } catch {
      throw new Error('解密失败：口令错误或配置数据已损坏');
    }
    const jsonText = bytesToUtf8(new Uint8Array(plainBuf));
    return normalizeParsedBundle(JSON.parse(jsonText));
  }

  async function encodeTransferToken(bundle, password) {
    if (!password) {
      return TOKEN_PREFIX_PLAIN + toBase64Url(utf8ToBytes(JSON.stringify(bundle)));
    }
    const env = await encryptBundle(bundle, password);
    const salt = fromBase64Url(env.salt);
    const iv = fromBase64Url(env.iv);
    const data = fromBase64Url(env.data);
    const packed = new Uint8Array(salt.length + iv.length + data.length);
    packed.set(salt, 0);
    packed.set(iv, salt.length);
    packed.set(data, salt.length + iv.length);
    return TOKEN_PREFIX_ENCRYPTED + toBase64Url(packed);
  }

  async function serializeExportJson(bundle, password) {
    const payload = password ? await encryptBundle(bundle, password) : bundle;
    return JSON.stringify(payload, null, 2);
  }

  function normalizeParsedBundle(parsed) {
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('无效的配置格式');
    }

    // Legacy raw array of profiles
    if (Array.isArray(parsed)) {
      if (!parsed.length) throw new Error('配置文件中没有任何存储桶配置');
      const profiles = parsed.map((p, idx) => sanitizeProfile(p, idx));
      return {
        format: BUNDLE_FORMAT,
        version: 1,
        sourceMode: 'desktop',
        activeProfileId: profiles[0].id,
        profiles,
        preferences: null,
        web: null,
      };
    }

    // Single profile object shortcut
    if (!Array.isArray(parsed.profiles) && (parsed.r2Endpoint || parsed.endpoint) && (parsed.r2Bucket || parsed.bucket)) {
      const p = sanitizeProfile(parsed, 0);
      return {
        format: BUNDLE_FORMAT,
        version: 1,
        sourceMode: 'desktop',
        activeProfileId: p.id,
        profiles: [p],
        preferences: parsed.preferences ? extractPreferences(parsed.preferences) : null,
        web: null,
      };
    }

    const profiles = Array.isArray(parsed.profiles)
      ? parsed.profiles.map((p, idx) => sanitizeProfile(p, idx))
      : [];
    const preferences = parsed.preferences && typeof parsed.preferences === 'object'
      ? extractPreferences(parsed.preferences)
      : null;
    const web = parsed.web && typeof parsed.web === 'object'
      ? {
          apiBase: String(parsed.web.apiBase || '').trim().replace(/\/+$/, ''),
          authToken: String(parsed.web.authToken || '').trim(),
          publicBaseOverride: String(parsed.web.publicBaseOverride || '').trim().replace(/\/+$/, ''),
          defaultPrefix: normalizePrefix(parsed.web.defaultPrefix || ''),
          defaultStrategy: parsed.web.defaultStrategy === 'original' ? 'original' : 'hash',
        }
      : null;

    if (!profiles.length && !preferences && !web) {
      throw new Error('未在内容中识别到有效的 R2 配置或偏好项');
    }

    return {
      format: BUNDLE_FORMAT,
      version: Number(parsed.version) || BUNDLE_VERSION,
      exportedAt: parsed.exportedAt || null,
      sourceMode: parsed.sourceMode === 'web' ? 'web' : 'desktop',
      activeProfileId: parsed.activeProfileId || (profiles[0] ? profiles[0].id : null),
      profiles,
      preferences,
      web,
    };
  }

  function summarizeBundle(bundle) {
    const profileNames = (bundle.profiles || []).map((p) => p.name || p.r2Bucket || '未命名配置');
    const configuredCount = (bundle.profiles || []).filter((p) => !isProfileEmpty(p)).length;
    return {
      version: bundle.version,
      sourceMode: bundle.sourceMode,
      exportedAt: bundle.exportedAt || null,
      profileCount: profileNames.length,
      configuredProfileCount: configuredCount,
      profileNames,
      hasPreferences: Boolean(bundle.preferences),
      hasWebConfig: Boolean(bundle.web),
    };
  }

  function inspectImportText(rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      throw new Error('请先选择配置文件或粘贴迁移码 / JSON 内容');
    }

    // Encrypted compact token (allow whitespace/newlines inserted by chat apps)
    const compact = trimmed.replace(/\s+/g, '');
    if (compact.startsWith(TOKEN_PREFIX_ENCRYPTED)) {
      const body = compact.slice(TOKEN_PREFIX_ENCRYPTED.length);
      const packed = fromBase64Url(body);
      if (packed.length <= SALT_BYTES + IV_BYTES + 16) {
        throw new Error('加密迁移码长度异常或已截断');
      }
      const salt = packed.subarray(0, SALT_BYTES);
      const iv = packed.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
      const data = packed.subarray(SALT_BYTES + IV_BYTES);
      return {
        encrypted: true,
        kind: 'encrypted-token',
        envelope: {
          format: BUNDLE_FORMAT,
          version: BUNDLE_VERSION,
          encrypted: true,
          iterations: PBKDF2_ITERATIONS,
          salt: toBase64Url(salt),
          iv: toBase64Url(iv),
          data: toBase64Url(data),
        },
      };
    }

    // Plain compact token
    if (compact.startsWith(TOKEN_PREFIX_PLAIN)) {
      const body = compact.slice(TOKEN_PREFIX_PLAIN.length);
      const jsonStr = bytesToUtf8(fromBase64Url(body));
      const bundle = normalizeParsedBundle(JSON.parse(jsonStr));
      return {
        encrypted: false,
        kind: 'plain-token',
        bundle,
        summary: summarizeBundle(bundle),
      };
    }

    // JSON text (encrypted envelope or plain bundle)
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('无法解析输入内容：请提供有效的 JSON 配置文件或 R2CFG2 迁移码');
    }

    if (parsed && typeof parsed === 'object' && parsed.encrypted === true && parsed.salt && parsed.iv && parsed.data) {
      return {
        encrypted: true,
        kind: 'encrypted-json',
        envelope: parsed,
      };
    }

    const bundle = normalizeParsedBundle(parsed);
    return {
      encrypted: false,
      kind: 'plain-json',
      bundle,
      summary: summarizeBundle(bundle),
    };
  }

  async function parseImportText(rawText, password) {
    const inspected = inspectImportText(rawText);
    if (!inspected.encrypted) {
      return inspected.bundle;
    }
    return decryptEnvelope(inspected.envelope, password);
  }

  function applyImportedBundle(currentCfg, bundle, options = {}) {
    const mode = options.mode === 'web' ? 'web' : 'desktop';
    const strategy = options.strategy === 'replace' ? 'replace' : 'merge';
    const applyPreferences = options.applyPreferences !== false;
    const allowHeaderCredentials = Boolean(options.allowHeaderCredentials);

    const nextCfg = {
      ...currentCfg,
      profiles: Array.isArray(currentCfg.profiles)
        ? currentCfg.profiles.map((p) => ({ ...p }))
        : [],
    };

    let importedProfilesCount = 0;

    if (mode === 'desktop' && Array.isArray(bundle.profiles) && bundle.profiles.length > 0) {
      const incoming = bundle.profiles.map((p, idx) => sanitizeProfile(p, idx));
      importedProfilesCount = incoming.length;

      if (strategy === 'replace') {
        nextCfg.profiles = incoming;
      } else {
        // Drop placeholder empty default profile when merging real profiles
        const hasRealIncoming = incoming.some((p) => !isProfileEmpty(p));
        let merged = nextCfg.profiles.filter((p) => !(hasRealIncoming && isProfileEmpty(p)));

        for (const inc of incoming) {
          const matchIdx = merged.findIndex(
            (ex) =>
              (ex.id && inc.id && ex.id === inc.id) ||
              (ex.r2Endpoint && ex.r2Bucket && ex.r2Endpoint === inc.r2Endpoint && ex.r2Bucket === inc.r2Bucket)
          );
          if (matchIdx >= 0) {
            merged[matchIdx] = { ...inc, id: merged[matchIdx].id };
          } else {
            let uniqueId = inc.id;
            while (merged.some((ex) => ex.id === uniqueId)) {
              uniqueId = `${inc.id}_${Math.random().toString(36).slice(2, 5)}`;
            }
            merged.push({ ...inc, id: uniqueId });
          }
        }
        nextCfg.profiles = merged;
      }

      // Select imported active profile if present
      const preferred =
        nextCfg.profiles.find((p) => p.id === bundle.activeProfileId) ||
        nextCfg.profiles.find((p) => {
          const srcActive = incoming.find((x) => x.id === bundle.activeProfileId) || incoming[0];
          return srcActive && p.r2Endpoint === srcActive.r2Endpoint && p.r2Bucket === srcActive.r2Bucket;
        }) ||
        nextCfg.profiles[0];

      if (preferred) {
        nextCfg.activeProfileId = preferred.id;
        nextCfg.r2Endpoint = preferred.r2Endpoint;
        nextCfg.r2AccessKey = preferred.r2AccessKey;
        nextCfg.r2SecretKey = preferred.r2SecretKey;
        nextCfg.r2Bucket = preferred.r2Bucket;
        nextCfg.publicBaseOverride = preferred.publicBaseOverride;
        nextCfg.defaultPrefix = preferred.defaultPrefix;
        nextCfg.defaultStrategy = preferred.defaultStrategy;
      }
    }

    if (mode === 'web') {
      if (bundle.web) {
        if (strategy === 'replace' || bundle.web.apiBase) {
          nextCfg.apiBase = bundle.web.apiBase;
          nextCfg._apiBaseExplicit = Boolean(bundle.web.apiBase);
        }
        if (strategy === 'replace' || bundle.web.authToken) {
          nextCfg.authToken = bundle.web.authToken;
        }
        if (strategy === 'replace' || bundle.web.publicBaseOverride) {
          nextCfg.publicBaseOverride = bundle.web.publicBaseOverride;
        }
        if (strategy === 'replace' || bundle.web.defaultPrefix) {
          nextCfg.defaultPrefix = bundle.web.defaultPrefix;
        }
        if (bundle.web.defaultStrategy) {
          nextCfg.defaultStrategy = bundle.web.defaultStrategy;
        }
      }
      if (Array.isArray(bundle.profiles) && bundle.profiles.length > 0) {
        const active = bundle.profiles.find((p) => p.id === bundle.activeProfileId) || bundle.profiles[0];
        if (active) {
          if (active.publicBaseOverride && (!bundle.web || !bundle.web.publicBaseOverride)) {
            nextCfg.publicBaseOverride = active.publicBaseOverride;
          }
          if (active.defaultPrefix && (!bundle.web || !bundle.web.defaultPrefix)) {
            nextCfg.defaultPrefix = active.defaultPrefix;
          }
          if (active.defaultStrategy && (!bundle.web || !bundle.web.defaultStrategy)) {
            nextCfg.defaultStrategy = active.defaultStrategy;
          }
          if (allowHeaderCredentials) {
            nextCfg.r2Endpoint = active.r2Endpoint;
            nextCfg.r2AccessKey = active.r2AccessKey;
            nextCfg.r2SecretKey = active.r2SecretKey;
            nextCfg.r2Bucket = active.r2Bucket;
            importedProfilesCount = 1;
          }
        }
      }
    }

    if (applyPreferences && bundle.preferences) {
      Object.assign(nextCfg, extractPreferences(bundle.preferences));
    }

    return {
      cfg: nextCfg,
      importedProfilesCount,
      appliedPreferences: Boolean(applyPreferences && bundle.preferences),
      appliedWebConfig: Boolean(mode === 'web' && bundle.web),
    };
  }

  return {
    BUNDLE_FORMAT,
    BUNDLE_VERSION,
    TOKEN_PREFIX_PLAIN,
    TOKEN_PREFIX_ENCRYPTED,
    isEncryptionSupported,
    buildExportBundle,
    encryptBundle,
    encodeTransferToken,
    serializeExportJson,
    inspectImportText,
    parseImportText,
    summarizeBundle,
    applyImportedBundle,
    sanitizeProfile,
    extractPreferences,
  };
});
