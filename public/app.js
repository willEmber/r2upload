// R2 Upload Console - Web Backend HTTP API Adapter
(function () {
  'use strict';

  function apiUrl(cfg, path) {
    const base = (cfg.apiBase || '').replace(/\/+$/, '');
    return `${base}${path}`;
  }

  function buildHeaders(cfg, extra = {}) {
    const headers = { Accept: 'application/json', ...extra };
    if (cfg.authToken) {
      headers.Authorization = `Bearer ${cfg.authToken}`;
    }
    if (cfg.publicBaseOverride) {
      headers['X-R2-Public-Url'] = cfg.publicBaseOverride;
    }
    // Only send R2 credentials when user explicitly configured them (opt-in server mode)
    if (cfg.r2Endpoint && cfg.r2AccessKey && cfg.r2SecretKey) {
      headers['X-R2-Endpoint'] = cfg.r2Endpoint;
      headers['X-R2-Access-Key'] = cfg.r2AccessKey;
      headers['X-R2-Secret-Key'] = cfg.r2SecretKey;
      if (cfg.r2Bucket) headers['X-R2-Bucket'] = cfg.r2Bucket;
    }
    return headers;
  }

  async function requestJson(cfg, path, options = {}) {
    const res = await fetch(apiUrl(cfg, path), {
      ...options,
      headers: buildHeaders(cfg, options.headers || {}),
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      const err = new Error(data.error || `请求失败 (HTTP ${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const webAdapter = {
    mode: 'web',
    init() {
      // No client-side SDK initialization needed in web mode
    },
    isConfigured() {
      return true;
    },
    async checkHealth(cfg) {
      const data = await requestJson(cfg, '/api/health');
      return {
        ok: Boolean(data.ok),
        label: data.ok ? '正常' : 'R2 异常',
        error: data.r2Error,
        bucket: data.bucket || '',
        publicBaseUrl: data.publicBaseUrl || '',
        defaultStrategy: data.defaultStrategy || 'hash',
        tempPrefix: data.tempPrefix || '_tmp',
        allowHeaderCredentials: Boolean(data.allowHeaderCredentials),
        authRequired: Boolean(data.authRequired),
        authenticated: data.authenticated !== false,
      };
    },
    signUpload(cfg, params) {
      return requestJson(cfg, '/api/sign-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
    },
    listObjects(cfg, params) {
      const qs = new URLSearchParams();
      if (params.prefix) qs.set('prefix', params.prefix);
      if (params.maxKeys) qs.set('maxKeys', String(params.maxKeys));
      if (params.continuationToken) qs.set('continuationToken', params.continuationToken);
      if (params.delimiter) qs.set('delimiter', params.delimiter);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return requestJson(cfg, `/api/objects${suffix}`);
    },
    deleteObject(cfg, key) {
      return requestJson(cfg, `/api/objects?key=${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
    },
    deleteObjects(cfg, keys) {
      return requestJson(cfg, '/api/objects/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', keys }),
      });
    },
    renameObject(cfg, oldKey, newKey) {
      return requestJson(cfg, '/api/objects/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldKey, newKey }),
      });
    },
    batchTransfer(cfg, action, keys, targetPrefix) {
      return requestJson(cfg, '/api/objects/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, keys, targetPrefix }),
      });
    },
    headObject(cfg, key) {
      return requestJson(cfg, `/api/objects/head?key=${encodeURIComponent(key)}`);
    },
    presignGet(cfg, key, options = {}) {
      return requestJson(cfg, '/api/objects/presign-get', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, ...options }),
      });
    },
    getTempSummary(cfg, prefix) {
      const qs = prefix ? `?prefix=${encodeURIComponent(prefix)}` : '';
      return requestJson(cfg, `/api/temp/summary${qs}`);
    },
    cleanupTemp(cfg, params) {
      return requestJson(cfg, '/api/temp/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params || { mode: 'expired' }),
      });
    },
    getTempLifecycle(cfg, prefix) {
      const qs = prefix ? `?prefix=${encodeURIComponent(prefix)}` : '';
      return requestJson(cfg, `/api/temp/lifecycle${qs}`);
    },
    ensureTempLifecycle(cfg, prefix) {
      return requestJson(cfg, '/api/temp/lifecycle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix: prefix || undefined }),
      });
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => window.initR2App(webAdapter));
  } else {
    window.initR2App(webAdapter);
  }
})();
