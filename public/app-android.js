/* ==========================================================================
   R2 Upload Console - Dedicated Android Mobile Frontend Controller
   Reuses R2Client (r2-bundle.js), QRCodeLite (qrcode-lite.js),
   R2ConfigMigration (config-migration.js), and shared r2cfg localStorage schema.
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'r2cfg';
  const HISTORY_KEY = 'r2_upload_history';
  const MAX_HISTORY = 100;

  const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp']);
  const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v']);
  const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
  const TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'json', 'xml', 'csv', 'yaml', 'yml', 'log', 'js', 'ts', 'css', 'html', 'sh', 'toml', 'ini']);
  const DOC_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'markdown', 'csv', 'json', 'xml', 'yaml', 'yml']);

  const MIME_BY_EXT = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
    bmp: 'image/bmp',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    mkv: 'video/x-matroska',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    pdf: 'application/pdf',
    txt: 'text/plain; charset=utf-8',
    md: 'text/markdown; charset=utf-8',
    json: 'application/json; charset=utf-8',
    csv: 'text/csv; charset=utf-8',
    html: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8',
    ts: 'text/typescript; charset=utf-8',
    zip: 'application/zip',
    wasm: 'application/wasm',
  };

  const TEMP_TTL_DAYS = { '1d': 1, '7d': 7, '30d': 30 };
  const TEMP_TTL_LABELS = { '1d': '1 天', '7d': '7 天', '30d': '30 天' };

  const $ = (id) => document.getElementById(id);

  // ---------- Pure Helpers ----------

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function safeHttpUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return '';
  }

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

  function encodeS3KeyPath(key) {
    return String(key)
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function buildPublicUrl(baseUrl, key) {
    if (!baseUrl) return '';
    const cleanBase = String(baseUrl).trim().replace(/\/+$/, '');
    if (!cleanBase) return '';
    const encoded = encodeS3KeyPath(key);
    const url = encoded.startsWith('/') ? `${cleanBase}${encoded}` : `${cleanBase}/${encoded}`;
    return safeHttpUrl(url);
  }

  function extractExt(name) {
    const base = String(name || '').split(/[\\/]/).pop() || '';
    const dot = base.lastIndexOf('.');
    if (dot <= 0 || dot === base.length - 1) return '';
    return base.slice(dot + 1).toLowerCase();
  }

  function getFileCategory(keyOrName) {
    const ext = extractExt(keyOrName);
    if (IMAGE_EXTS.has(ext)) return 'image';
    if (VIDEO_EXTS.has(ext)) return 'video';
    if (DOC_EXTS.has(ext)) return 'doc';
    return 'other';
  }

  function inferMime(file) {
    if (file.type && file.type !== 'application/octet-stream') return file.type;
    const ext = extractExt(file.name);
    return MIME_BY_EXT[ext] || file.type || 'application/octet-stream';
  }

  function fmtBytes(n) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = Number(n);
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
  }

  function fmtDate(val) {
    if (!val) return '-';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function fmtShortDate(val) {
    if (!val) return '-';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '-';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
  }

  function fmtDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    if (seconds < 60) return `${Math.ceil(seconds)} 秒`;
    const m = Math.floor(seconds / 60);
    const s = Math.ceil(seconds % 60);
    return `${m} 分 ${s} 秒`;
  }

  function formatCopyLink(url, key, format) {
    const filename = (key || '').split('/').pop() || 'file';
    const isImg = IMAGE_EXTS.has(extractExt(filename));
    switch (format) {
      case 'markdown':
        return isImg ? `![${filename}](${url})` : `[${filename}](${url})`;
      case 'html':
        return isImg
          ? `<img src="${url}" alt="${escapeHtml(filename)}" />`
          : `<a href="${url}">${escapeHtml(filename)}</a>`;
      case 'bbcode':
        return isImg ? `[img]${url}[/img]` : `[url=${url}]${filename}[/url]`;
      case 'url':
      default:
        return url;
    }
  }

  async function copyText(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  async function openExternalUrl(url) {
    const safe = safeHttpUrl(url);
    if (!safe) return;
    try {
      if (window.__TAURI__?.opener?.openUrl) {
        await window.__TAURI__.opener.openUrl(safe);
        return;
      }
      if (window.__TAURI__?.shell?.open) {
        await window.__TAURI__.shell.open(safe);
        return;
      }
    } catch {
      // fall back to window.open
    }
    window.open(safe, '_blank', 'noopener,noreferrer');
  }

  async function saveTextExportFile(filename, content, mimeType = 'application/json') {
    const tauriInvoke = window.__TAURI__?.core?.invoke;
    if (typeof tauriInvoke === 'function') {
      try {
        const savedPath = await tauriInvoke('save_config_export', { filename, content });
        return { ok: true, method: 'tauri', path: savedPath };
      } catch {
        // fallback below
      }
    }
    try {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true, method: 'download', path: filename };
    } catch (err) {
      return { ok: false, error: err?.message || '导出文件失败' };
    }
  }

  async function maybeCompressImage(file, options) {
    if (!options.enabled) return { file, savedBytes: 0 };
    const mime = inferMime(file);
    if (!mime.startsWith('image/') || mime === 'image/gif' || mime === 'image/svg+xml' || mime === 'image/x-icon') {
      return { file, savedBytes: 0 };
    }

    const maxDim = Number(options.maxWidth) || 0;
    const targetFormat = options.format === 'keep' ? mime : options.format;
    const quality = maxDim === 1280 ? 0.78 : maxDim === 1920 ? 0.8 : 0.82;

    try {
      const imgUrl = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      URL.revokeObjectURL(imgUrl);

      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (maxDim > 0 && (width > maxDim || height > maxDim)) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { file, savedBytes: 0 };

      if (targetFormat === 'image/jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(img, 0, 0, width, height);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, targetFormat, quality));
      if (!blob) return { file, savedBytes: 0 };

      if (options.format === 'keep' && blob.size >= file.size) {
        return { file, savedBytes: 0 };
      }

      let newName = file.name;
      if (targetFormat === 'image/webp' && !/\.webp$/i.test(newName)) {
        newName = newName.replace(/\.[^.]+$/, '') + '.webp';
      } else if (targetFormat === 'image/jpeg' && !/\.jpe?g$/i.test(newName)) {
        newName = newName.replace(/\.[^.]+$/, '') + '.jpg';
      }

      const outFile = new File([blob], newName, { type: targetFormat, lastModified: Date.now() });
      return { file: outFile, savedBytes: Math.max(0, file.size - outFile.size) };
    } catch {
      return { file, savedBytes: 0 };
    }
  }

  // ---------- Standalone R2 Adapter ----------

  function getClient() {
    if (!window.R2Client) {
      throw new Error('R2 客户端模块未加载，请重新构建 r2-bundle.js');
    }
    return window.R2Client;
  }

  const adapter = {
    init(cfg) {
      if (!window.R2Client) return;
      if (cfg.r2Endpoint && cfg.r2AccessKey && cfg.r2SecretKey && cfg.r2Bucket) {
        window.R2Client.initR2Client({
          endpoint: cfg.r2Endpoint,
          accessKeyId: cfg.r2AccessKey,
          secretAccessKey: cfg.r2SecretKey,
          bucket: cfg.r2Bucket,
          publicBaseUrl: cfg.publicBaseOverride || undefined,
        });
      } else {
        window.R2Client.resetR2Client?.();
      }
    },
    isConfigured(cfg) {
      return Boolean(
        window.R2Client
        && cfg.r2Endpoint
        && cfg.r2AccessKey
        && cfg.r2SecretKey
        && cfg.r2Bucket
        && window.R2Client.isConfigured()
      );
    },
    async checkHealth(cfg) {
      if (!this.isConfigured(cfg)) {
        return { ok: false, label: '未配置', error: '请先配置 R2 凭证或导入迁移配置' };
      }
      const res = await getClient().checkHealth();
      return {
        ok: Boolean(res.ok),
        label: res.ok ? '正常' : (res.corsHint ? 'CORS 错误' : '异常'),
        error: res.error,
        corsHint: res.corsHint,
        bucket: cfg.r2Bucket,
      };
    },
    signUpload(params) {
      return getClient().createUploadUrl(params.filename, params.contentType || 'application/octet-stream', {
        prefix: params.prefix,
        relativePath: params.relativePath,
        strategy: params.strategy,
        cacheControl: params.cacheControl,
        temporary: params.temporary,
        tempTtl: params.tempTtl,
        tempPrefix: params.tempPrefix,
      });
    },
    listObjects(params) {
      return getClient().listObjects(params);
    },
    deleteObject(key) {
      return getClient().deleteObject(key);
    },
    deleteObjects(keys) {
      return getClient().deleteObjects(keys);
    },
    renameObject(oldKey, newKey) {
      return getClient().renameObject(oldKey, newKey);
    },
    batchTransfer(action, keys, targetPrefix) {
      return getClient().batchMoveOrCopy(action, keys, targetPrefix);
    },
    headObject(key) {
      return getClient().headObject(key);
    },
    presignGet(key, options = {}) {
      return getClient().createDownloadUrl(key, options);
    },
    getTempSummary(prefix) {
      return getClient().getTempSummary(prefix);
    },
    cleanupTemp(params) {
      return getClient().cleanupTempObjects({
        mode: params?.mode || 'expired',
        tier: params?.tier,
        tempRoot: params?.prefix,
      });
    },
    getTempLifecycle(prefix) {
      return getClient().getTempLifecycleStatus(prefix);
    },
    ensureTempLifecycle(prefix) {
      return getClient().ensureTempLifecycleRules(prefix);
    },
  };

  // ---------- Main Boot ----------

  function initAndroidApp() {
    const DEFAULT_CFG = {
      apiBase: '',
      authToken: '',
      publicBaseOverride: '',
      defaultPrefix: '',
      defaultStrategy: 'hash',
      defaultCopyFormat: 'url',
      theme: 'system',
      browseMode: 'folder',
      viewMode: 'table',
      pageSize: 100,
      tempPrefix: '',
      hideTempInNormal: true,
      tempMode: false,
      tempTtl: '1d',
      tempLinkMode: 'public',
      tempAutoCopy: true,
      r2Endpoint: '',
      r2AccessKey: '',
      r2SecretKey: '',
      r2Bucket: '',
      activeProfileId: 'default',
      profiles: [],
    };

    function syncActiveProfileToRoot(cfg) {
      if (!Array.isArray(cfg.profiles) || !cfg.profiles.length) return;
      let active = cfg.profiles.find((p) => p.id === cfg.activeProfileId);
      if (!active) {
        active = cfg.profiles[0];
        cfg.activeProfileId = active.id;
      }
      cfg.r2Endpoint = active.r2Endpoint || '';
      cfg.r2AccessKey = active.r2AccessKey || '';
      cfg.r2SecretKey = active.r2SecretKey || '';
      cfg.r2Bucket = active.r2Bucket || '';
      cfg.publicBaseOverride = active.publicBaseOverride || '';
      cfg.defaultPrefix = active.defaultPrefix || '';
      cfg.defaultStrategy = active.defaultStrategy || 'hash';
    }

    function loadCfg() {
      let raw = {};
      try {
        raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
      } catch {
        raw = {};
      }
      const cfg = { ...DEFAULT_CFG, ...raw };
      if (!Array.isArray(cfg.profiles) || cfg.profiles.length === 0) {
        cfg.profiles = [{
          id: 'default',
          name: cfg.r2Bucket || '默认配置',
          r2Endpoint: cfg.r2Endpoint || '',
          r2AccessKey: cfg.r2AccessKey || '',
          r2SecretKey: cfg.r2SecretKey || '',
          r2Bucket: cfg.r2Bucket || '',
          publicBaseOverride: cfg.publicBaseOverride || '',
          defaultPrefix: cfg.defaultPrefix || '',
          defaultStrategy: cfg.defaultStrategy || 'hash',
        }];
        cfg.activeProfileId = 'default';
      }
      syncActiveProfileToRoot(cfg);
      return cfg;
    }

    function saveCfg(cfg) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    }

    function loadHistory() {
      try {
        const arr = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    }

    function saveHistory(items) {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY)));
    }

    let CFG = loadCfg();
    let editingProfileId = CFG.activeProfileId;
    let activeNav = 'upload';

    // Temp & lifecycle state
    let tempTierFilter = '';
    let tempSummary = null;
    let tempLifecycleStatus = null;
    let savedNormalPrefix = '';

    // Upload state
    let queue = [];
    let seq = 1;
    let isUploading = false;
    let uploadCancelled = false;
    let uploadStartTime = 0;
    let uploadHistory = loadHistory();

    // Explorer state
    let page = 1;
    let tokenStack = [''];
    let nextToken = null;
    let currentPrefix = '';
    let currentCommonPrefixes = [];
    let currentObjects = [];
    let filteredObjects = [];
    let selectedKeys = new Set();
    let typeFilter = 'all';
    let sortBy = 'default';
    let quickFilterText = '';
    let isListing = false;
    let activePreviewIndex = -1;
    let activePreviewObj = null;

    // Migration state
    const Migration = window.R2ConfigMigration;
    let currentMigrateTab = 'export';
    let lastPreviewedBundle = null;

    // Toast timer
    let toastTimer = null;

    function getActiveTempRoot() {
      return normalizePrefix(CFG.tempPrefix) || '_tmp';
    }

    function parseTempMeta(key, lastModified) {
      const root = getActiveTempRoot();
      const cleanKey = String(key || '').replace(/^\/+/, '');
      const pfx = `${root}/`;
      if (!cleanKey.startsWith(pfx)) {
        return { isTemp: false, tier: null, ttlDays: null, expired: false, remainingMs: null, label: '', badgeClass: '' };
      }
      const rest = cleanKey.slice(pfx.length);
      const firstSeg = rest.split('/')[0];
      const tier = TEMP_TTL_DAYS[firstSeg] ? firstSeg : null;
      const ttlDays = tier ? TEMP_TTL_DAYS[tier] : null;
      if (!ttlDays || !lastModified) {
        return { isTemp: true, tier, ttlDays, expired: false, remainingMs: null, label: tier ? `临时 ${TEMP_TTL_LABELS[tier]}` : '临时', badgeClass: 'ok' };
      }
      const lm = new Date(lastModified).getTime();
      if (Number.isNaN(lm)) {
        return { isTemp: true, tier, ttlDays, expired: false, remainingMs: null, label: '临时', badgeClass: 'ok' };
      }
      const remainingMs = lm + ttlDays * 86_400_000 - Date.now();
      if (remainingMs <= 0) {
        return { isTemp: true, tier, ttlDays, expired: true, remainingMs, label: '已到期', badgeClass: 'expired' };
      }
      const hours = remainingMs / 3_600_000;
      let timeText;
      if (hours < 1) timeText = `剩 ${Math.max(1, Math.ceil(remainingMs / 60_000))} 分钟`;
      else if (hours < 24) timeText = `剩 ${Math.ceil(hours)} 小时`;
      else timeText = `剩 ${Math.ceil(hours / 24)} 天`;

      return {
        isTemp: true,
        tier,
        ttlDays,
        expired: false,
        remainingMs,
        label: timeText,
        badgeClass: hours <= 6 ? 'soon' : 'ok',
      };
    }

    // ---------- Toast ----------

    const TOAST_ICONS = {
      success: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
      error: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>',
      warning: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
      info: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>',
    };

    function toast(msg, type = 'success', ms = 2500) {
      const el = $('toast');
      if (!el) return;
      el.classList.remove('toast-success', 'toast-error', 'toast-warning', 'toast-info');
      el.classList.add(`toast-${type}`);
      const iconEl = $('toastIcon');
      const msgEl = el.querySelector('.m-toast-msg');
      if (iconEl) iconEl.innerHTML = TOAST_ICONS[type] || TOAST_ICONS.info;
      if (msgEl) msgEl.textContent = msg;

      if (toastTimer) clearTimeout(toastTimer);
      el.classList.add('show');
      toastTimer = setTimeout(() => {
        el.classList.remove('show');
        toastTimer = null;
      }, ms);
    }

    // ---------- Sheet Manager ----------

    const openSheets = [];

    function syncSheetBodyLock() {
      document.body.classList.toggle('sheet-open', openSheets.length > 0);
    }

    function openSheet(id) {
      const el = $(id);
      if (!el) return;
      el.classList.remove('hidden');
      const idx = openSheets.indexOf(id);
      if (idx >= 0) openSheets.splice(idx, 1);
      openSheets.push(id);
      syncSheetBodyLock();
    }

    function closeSheet(id) {
      const el = $(id);
      if (!el) return;
      el.classList.add('hidden');
      const idx = openSheets.indexOf(id);
      if (idx >= 0) openSheets.splice(idx, 1);
      syncSheetBodyLock();
      el.dispatchEvent(new CustomEvent('sheet:closed'));
    }

    document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
      btn.addEventListener('click', () => closeSheet(btn.getAttribute('data-close-sheet')));
    });

    document.querySelectorAll('.m-sheet-overlay').forEach((overlay) => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeSheet(overlay.id);
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && openSheets.length > 0) {
        closeSheet(openSheets[openSheets.length - 1]);
      }
    });

    function confirmModal({ title = '确认操作', message = '', items = [], okText = '确认', danger = true }) {
      return new Promise((resolve) => {
        const sheet = $('confirmSheet');
        $('confirmTitle').textContent = title;
        $('confirmMessage').textContent = message;

        const listEl = $('confirmList');
        if (items.length) {
          const preview = items.slice(0, 8).map((it) => `<li>${escapeHtml(it)}</li>`).join('');
          const extra = items.length > 8 ? `<li style="color:var(--text-muted)">... 等共 ${items.length} 项</li>` : '';
          listEl.innerHTML = preview + extra;
          listEl.classList.remove('hidden');
        } else {
          listEl.innerHTML = '';
          listEl.classList.add('hidden');
        }

        const okBtn = $('btnConfirmOk');
        const cancelBtn = $('btnConfirmCancel');
        okBtn.textContent = okText;
        okBtn.className = danger ? 'm-btn m-btn-danger' : 'm-btn m-btn-primary';

        let resolved = false;
        const finish = (val) => {
          if (resolved) return;
          resolved = true;
          okBtn.onclick = null;
          cancelBtn.onclick = null;
          sheet.removeEventListener('sheet:closed', onClosed);
          if (!sheet.classList.contains('hidden')) closeSheet('confirmSheet');
          resolve(val);
        };
        const onClosed = () => finish(false);

        okBtn.onclick = () => finish(true);
        cancelBtn.onclick = () => finish(false);
        sheet.addEventListener('sheet:closed', onClosed);
        openSheet('confirmSheet');
      });
    }

    function promptPathModal({ title, label, initialValue = '', hint = '', placeholder = '', allowEmpty = false }) {
      return new Promise((resolve) => {
        const sheet = $('pathSheet');
        const form = $('pathDialogForm');
        const input = $('pathDialogInput');

        $('pathDialogTitle').textContent = title;
        $('pathDialogLabel').textContent = label;
        $('pathDialogHint').textContent = hint;
        input.value = initialValue;
        input.placeholder = placeholder;
        input.required = !allowEmpty;

        let resolved = false;
        const finish = (val) => {
          if (resolved) return;
          resolved = true;
          form.onsubmit = null;
          sheet.removeEventListener('sheet:closed', onClosed);
          if (!sheet.classList.contains('hidden')) closeSheet('pathSheet');
          resolve(val);
        };
        const onClosed = () => finish(null);

        form.onsubmit = (e) => {
          e.preventDefault();
          const val = input.value.trim();
          if (!allowEmpty && !val) return;
          finish(val);
        };
        sheet.addEventListener('sheet:closed', onClosed);
        openSheet('pathSheet');
        setTimeout(() => {
          input.focus();
          input.select();
        }, 60);
      });
    }

    // ---------- Theme ----------

    const colorSchemeQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

    function isCurrentlyDark() {
      return document.documentElement.classList.contains('dark-mode');
    }

    function updateThemeToggleIcon() {
      const dark = isCurrentlyDark();
      $('themeIconSun')?.classList.toggle('hidden', !dark);
      $('themeIconMoon')?.classList.toggle('hidden', dark);
    }

    function applyTheme(theme) {
      const root = document.documentElement;
      root.classList.remove('dark-mode');
      if (theme === 'light') {
        root.setAttribute('data-theme', 'light');
      } else if (theme === 'dark') {
        root.setAttribute('data-theme', 'dark');
        root.classList.add('dark-mode');
      } else {
        root.removeAttribute('data-theme');
        if (colorSchemeQuery?.matches) {
          root.classList.add('dark-mode');
        }
      }
      updateThemeToggleIcon();
    }

    if (colorSchemeQuery?.addEventListener) {
      colorSchemeQuery.addEventListener('change', () => {
        if (CFG.theme === 'system') applyTheme('system');
      });
    }

    $('btnThemeToggle').addEventListener('click', () => {
      CFG.theme = isCurrentlyDark() ? 'light' : 'dark';
      saveCfg(CFG);
      applyTheme(CFG.theme);
      $('cfgTheme').value = CFG.theme;
      toast(`已切换至${CFG.theme === 'dark' ? '深色' : '浅色'}模式`, 'info', 1500);
    });

    applyTheme(CFG.theme);

    // ---------- Primary 4-Tab Bottom Navigation ----------

    function navigateTab(tabName) {
      const valid = new Set(['upload', 'files', 'migrate', 'settings']);
      const target = valid.has(tabName) ? tabName : 'upload';
      activeNav = target;

      const viewMap = {
        upload: 'viewUpload',
        files: 'viewFiles',
        migrate: 'viewMigrate',
        settings: 'viewSettings',
      };

      Object.entries(viewMap).forEach(([key, id]) => {
        $(id)?.classList.toggle('active', key === target);
      });

      document.querySelectorAll('.m-nav-item[data-nav]').forEach((btn) => {
        const isActive = btn.getAttribute('data-nav') === target;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', String(isActive));
      });

      updateBatchBar();

      if (target === 'migrate') {
        refreshMigrateViewState();
      } else if (target === 'settings') {
        syncSettingsFormFromCfg();
      }

      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    document.querySelectorAll('.m-nav-item[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => navigateTab(btn.getAttribute('data-nav')));
    });

    $('btnBannerImport')?.addEventListener('click', () => {
      navigateTab('migrate');
      switchMigrateTab('import');
    });
    $('btnBannerSettings')?.addEventListener('click', () => navigateTab('settings'));

    // ---------- Topbar Profile Switcher & Health ----------

    function updateTopbarProfileUI() {
      const active = CFG.profiles.find((p) => p.id === CFG.activeProfileId) || CFG.profiles[0];
      const configured = adapter.isConfigured(CFG);
      $('topbarProfileName').textContent = active?.name || CFG.r2Bucket || 'R2 对象存储';
      $('topbarBucketSub').textContent = configured
        ? `Bucket: ${CFG.r2Bucket}`
        : '点击配置或导入存储桶';
      $('uploadSetupBanner')?.classList.toggle('hidden', configured);
    }

    function openProfileSwitcher() {
      const list = $('profileSheetList');
      list.innerHTML = CFG.profiles.map((p) => {
        const isActive = p.id === CFG.activeProfileId;
        const name = p.name || p.r2Bucket || '未命名配置';
        const sub = p.r2Bucket ? `Bucket: ${p.r2Bucket}` : '尚未填写存储桶凭证';
        return `
          <button type="button" class="m-profile-option ${isActive ? 'active' : ''}" data-pick-profile="${escapeHtml(p.id)}">
            <span class="m-profile-option-info">
              <span class="m-profile-option-name">${escapeHtml(name)}</span>
              <span class="m-profile-option-sub">${escapeHtml(sub)}</span>
            </span>
            ${isActive ? '<span class="m-profile-check">✓</span>' : ''}
          </button>
        `;
      }).join('');

      list.querySelectorAll('[data-pick-profile]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const nextId = btn.getAttribute('data-pick-profile');
          closeSheet('profileSheet');
          if (!nextId || nextId === CFG.activeProfileId) return;
          CFG.activeProfileId = nextId;
          syncActiveProfileToRoot(CFG);
          editingProfileId = CFG.activeProfileId;
          saveCfg(CFG);
          adapter.init(CFG);
          applyFormDefaults(true);
          updateTopbarProfileUI();
          syncSettingsFormFromCfg();
          const chosen = CFG.profiles.find((p) => p.id === CFG.activeProfileId);
          toast(`已切换配置：${chosen?.name || chosen?.r2Bucket || ''}`, 'info', 2000);
          await checkHealth();
          refreshList(true);
          refreshTempSummary();
          refreshLifecycleStatus();
        });
      });

      openSheet('profileSheet');
    }

    $('btnProfilePicker').addEventListener('click', openProfileSwitcher);
    $('btnProfileSheetImport').addEventListener('click', () => {
      closeSheet('profileSheet');
      navigateTab('migrate');
      switchMigrateTab('import');
    });
    $('btnProfileSheetManage').addEventListener('click', () => {
      closeSheet('profileSheet');
      navigateTab('settings');
    });

    function setHealthUI(status, text, title) {
      const el = $('healthStatus');
      el.classList.remove('healthy', 'unhealthy', 'checking');
      el.classList.add(status);
      el.title = title || text;
      const txt = el.querySelector('.m-health-text');
      if (txt) txt.textContent = text;
    }

    async function checkHealth() {
      setHealthUI('checking', '检测中');
      try {
        const res = await adapter.checkHealth(CFG);
        updateTopbarProfileUI();
        if (res.ok) {
          setHealthUI('healthy', res.label || '正常', `已连接存储桶：${CFG.r2Bucket}`);
          return true;
        }
        setHealthUI('unhealthy', res.label || '异常', res.error || '连接失败');
        return false;
      } catch (err) {
        setHealthUI('unhealthy', '离线', err?.message || '无法连接');
        return false;
      }
    }

    $('healthStatus').addEventListener('click', async () => {
      if (!adapter.isConfigured(CFG)) {
        toast('请先配置 R2 凭证或导入配置', 'warning');
        navigateTab('settings');
        return;
      }
      const ok = await checkHealth();
      if (ok) toast(`存储桶 ${CFG.r2Bucket} 连接正常`, 'success', 1800);
      else toast($('healthStatus').title || '连接检测失败', 'error', 3000);
    });

    // ---------- Password Visibility Helper ----------

    function setupPasswordToggle(btnId, inputId) {
      const btn = $(btnId);
      const input = $(inputId);
      if (!btn || !input) return;
      btn.addEventListener('click', () => {
        input.type = input.type === 'password' ? 'text' : 'password';
      });
    }
    setupPasswordToggle('btnToggleSecret', 'cfgSecretKey');
    setupPasswordToggle('btnToggleExportPwd', 'migrateExportPassword');

    // ---------- Settings View ----------

    function renderSettingsProfileSelect(selectedId) {
      const sel = $('cfgProfileSelect');
      if (!sel) return;
      sel.innerHTML = CFG.profiles
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.r2Bucket || '未命名配置')}</option>`)
        .join('');
      sel.value = selectedId || CFG.activeProfileId;
      $('btnDeleteProfile').disabled = CFG.profiles.length <= 1;
    }

    function fillProfileFields(profile) {
      if (!profile) return;
      $('cfgProfileName').value = profile.name || '';
      $('cfgEndpoint').value = profile.r2Endpoint || '';
      $('cfgAccessKey').value = profile.r2AccessKey || '';
      $('cfgSecretKey').value = profile.r2SecretKey || '';
      $('cfgBucket').value = profile.r2Bucket || '';
      $('cfgPublicBase').value = profile.publicBaseOverride || '';
      $('cfgDefaultPrefix').value = profile.defaultPrefix || '';
      $('cfgDefaultStrategy').value = profile.defaultStrategy || 'hash';
    }

    function syncSettingsFormFromCfg() {
      editingProfileId = CFG.activeProfileId;
      renderSettingsProfileSelect(editingProfileId);
      const active = CFG.profiles.find((p) => p.id === editingProfileId) || CFG.profiles[0];
      fillProfileFields(active);
      $('cfgTheme').value = CFG.theme || 'system';
      $('cfgDefaultCopyFormat').value = CFG.defaultCopyFormat || 'url';
      $('cfgTempPrefix').value = CFG.tempPrefix || '';
      $('cfgHideTempInNormal').checked = CFG.hideTempInNormal !== false;
    }

    $('cfgProfileSelect').addEventListener('change', (e) => {
      editingProfileId = e.target.value;
      const p = CFG.profiles.find((item) => item.id === editingProfileId);
      if (p) fillProfileFields(p);
    });

    $('btnNewProfile').addEventListener('click', () => {
      const id = 'p_' + Date.now().toString(36);
      const newProfile = {
        id,
        name: `新配置 ${CFG.profiles.length + 1}`,
        r2Endpoint: '',
        r2AccessKey: '',
        r2SecretKey: '',
        r2Bucket: '',
        publicBaseOverride: '',
        defaultPrefix: '',
        defaultStrategy: 'hash',
      };
      CFG.profiles.push(newProfile);
      editingProfileId = id;
      renderSettingsProfileSelect(id);
      fillProfileFields(newProfile);
      $('cfgProfileName').focus();
      toast('已新建空白配置，请填写后保存', 'info', 2000);
    });

    $('btnDeleteProfile').addEventListener('click', async () => {
      if (CFG.profiles.length <= 1) return;
      const target = CFG.profiles.find((p) => p.id === editingProfileId);
      const confirmed = await confirmModal({
        title: '删除存储桶配置',
        message: `确认删除配置「${target?.name || target?.r2Bucket || '未命名配置'}」？仅删除本机凭证，不会影响云端数据。`,
        okText: '确认删除',
        danger: true,
      });
      if (!confirmed) return;

      CFG.profiles = CFG.profiles.filter((p) => p.id !== editingProfileId);
      editingProfileId = CFG.profiles[0].id;
      CFG.activeProfileId = editingProfileId;
      syncActiveProfileToRoot(CFG);
      saveCfg(CFG);
      adapter.init(CFG);
      syncSettingsFormFromCfg();
      updateTopbarProfileUI();
      toast('已删除配置', 'info');
      await checkHealth();
      refreshList(true);
    });

    $('btnCopyCors').addEventListener('click', async () => {
      const text = $('corsExampleJson')?.textContent || '';
      const ok = await copyText(text);
      toast(ok ? '已复制 CORS 配置示例' : '复制失败', ok ? 'success' : 'error');
    });

    $('btnSettingsOpenMigrate').addEventListener('click', () => {
      navigateTab('migrate');
      switchMigrateTab('export');
    });

    $('settingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();

      const publicBase = $('cfgPublicBase').value.trim().replace(/\/+$/, '');
      const defaultPrefix = normalizePrefix($('cfgDefaultPrefix').value);
      const defaultStrategy = $('cfgDefaultStrategy').value === 'original' ? 'original' : 'hash';
      const theme = $('cfgTheme').value;
      const defaultCopyFormat = $('cfgDefaultCopyFormat').value || 'url';

      const idx = CFG.profiles.findIndex((p) => p.id === editingProfileId);
      const updatedProfile = {
        id: editingProfileId,
        name: $('cfgProfileName').value.trim() || $('cfgBucket').value.trim() || '默认配置',
        r2Endpoint: $('cfgEndpoint').value.trim().replace(/\/+$/, ''),
        r2AccessKey: $('cfgAccessKey').value.trim(),
        r2SecretKey: $('cfgSecretKey').value.trim(),
        r2Bucket: $('cfgBucket').value.trim(),
        publicBaseOverride: publicBase,
        defaultPrefix,
        defaultStrategy,
      };
      if (idx >= 0) CFG.profiles[idx] = updatedProfile;
      else CFG.profiles.push(updatedProfile);
      CFG.activeProfileId = updatedProfile.id;
      syncActiveProfileToRoot(CFG);

      CFG.theme = theme;
      CFG.defaultCopyFormat = defaultCopyFormat;
      CFG.tempPrefix = normalizePrefix($('cfgTempPrefix').value);
      CFG.hideTempInNormal = $('cfgHideTempInNormal').checked;
      saveCfg(CFG);

      applyTheme(CFG.theme);
      applyFormDefaults(true);
      updateTempUploadUI();
      updateTopbarProfileUI();
      adapter.init(CFG);
      renderSettingsProfileSelect(CFG.activeProfileId);

      const ok = await checkHealth();
      if (ok) {
        toast('设置已保存并连接成功', 'success');
        refreshList(true);
        refreshTempSummary();
        refreshLifecycleStatus();
      } else if (!adapter.isConfigured(CFG)) {
        toast('设置已保存，请补全 R2 凭证', 'warning');
      } else {
        toast('设置已保存，但连接检测未通过', 'warning', 3200);
      }
    });

    function applyFormDefaults(force) {
      if (force || !$('prefix').value) {
        $('prefix').value = CFG.defaultPrefix || '';
      }
      $('strategy').value = CFG.defaultStrategy || 'hash';
      $('copyFormatSelect').value = CFG.defaultCopyFormat || 'url';
    }

    // ---------- Config Migration View ----------

    function getCurrentExportBundle() {
      if (!Migration) throw new Error('配置迁移模块未加载');
      const scope = $('migrateExportScope')?.value === 'active' ? 'active' : 'all';
      const includePreferences = $('migrateIncludePrefs') ? $('migrateIncludePrefs').checked : true;
      return Migration.buildExportBundle(CFG, {
        mode: 'desktop',
        scope,
        includePreferences,
        includeWebAuth: true,
      });
    }

    function updateMigrateExportSummary() {
      const box = $('migrateExportSummary');
      if (!box || !Migration) return;
      const bundle = getCurrentExportBundle();
      const summary = Migration.summarizeBundle(bundle);
      const names = summary.profileNames.slice(0, 4).map((n) => `<code>${escapeHtml(n)}</code>`).join(' ');
      const more = summary.profileNames.length > 4 ? ` 等共 ${summary.profileNames.length} 个` : '';
      const lines = [
        `<div><strong>存储桶配置：</strong>${summary.profileCount} 个 ${names}${more}</div>`,
      ];
      if (summary.hasPreferences) {
        lines.push('<div><strong>偏好设置：</strong>主题、复制格式、视图与临时上传选项</div>');
      }
      box.innerHTML = lines.join('');

      const cryptoHint = $('migrateExportCryptoHint');
      if (cryptoHint && !Migration.isEncryptionSupported()) {
        cryptoHint.textContent = '当前环境不支持 AES 加密口令，仍可使用明文导出与迁移码';
        const pwdInput = $('migrateExportPassword');
        if (pwdInput) {
          pwdInput.value = '';
          pwdInput.disabled = true;
        }
      }
    }

    function hideMigrateQr() {
      $('migrateQrBox')?.classList.add('hidden');
      const qrBtn = $('btnToggleQrExport');
      if (qrBtn) qrBtn.dataset.open = 'false';
    }

    function showMigrateExportResult(html, variant = 'success') {
      const el = $('migrateExportResult');
      if (!el) return;
      el.classList.remove('hidden', 'is-warning', 'is-error', 'is-success');
      el.classList.add(`is-${variant}`);
      el.innerHTML = html;
    }

    function switchMigrateTab(tab) {
      currentMigrateTab = tab === 'import' ? 'import' : 'export';
      const isExport = currentMigrateTab === 'export';
      $('tabMigrateExport').classList.toggle('active', isExport);
      $('tabMigrateExport').setAttribute('aria-selected', String(isExport));
      $('tabMigrateImport').classList.toggle('active', !isExport);
      $('tabMigrateImport').setAttribute('aria-selected', String(!isExport));
      $('migrateExportPanel').classList.toggle('hidden', !isExport);
      $('migrateImportPanel').classList.toggle('hidden', isExport);
      if (isExport) updateMigrateExportSummary();
    }

    function refreshMigrateViewState() {
      $('btnQuickShareConfig')?.classList.toggle('hidden', typeof navigator.share !== 'function');
      $('btnImportScanQrImage')?.classList.toggle('hidden', typeof window.BarcodeDetector === 'undefined');
      updateMigrateExportSummary();
    }

    $('tabMigrateExport').addEventListener('click', () => switchMigrateTab('export'));
    $('tabMigrateImport').addEventListener('click', () => switchMigrateTab('import'));

    $('migrateExportScope').addEventListener('change', () => {
      updateMigrateExportSummary();
      hideMigrateQr();
    });
    $('migrateIncludePrefs').addEventListener('change', () => {
      updateMigrateExportSummary();
      hideMigrateQr();
    });
    $('migrateExportPassword').addEventListener('input', () => hideMigrateQr());

    $('btnQuickExportFile').addEventListener('click', async () => {
      try {
        const bundle = getCurrentExportBundle();
        const password = ($('migrateExportPassword').value || '').trim();
        const jsonText = await Migration.serializeExportJson(bundle, password);
        const dateTag = new Date().toISOString().slice(0, 10);
        const filename = password
          ? `r2upload-config-encrypted-${dateTag}.json`
          : `r2upload-config-${dateTag}.json`;

        const saved = await saveTextExportFile(filename, jsonText, 'application/json');
        if (!saved.ok) throw new Error(saved.error || '文件导出失败');

        if (saved.method === 'tauri') {
          showMigrateExportResult(
            `<strong>已保存${password ? '加密' : ''}配置文件：</strong><div class="m-migrate-path">${escapeHtml(saved.path)}</div>`,
            password ? 'success' : 'warning'
          );
          toast('配置文件已保存到本机', 'success', 2800);
        } else {
          showMigrateExportResult(
            `<strong>已导出文件：</strong><code>${escapeHtml(filename)}</code>`,
            password ? 'success' : 'warning'
          );
          toast(password ? '已导出加密配置文件' : '已导出配置文件（含密钥请妥善保管）', password ? 'success' : 'warning', 3000);
        }
      } catch (err) {
        toast('导出失败：' + (err?.message || err), 'error');
      }
    });

    $('btnQuickCopyToken').addEventListener('click', async () => {
      try {
        const bundle = getCurrentExportBundle();
        const password = ($('migrateExportPassword').value || '').trim();
        const token = await Migration.encodeTransferToken(bundle, password);
        const ok = await copyText(token);
        if (!ok) throw new Error('无法写入剪贴板');
        showMigrateExportResult(
          `<strong>已复制${password ? '加密' : ''}迁移码</strong>（${token.length} 字符）。在新设备打开「迁移 → 导入迁移 → 从剪贴板粘贴」即可恢复。`,
          password ? 'success' : 'warning'
        );
        toast(password ? '已复制加密迁移码' : '已复制迁移码（发送后建议清理）', password ? 'success' : 'warning', 3000);
      } catch (err) {
        toast('复制迁移码失败：' + (err?.message || err), 'error');
      }
    });

    $('btnToggleQrExport').addEventListener('click', async () => {
      const qrBox = $('migrateQrBox');
      const qrBtn = $('btnToggleQrExport');
      if (qrBtn.dataset.open === 'true' && !qrBox.classList.contains('hidden')) {
        hideMigrateQr();
        return;
      }
      if (!window.QRCodeLite) {
        toast('二维码模块未加载', 'error');
        return;
      }
      try {
        const bundle = getCurrentExportBundle();
        const password = ($('migrateExportPassword').value || '').trim();
        const token = await Migration.encodeTransferToken(bundle, password);
        const qr = window.QRCodeLite.toSvg(token, { margin: 3 });
        $('migrateQrSvgWrap').innerHTML = qr.svg;
        $('migrateQrCaption').textContent =
          `${password ? '已加密迁移码' : '明文迁移码（含密钥）'} · ${qr.byteLength} 字节 · QR v${qr.version}`;
        qrBox.classList.remove('hidden');
        qrBtn.dataset.open = 'true';
      } catch (err) {
        hideMigrateQr();
        showMigrateExportResult(
          `<strong>配置较长无法生成单张二维码：</strong>${escapeHtml(err?.message || err)}。建议切换为「仅导出当前存储桶配置」或使用「复制迁移码」。`,
          'warning'
        );
        toast('数据较长，建议使用迁移码或 JSON 文件', 'warning', 3000);
      }
    });

    $('btnQuickShareConfig').addEventListener('click', async () => {
      if (typeof navigator.share !== 'function') return;
      try {
        const bundle = getCurrentExportBundle();
        const password = ($('migrateExportPassword').value || '').trim();
        const dateTag = new Date().toISOString().slice(0, 10);
        const filename = password
          ? `r2upload-config-encrypted-${dateTag}.json`
          : `r2upload-config-${dateTag}.json`;
        const jsonText = await Migration.serializeExportJson(bundle, password);

        const file = new File([jsonText], filename, { type: 'application/json' });
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
          await navigator.share({ title: 'R2 Upload 配置迁移', files: [file] });
          toast('已调起系统分享', 'success');
          return;
        }
        const token = await Migration.encodeTransferToken(bundle, password);
        await navigator.share({ title: 'R2 Upload 配置迁移码', text: token });
        toast('已调起系统分享', 'success');
      } catch (err) {
        if (err?.name !== 'AbortError') {
          toast('系统分享失败：' + (err?.message || err), 'error');
        }
      }
    });

    function renderImportPreviewBox(bundle) {
      const box = $('migrateImportPreview');
      if (!box || !Migration) return;
      const summary = Migration.summarizeBundle(bundle);
      const lines = [
        `<strong>识别成功（v${summary.version} ${summary.sourceMode === 'web' ? '网页端' : '客户端'}导出）</strong>`,
      ];
      if (summary.profileCount > 0) {
        const badges = summary.profileNames.map((n) => `<span class="m-badge ok">${escapeHtml(n)}</span>`).join('');
        lines.push(`<div class="m-preview-badges">存储桶 (${summary.profileCount})：${badges}</div>`);
      }
      if (summary.hasPreferences) {
        lines.push('<div>包含主题、复制格式与临时模式偏好</div>');
      }
      box.classList.remove('hidden', 'is-error', 'is-warning');
      box.classList.add('is-success');
      box.innerHTML = lines.join('');
    }

    function showImportPreviewError(message) {
      const box = $('migrateImportPreview');
      if (!box) return;
      box.classList.remove('hidden', 'is-success', 'is-warning');
      box.classList.add('is-error');
      box.innerHTML = `<strong>解析提示：</strong>${escapeHtml(message)}`;
    }

    function inspectImportInputLive() {
      const raw = ($('migrateImportText').value || '').trim();
      const pwdRow = $('migrateImportPasswordRow');
      const previewBox = $('migrateImportPreview');
      lastPreviewedBundle = null;

      if (!raw) {
        pwdRow.classList.add('hidden');
        previewBox.classList.add('hidden');
        return;
      }

      try {
        const inspected = Migration.inspectImportText(raw);
        if (inspected.encrypted) {
          pwdRow.classList.remove('hidden');
          previewBox.classList.add('hidden');
          if (!Migration.isEncryptionSupported()) {
            showImportPreviewError('当前环境不支持 AES 解密');
          }
        } else {
          pwdRow.classList.add('hidden');
          lastPreviewedBundle = inspected.bundle;
          renderImportPreviewBox(inspected.bundle);
        }
      } catch (err) {
        pwdRow.classList.add('hidden');
        showImportPreviewError(err?.message || '无法解析输入内容');
      }
    }

    $('migrateImportText').addEventListener('input', inspectImportInputLive);

    $('btnImportSelectFile').addEventListener('click', () => $('migrateImportFile').click());
    $('migrateImportFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        $('migrateImportText').value = text.trim();
        inspectImportInputLive();
        toast(`已读取：${file.name}`, 'info', 2000);
      } catch (err) {
        toast('读取文件失败：' + (err?.message || err), 'error');
      }
    });

    $('btnImportPasteClipboard').addEventListener('click', async () => {
      try {
        if (!navigator.clipboard?.readText) {
          throw new Error('请直接在下方文本框长按粘贴');
        }
        const text = await navigator.clipboard.readText();
        if (!text || !text.trim()) {
          toast('剪贴板为空', 'warning');
          return;
        }
        $('migrateImportText').value = text.trim();
        inspectImportInputLive();
        toast('已从剪贴板粘贴内容', 'info', 1800);
      } catch (err) {
        $('migrateImportText').focus();
        toast(err?.message || '未授予剪贴板权限，请手动长按粘贴', 'warning', 2800);
      }
    });

    $('btnImportScanQrImage').addEventListener('click', () => $('migrateQrImageFile').click());
    $('migrateQrImageFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || typeof window.BarcodeDetector === 'undefined') return;
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const bitmap = await createImageBitmap(file);
        const results = await detector.detect(bitmap);
        bitmap.close?.();
        const code = results?.[0]?.rawValue;
        if (!code) {
          toast('未在图片中识别到二维码', 'warning');
          return;
        }
        $('migrateImportText').value = code.trim();
        inspectImportInputLive();
        toast('已识别二维码内容', 'success');
      } catch (err) {
        toast('二维码识别失败：' + (err?.message || err), 'error');
      }
    });

    async function decryptAndPreviewImport() {
      const raw = ($('migrateImportText').value || '').trim();
      const password = ($('migrateImportPassword').value || '').trim();
      try {
        const bundle = await Migration.parseImportText(raw, password);
        lastPreviewedBundle = bundle;
        renderImportPreviewBox(bundle);
        toast('解密成功，可点击「确认导入并立即生效」', 'success', 2200);
        return bundle;
      } catch (err) {
        lastPreviewedBundle = null;
        showImportPreviewError(err?.message || '解密失败');
        toast(err?.message || '解密失败', 'error');
        return null;
      }
    }

    $('btnImportDecryptPreview').addEventListener('click', decryptAndPreviewImport);
    $('migrateImportPassword').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        decryptAndPreviewImport();
      }
    });

    $('btnConfirmImport').addEventListener('click', async () => {
      const raw = ($('migrateImportText').value || '').trim();
      if (!raw) {
        toast('请先选择文件或粘贴迁移码 / JSON', 'warning');
        return;
      }
      let bundle = lastPreviewedBundle;
      if (!bundle) {
        const password = ($('migrateImportPassword').value || '').trim();
        try {
          bundle = await Migration.parseImportText(raw, password);
        } catch (err) {
          showImportPreviewError(err?.message || '解析失败');
          toast(err?.message || '导入失败', 'error');
          return;
        }
      }

      const strategy = $('migrateImportStrategy').value === 'replace' ? 'replace' : 'merge';
      const applyPreferences = $('migrateImportApplyPrefs').checked;

      if (strategy === 'replace' && bundle.profiles?.length) {
        const confirmed = await confirmModal({
          title: '确认覆盖现有配置',
          message: `将清空本机现有的 ${CFG.profiles.length} 个配置，并替换为导入的 ${bundle.profiles.length} 个存储桶配置。`,
          okText: '确认覆盖',
          danger: true,
        });
        if (!confirmed) return;
      }

      const applied = Migration.applyImportedBundle(CFG, bundle, {
        mode: 'desktop',
        strategy,
        applyPreferences,
      });

      CFG = applied.cfg;
      syncActiveProfileToRoot(CFG);
      editingProfileId = CFG.activeProfileId;
      saveCfg(CFG);

      applyTheme(CFG.theme);
      applyFormDefaults(true);
      updateTempUploadUI();
      updateExplorerModeUI();
      updateTopbarProfileUI();
      syncSettingsFormFromCfg();
      adapter.init(CFG);

      $('migrateImportText').value = '';
      $('migrateImportPassword').value = '';
      $('migrateImportPasswordRow').classList.add('hidden');
      $('migrateImportPreview').classList.add('hidden');
      lastPreviewedBundle = null;

      const msgParts = [];
      if (applied.importedProfilesCount > 0) msgParts.push(`${applied.importedProfilesCount} 个存储桶配置`);
      if (applied.appliedPreferences) msgParts.push('偏好设置');
      toast(`已成功导入 ${msgParts.join('与') || '配置'}`, 'success', 3000);

      navigateTab('files');
      const ok = await checkHealth();
      refreshList(true);
      if (ok) {
        refreshTempSummary();
        refreshLifecycleStatus();
      }
    });

    // ---------- Upload Tab & History ----------

    function switchUploadTab(tab) {
      const isUpload = tab === 'upload';
      $('tabUpload').classList.toggle('active', isUpload);
      $('tabUpload').setAttribute('aria-selected', String(isUpload));
      $('tabHistory').classList.toggle('active', !isUpload);
      $('tabHistory').setAttribute('aria-selected', String(!isUpload));
      $('uploadPanel').classList.toggle('hidden', !isUpload);
      $('historyPanel').classList.toggle('hidden', isUpload);
      if (!isUpload) renderHistory();
    }

    $('tabUpload').addEventListener('click', () => switchUploadTab('upload'));
    $('tabHistory').addEventListener('click', () => switchUploadTab('history'));

    function updateTabBadges() {
      const qCount = queue.length;
      const qPill = $('queueCountPill');
      qPill.textContent = String(qCount);
      qPill.classList.toggle('hidden', qCount === 0);

      const navBadge = $('navUploadBadge');
      navBadge.textContent = qCount > 99 ? '99+' : String(qCount);
      navBadge.classList.toggle('hidden', qCount === 0);

      const hPill = $('historyCountPill');
      hPill.textContent = String(uploadHistory.length);
      hPill.classList.toggle('hidden', uploadHistory.length === 0);

      const pendingCount = queue.filter((it) => it.status === 'queued' || it.status === 'error' || it.status === 'cancelled').length;
      $('btnUploadAllLabel').textContent = pendingCount > 0 ? `开始上传 (${pendingCount})` : '开始上传';
      $('queueSectionTitle').textContent = `待上传队列 (${qCount})`;
      $('queueSection').classList.toggle('hidden', qCount === 0);
    }

    function renderHistory() {
      const container = $('historyList');
      if (!uploadHistory.length) {
        container.innerHTML = `
          <div class="m-empty">
            <div class="m-empty-title">暂无上传记录</div>
            <div class="m-empty-desc">上传成功的文件会自动记录在此，方便随时复制外链</div>
          </div>
        `;
        return;
      }
      container.innerHTML = uploadHistory.map((item, idx) => {
        const pub = safeHttpUrl(item.publicUrl) || buildPublicUrl(CFG.publicBaseOverride, item.key);
        const tempTag = item.temporary
          ? `<span class="m-exp-badge soon">临时 ${escapeHtml(TEMP_TTL_LABELS[item.tempTtl] || '1 天')}</span>`
          : '';
        return `
          <div class="m-history-card">
            <div class="m-history-key">${escapeHtml(item.key)}</div>
            <div class="m-history-meta">
              ${tempTag}
              <span>${fmtBytes(item.size)}</span>
              <span>·</span>
              <span>${fmtDate(item.uploadedAt)}</span>
            </div>
            ${pub ? `
              <div class="m-history-actions">
                <button type="button" class="m-btn m-btn-secondary m-btn-sm" data-hist-copy="${idx}">复制链接</button>
                <button type="button" class="m-btn m-btn-secondary m-btn-sm" data-hist-open="${idx}">打开链接</button>
              </div>
            ` : ''}
          </div>
        `;
      }).join('');

      container.querySelectorAll('[data-hist-copy]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const item = uploadHistory[Number(btn.getAttribute('data-hist-copy'))];
          if (!item) return;
          const pub = safeHttpUrl(item.publicUrl) || buildPublicUrl(CFG.publicBaseOverride, item.key);
          if (!pub) return;
          const ok = await copyText(formatCopyLink(pub, item.key, $('copyFormatSelect').value));
          toast(ok ? '已复制链接' : '复制失败', ok ? 'success' : 'error');
        });
      });

      container.querySelectorAll('[data-hist-open]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = uploadHistory[Number(btn.getAttribute('data-hist-open'))];
          const pub = item && (safeHttpUrl(item.publicUrl) || buildPublicUrl(CFG.publicBaseOverride, item.key));
          if (pub) openExternalUrl(pub);
        });
      });
    }

    $('btnCopyAllHistory').addEventListener('click', async () => {
      const fmt = $('copyFormatSelect').value;
      const links = uploadHistory
        .map((it) => {
          const pub = safeHttpUrl(it.publicUrl) || buildPublicUrl(CFG.publicBaseOverride, it.key);
          return pub ? formatCopyLink(pub, it.key, fmt) : '';
        })
        .filter(Boolean);
      if (!links.length) {
        toast('没有可复制的公开链接', 'warning');
        return;
      }
      const ok = await copyText(links.join('\n'));
      toast(ok ? `已复制 ${links.length} 条历史链接` : '复制失败', ok ? 'success' : 'error');
    });

    $('btnClearHistory').addEventListener('click', async () => {
      if (!uploadHistory.length) return;
      const confirmed = await confirmModal({
        title: '清空上传历史',
        message: '仅清除本机记录，不会删除 R2 存储桶中的任何文件。',
        okText: '确认清空',
        danger: false,
      });
      if (!confirmed) return;
      uploadHistory = [];
      saveHistory(uploadHistory);
      updateTabBadges();
      renderHistory();
      toast('已清空本机上传历史', 'info');
    });

    // ---------- Temp Upload Mode ----------

    function updateTempUploadUI() {
      const enabled = Boolean(CFG.tempMode);
      const ttl = TEMP_TTL_DAYS[CFG.tempTtl] ? CFG.tempTtl : '1d';
      const root = getActiveTempRoot();

      $('tempModeToggle').checked = enabled;
      $('tempOptionsPanel').classList.toggle('hidden', !enabled);
      $('tempModeBox').classList.toggle('temp-active', enabled);
      $('standardUploadFields').classList.toggle('m-form-dimmed', enabled);

      $('tempTtlGroup').querySelectorAll('[data-temp-ttl]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-temp-ttl') === ttl);
      });

      $('tempLinkMode').value = CFG.tempLinkMode || 'public';
      $('tempAutoCopy').checked = CFG.tempAutoCopy !== false;
      $('tempPathPreview').textContent = `存储路径：${root}/${ttl}/<id>/<原始文件名> · Cache-Control: no-store`;
    }

    $('tempModeToggle').addEventListener('change', (e) => {
      CFG.tempMode = e.target.checked;
      saveCfg(CFG);
      updateTempUploadUI();
      if (CFG.tempMode) {
        toast(`已开启临时上传（${TEMP_TTL_LABELS[CFG.tempTtl] || '1 天'}后自动过期）`, 'info', 2000);
      }
    });

    $('tempTtlGroup').querySelectorAll('[data-temp-ttl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-temp-ttl');
        if (!val || !TEMP_TTL_DAYS[val]) return;
        CFG.tempTtl = val;
        saveCfg(CFG);
        updateTempUploadUI();
      });
    });

    $('tempLinkMode').addEventListener('change', (e) => {
      CFG.tempLinkMode = e.target.value || 'public';
      saveCfg(CFG);
    });

    $('tempAutoCopy').addEventListener('change', (e) => {
      CFG.tempAutoCopy = e.target.checked;
      saveCfg(CFG);
    });

    $('compressImages').addEventListener('change', (e) => {
      $('compressOptions').classList.toggle('hidden', !e.target.checked);
    });

    // ---------- File Selection & Upload Queue ----------

    const fileInput = $('file');
    const mediaInput = $('mediaInput');

    $('btnChoose').addEventListener('click', () => {
      if (!isUploading) fileInput.click();
    });

    $('btnChooseMedia').addEventListener('click', () => {
      if (!isUploading) mediaInput.click();
    });

    function handlePickedFiles(fileList) {
      if (!fileList?.length) return;
      const entries = Array.from(fileList).map((file) => ({ file, relativePath: '' }));
      addFileEntries(entries);
      toast(`已添加 ${entries.length} 个文件到队列`, 'info', 1800);
    }

    fileInput.addEventListener('change', () => {
      handlePickedFiles(fileInput.files);
      fileInput.value = '';
    });

    mediaInput.addEventListener('change', () => {
      handlePickedFiles(mediaInput.files);
      mediaInput.value = '';
    });

    function addFileEntries(entries) {
      entries.forEach(({ file, relativePath }) => {
        const mime = inferMime(file);
        const isImg = mime.startsWith('image/');
        const url = isImg ? URL.createObjectURL(file) : '';
        queue.push({
          id: seq++,
          file,
          relativePath: relativePath || '',
          url,
          status: 'queued',
          progress: 0,
          loadedBytes: 0,
          totalBytes: file.size || 0,
          savedBytes: 0,
          key: '',
          publicUrl: '',
          error: '',
          xhr: null,
        });
      });
      renderQueue();
      updateOverallProgress();
      updateTabBadges();
    }

    function clearQueue() {
      queue.forEach((it) => {
        if (it.url) URL.revokeObjectURL(it.url);
      });
      queue = [];
      $('btnCopyUploaded').classList.add('hidden');
      $('progressBlock').classList.add('hidden');
      $('uploadStats').classList.add('hidden');
      renderQueue();
      updateOverallProgress();
      updateTabBadges();
    }

    $('btnClear').addEventListener('click', clearQueue);

    function createQueueItemElement(it) {
      const el = document.createElement('div');
      el.className = 'm-queue-item';
      el.dataset.id = String(it.id);
      updateQueueItemElement(el, it, true);
      return el;
    }

    function updateQueueItemElement(el, it, initial = false) {
      const mime = inferMime(it.file);
      const isImg = mime.startsWith('image/');
      const ext = extractExt(it.file.name).toUpperCase() || 'FILE';
      const displayName = it.relativePath || it.file.name;
      const safeName = escapeHtml(displayName);
      const sizeStr = fmtBytes(it.totalBytes);
      const savedNote = it.savedBytes > 0 ? ` (-${fmtBytes(it.savedBytes)})` : '';

      let badgeHtml = '<span class="m-badge">等待</span>';
      if (it.status === 'uploading') badgeHtml = `<span class="m-badge uploading">上传中 ${it.progress}%</span>`;
      else if (it.status === 'done') badgeHtml = '<span class="m-badge ok">已完成</span>';
      else if (it.status === 'error') badgeHtml = '<span class="m-badge err">失败</span>';
      else if (it.status === 'cancelled') badgeHtml = '<span class="m-badge">已取消</span>';

      const safePub = safeHttpUrl(it.publicUrl);
      const extraHtml = it.status === 'done' && safePub
        ? `<div class="m-queue-links">
             <button type="button" class="m-btn-xs m-btn-xs-accent" data-q-copy="${it.id}">复制链接</button>
             <button type="button" class="m-btn-xs" data-q-open="${it.id}">打开</button>
           </div>`
        : it.status === 'error'
          ? `<div class="m-queue-error">${escapeHtml(it.error || '上传失败')}</div>`
          : '';

      if (initial || !el.querySelector('.m-queue-thumb')) {
        el.innerHTML = `
          <div class="m-queue-thumb">
            ${isImg && it.url ? `<img src="${escapeHtml(it.url)}" alt="${safeName}" />` : escapeHtml(ext.slice(0, 5))}
          </div>
          <div class="m-queue-body">
            <div class="m-queue-name">${safeName}</div>
            <div class="m-queue-meta">
              <span class="q-size">${sizeStr}${savedNote}</span>
              <span class="q-badge">${badgeHtml}</span>
            </div>
            <div class="m-queue-bar"><div class="m-queue-bar-fill" style="width:${it.progress}%;"></div></div>
            <div class="q-extra">${extraHtml}</div>
          </div>
          <div class="m-queue-side-btns">
            <button type="button" class="m-queue-icon-btn retry hidden" data-q-retry="${it.id}" aria-label="重试">↻</button>
            <button type="button" class="m-queue-icon-btn danger" data-q-remove="${it.id}" aria-label="移除">×</button>
          </div>
        `;
        el.querySelector('[data-q-remove]').addEventListener('click', () => removeFromQueue(it.id));
        el.querySelector('[data-q-retry]').addEventListener('click', () => retrySingleItem(it.id));
      } else {
        el.querySelector('.q-size').textContent = `${sizeStr}${savedNote}`;
        el.querySelector('.q-badge').innerHTML = badgeHtml;
        el.querySelector('.q-extra').innerHTML = extraHtml;
        const fill = el.querySelector('.m-queue-bar-fill');
        if (fill) fill.style.width = `${it.progress}%`;
      }

      const retryBtn = el.querySelector('[data-q-retry]');
      if (retryBtn) retryBtn.classList.toggle('hidden', it.status !== 'error' && it.status !== 'cancelled');

      const copyBtn = el.querySelector('[data-q-copy]');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          const ok = await copyText(formatCopyLink(safePub, it.key, $('copyFormatSelect').value));
          toast(ok ? '已复制链接' : '复制失败', ok ? 'success' : 'error');
        };
      }
      const openBtn = el.querySelector('[data-q-open]');
      if (openBtn) {
        openBtn.onclick = () => openExternalUrl(safePub);
      }
    }

    function renderQueue() {
      const grid = $('previewGrid');
      if (!queue.length) {
        grid.innerHTML = '';
        return;
      }
      const existingMap = new Map();
      grid.querySelectorAll('.m-queue-item[data-id]').forEach((node) => {
        existingMap.set(Number(node.dataset.id), node);
      });

      const frag = document.createDocumentFragment();
      queue.forEach((it) => {
        const existing = existingMap.get(it.id);
        if (existing) {
          updateQueueItemElement(existing, it, false);
          frag.appendChild(existing);
        } else {
          frag.appendChild(createQueueItemElement(it));
        }
      });
      grid.innerHTML = '';
      grid.appendChild(frag);
    }

    function patchQueueItemUI(it) {
      const el = document.querySelector(`.m-queue-item[data-id="${it.id}"]`);
      if (el) updateQueueItemElement(el, it, false);
    }

    function removeFromQueue(id) {
      const idx = queue.findIndex((x) => x.id === id);
      if (idx < 0) return;
      const it = queue[idx];
      if (it.status === 'uploading') {
        if (it.xhr) it.xhr.abort();
        toast('已取消该文件上传', 'info');
      }
      if (it.url) URL.revokeObjectURL(it.url);
      queue.splice(idx, 1);
      renderQueue();
      updateOverallProgress();
      updateTabBadges();
    }

    function updateOverallProgress() {
      const block = $('progressBlock');
      const bar = $('overallProgressBar');
      const textEl = $('overallProgressText');
      if (!queue.length) {
        block.classList.add('hidden');
        bar.style.width = '0%';
        textEl.textContent = '0%';
        $('uploadStats').classList.add('hidden');
        return;
      }

      const hasStarted = isUploading || queue.some((it) => it.status !== 'queued');
      block.classList.toggle('hidden', !hasStarted);

      const totalBytes = queue.reduce((acc, it) => acc + Math.max(1, it.totalBytes || 0), 0);
      const loadedBytes = queue.reduce((acc, it) => {
        if (it.status === 'done') return acc + Math.max(1, it.totalBytes || 0);
        return acc + Math.min(it.totalBytes || 0, it.loadedBytes || 0);
      }, 0);

      const percent = Math.min(100, Math.floor((loadedBytes / totalBytes) * 100));
      bar.style.width = `${percent}%`;
      textEl.textContent = `${percent}%`;

      if (isUploading && uploadStartTime > 0) {
        const elapsed = (Date.now() - uploadStartTime) / 1000;
        if (elapsed > 0.3 && loadedBytes > 0) {
          const speed = loadedBytes / elapsed;
          const remaining = Math.max(0, totalBytes - loadedBytes) / Math.max(1, speed);
          $('uploadStats').classList.remove('hidden');
          $('uploadSpeedText').textContent = `速度：${fmtBytes(speed)}/s`;
          $('uploadEtaText').textContent = remaining > 0.5 ? `剩余约 ${fmtDuration(remaining)}` : '即将完成...';
        }
      }
    }

    function setUploadBusy(busy) {
      isUploading = busy;
      $('btnUploadAll').disabled = busy;
      $('btnChoose').disabled = busy;
      $('btnChooseMedia').disabled = busy;
      $('btnClear').disabled = busy;
      $('btnCancelUpload').classList.toggle('hidden', !busy);
    }

    function uploadWithProgress(url, file, contentType, item, onProgress) {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        item.xhr = xhr;
        xhr.open('PUT', url, true);
        xhr.setRequestHeader('Content-Type', contentType);
        xhr.upload.addEventListener('progress', (e) => {
          if (e.lengthComputable) onProgress(e.loaded, e.total);
        });
        xhr.onreadystatechange = () => {
          if (xhr.readyState === 4) {
            item.xhr = null;
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else if (xhr.status === 0 && uploadCancelled) reject(new Error('CANCELLED'));
            else reject(new Error(`HTTP ${xhr.status || '网络/CORS 错误'}`));
          }
        };
        xhr.onerror = () => {
          item.xhr = null;
          reject(new Error('网络错误或 R2 CORS 未放行'));
        };
        xhr.onabort = () => {
          item.xhr = null;
          reject(new Error('CANCELLED'));
        };
        xhr.send(file);
      });
    }

    async function processUploadItems(items) {
      if (!adapter.isConfigured(CFG)) {
        toast('请先配置 R2 凭证', 'warning');
        navigateTab('settings');
        return;
      }

      const isTempUpload = Boolean(CFG.tempMode);
      const tempTtl = TEMP_TTL_DAYS[CFG.tempTtl] ? CFG.tempTtl : '1d';
      const tempRoot = getActiveTempRoot();
      const tempLinkMode = CFG.tempLinkMode || 'public';
      const prefix = normalizePrefix($('prefix').value || CFG.defaultPrefix);
      const strategy = $('strategy').value || CFG.defaultStrategy;
      const cacheControl = isTempUpload ? 'no-store' : ($('cacheControl').value || 'public, max-age=31536000, immutable');
      const concurrency = Math.max(1, Math.min(5, Number($('concurrency').value) || 3));
      const compressOpts = {
        enabled: $('compressImages').checked,
        format: $('compressFormat').value,
        maxWidth: Number($('compressMaxWidth').value) || 0,
      };

      uploadCancelled = false;
      uploadStartTime = Date.now();
      setUploadBusy(true);

      let succeeded = 0;
      let failed = 0;
      let cursor = 0;
      const batchUploadedItems = [];

      async function worker() {
        while (!uploadCancelled) {
          const idx = cursor++;
          if (idx >= items.length) break;
          const it = items[idx];
          if (it.status === 'done') continue;

          it.status = 'uploading';
          it.progress = 0;
          it.loadedBytes = 0;
          it.error = '';
          patchQueueItemUI(it);
          updateOverallProgress();

          try {
            const { file: uploadFile, savedBytes } = await maybeCompressImage(it.file, compressOpts);
            if (savedBytes > 0 || uploadFile !== it.file) {
              it.file = uploadFile;
              it.totalBytes = uploadFile.size;
              it.savedBytes = savedBytes;
            }
            const contentType = inferMime(uploadFile);

            const signRes = await adapter.signUpload({
              filename: uploadFile.name,
              contentType,
              prefix,
              relativePath: it.relativePath,
              strategy,
              cacheControl,
              size: uploadFile.size,
              temporary: isTempUpload,
              tempTtl: isTempUpload ? tempTtl : undefined,
              tempPrefix: isTempUpload ? tempRoot : undefined,
            });
            if (!signRes?.url) throw new Error(signRes?.error || '未能获取预签名上传链接');

            await uploadWithProgress(signRes.url, uploadFile, signRes.contentType || contentType, it, (loaded, total) => {
              it.loadedBytes = loaded;
              it.totalBytes = total || uploadFile.size;
              it.progress = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 50;
              const node = document.querySelector(`.m-queue-item[data-id="${it.id}"]`);
              if (node) {
                const fill = node.querySelector('.m-queue-bar-fill');
                if (fill) fill.style.width = `${it.progress}%`;
                const badge = node.querySelector('.q-badge .m-badge');
                if (badge) badge.textContent = `上传中 ${it.progress}%`;
              }
              updateOverallProgress();
            });

            it.key = signRes.key;
            let resolvedUrl = safeHttpUrl(signRes.publicUrl) || buildPublicUrl(CFG.publicBaseOverride, signRes.key);

            if (isTempUpload) {
              const wantsPresign = tempLinkMode.startsWith('presign:');
              if (wantsPresign || !resolvedUrl) {
                const sec = wantsPresign ? (Number(tempLinkMode.split(':')[1]) || 3600) : 3600;
                try {
                  const dl = await adapter.presignGet(signRes.key, {
                    expiresIn: sec,
                    download: true,
                    filename: uploadFile.name,
                  });
                  if (dl?.url) resolvedUrl = dl.url;
                } catch {
                  // fallback
                }
              }
            }

            it.publicUrl = resolvedUrl;
            it.status = 'done';
            it.progress = 100;
            it.loadedBytes = it.totalBytes;
            succeeded++;
            batchUploadedItems.push(it);

            uploadHistory.unshift({
              key: it.key,
              size: it.totalBytes,
              publicUrl: it.publicUrl,
              temporary: isTempUpload,
              tempTtl: isTempUpload ? tempTtl : null,
              uploadedAt: new Date().toISOString(),
            });
            saveHistory(uploadHistory);
            updateTabBadges();
            patchQueueItemUI(it);
            updateOverallProgress();
          } catch (err) {
            if (err?.message === 'CANCELLED') {
              it.status = 'cancelled';
              it.error = '';
            } else {
              it.status = 'error';
              it.error = err?.message || String(err);
              failed++;
            }
            patchQueueItemUI(it);
            updateOverallProgress();
          }
        }
      }

      try {
        const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
        await Promise.all(runners);
      } finally {
        setUploadBusy(false);
        $('uploadStats').classList.add('hidden');
        updateTabBadges();
      }

      const doneWithUrls = queue.filter((it) => it.status === 'done' && safeHttpUrl(it.publicUrl));
      $('btnCopyUploaded').classList.toggle('hidden', doneWithUrls.length === 0);

      let autoCopied = false;
      if (isTempUpload && CFG.tempAutoCopy !== false && batchUploadedItems.length > 0 && !uploadCancelled) {
        const fmt = tempLinkMode.startsWith('presign:') ? 'url' : $('copyFormatSelect').value;
        const links = batchUploadedItems
          .filter((it) => safeHttpUrl(it.publicUrl))
          .map((it) => formatCopyLink(it.publicUrl, it.key, fmt));
        if (links.length) autoCopied = await copyText(links.join('\n'));
      }

      if (uploadCancelled) {
        toast(`上传已取消（已完成 ${succeeded} 个）`, 'warning');
      } else if (failed === 0 && succeeded > 0) {
        if (isTempUpload && autoCopied) {
          toast(`临时文件已上传并自动复制链接（${TEMP_TTL_LABELS[tempTtl]}后到期）`, 'success', 3200);
        } else if (isTempUpload) {
          toast(`临时文件上传完成（${succeeded} 个，${TEMP_TTL_LABELS[tempTtl]}后到期）`, 'success', 3000);
        } else {
          toast(`全部 ${succeeded} 个文件上传完成`, 'success');
        }
      } else if (succeeded > 0 && failed > 0) {
        toast(`上传结束：${succeeded} 成功，${failed} 失败`, 'warning', 3400);
      } else if (failed > 0) {
        toast(`${failed} 个文件上传失败，请查看队列中的失败原因`, 'error', 3400);
      }

      if (succeeded > 0) {
        refreshList(false);
        if (isTempUpload) refreshTempSummary();
      }
    }

    $('btnUploadAll').addEventListener('click', () => {
      const pending = queue.filter((it) => it.status === 'queued' || it.status === 'error' || it.status === 'cancelled');
      if (!pending.length) {
        toast('请先选择要上传的文件', 'info');
        return;
      }
      processUploadItems(pending);
    });

    $('btnCancelUpload').addEventListener('click', () => {
      uploadCancelled = true;
      queue.forEach((it) => {
        if (it.xhr) it.xhr.abort();
      });
    });

    function retrySingleItem(id) {
      if (isUploading) return;
      const it = queue.find((x) => x.id === id);
      if (it) processUploadItems([it]);
    }

    $('btnCopyUploaded').addEventListener('click', async () => {
      const fmt = $('copyFormatSelect').value;
      const links = queue
        .filter((it) => it.status === 'done' && safeHttpUrl(it.publicUrl))
        .map((it) => formatCopyLink(it.publicUrl, it.key, fmt));
      if (!links.length) return;
      const ok = await copyText(links.join('\n'));
      toast(ok ? `已复制 ${links.length} 条链接` : '复制失败', ok ? 'success' : 'error');
    });

    // ---------- Object Explorer ----------

    function composePublicUrl(obj) {
      if (CFG.publicBaseOverride) return buildPublicUrl(CFG.publicBaseOverride, obj.key);
      if (obj.publicUrl) return safeHttpUrl(obj.publicUrl);
      return '';
    }

    function updateExplorerModeUI() {
      const mode = CFG.browseMode || 'folder';
      const isFolder = mode === 'folder';
      const isFlat = mode === 'flat';
      const isTemp = mode === 'temp';

      $('btnModeFolder').classList.toggle('active', isFolder);
      $('btnModeFlat').classList.toggle('active', isFlat);
      $('btnModeTemp').classList.toggle('active', isTemp);
      $('tempBanner').classList.toggle('hidden', !isTemp);

      const isTable = CFG.viewMode !== 'gallery';
      $('btnViewTable').classList.toggle('active', isTable);
      $('btnViewGallery').classList.toggle('active', !isTable);

      $('pageSizeSelect').value = String(CFG.pageSize || 100);
    }

    function switchBrowseMode(nextMode) {
      const prevMode = CFG.browseMode || 'folder';
      if (prevMode === nextMode) return;
      if (prevMode !== 'temp' && nextMode === 'temp') {
        savedNormalPrefix = $('listPrefix').value.trim();
        $('listPrefix').value = '';
        $('btnClearPrefix').classList.add('hidden');
      } else if (prevMode === 'temp' && nextMode !== 'temp') {
        $('listPrefix').value = savedNormalPrefix || '';
        $('btnClearPrefix').classList.toggle('hidden', !savedNormalPrefix);
      }

      CFG.browseMode = nextMode;
      saveCfg(CFG);
      updateExplorerModeUI();
      refreshList(true);
      if (nextMode === 'temp') {
        refreshTempSummary();
        refreshLifecycleStatus();
      }
    }

    $('btnModeFolder').addEventListener('click', () => switchBrowseMode('folder'));
    $('btnModeFlat').addEventListener('click', () => switchBrowseMode('flat'));
    $('btnModeTemp').addEventListener('click', () => switchBrowseMode('temp'));

    $('btnViewTable').addEventListener('click', () => {
      CFG.viewMode = 'table';
      saveCfg(CFG);
      updateExplorerModeUI();
      renderObjectsView();
    });

    $('btnViewGallery').addEventListener('click', () => {
      CFG.viewMode = 'gallery';
      saveCfg(CFG);
      updateExplorerModeUI();
      renderObjectsView();
    });

    $('pageSizeSelect').addEventListener('change', (e) => {
      CFG.pageSize = Number(e.target.value) || 100;
      saveCfg(CFG);
      refreshList(true);
    });

    $('copyFormatSelect').addEventListener('change', (e) => {
      CFG.defaultCopyFormat = e.target.value;
      saveCfg(CFG);
    });

    $('listPrefix').addEventListener('input', () => {
      $('btnClearPrefix').classList.toggle('hidden', !$('listPrefix').value.trim());
    });

    $('listPrefix').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('listPrefix').blur();
        refreshList(true);
      }
    });

    $('btnClearPrefix').addEventListener('click', () => {
      $('listPrefix').value = '';
      $('btnClearPrefix').classList.add('hidden');
      refreshList(true);
    });

    $('quickFilter').addEventListener('input', (e) => {
      quickFilterText = e.target.value.trim().toLowerCase();
      applyFilterAndSort();
      renderObjectsView();
    });

    $('typeFilterChips').querySelectorAll('[data-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        typeFilter = chip.getAttribute('data-filter') || 'all';
        $('typeFilterChips').querySelectorAll('.m-chip').forEach((c) => c.classList.toggle('active', c === chip));
        applyFilterAndSort();
        renderObjectsView();
      });
    });

    $('sortSelect').addEventListener('change', (e) => {
      sortBy = e.target.value;
      applyFilterAndSort();
      renderObjectsView();
    });

    $('btnList').addEventListener('click', () => {
      refreshList(true);
      refreshTempSummary();
    });

    $('btnNext').addEventListener('click', () => {
      if (nextToken) {
        tokenStack.push(nextToken);
        page++;
        refreshList(false);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    $('btnPrev').addEventListener('click', () => {
      if (tokenStack.length > 1) {
        tokenStack.pop();
        page = Math.max(1, page - 1);
        refreshList(false);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    $('btnUseAsUploadPrefix').addEventListener('click', () => {
      const clean = normalizePrefix(currentPrefix);
      $('prefix').value = clean;
      toast(clean ? `上传前缀已设为：${clean}` : '上传前缀已设为根目录', 'info', 1800);
    });

    function navigateToPrefix(pfx) {
      $('listPrefix').value = pfx;
      $('btnClearPrefix').classList.toggle('hidden', !pfx);
      refreshList(true);
    }

    function renderBreadcrumbs() {
      const bar = $('breadcrumbsBar');
      const list = $('breadcrumbsList');
      if (CFG.browseMode === 'temp' || (CFG.browseMode !== 'folder' && !currentPrefix)) {
        bar.classList.add('hidden');
        return;
      }
      bar.classList.remove('hidden');

      const hasLeadingSlash = currentPrefix.startsWith('/');
      const segments = currentPrefix.split('/').filter(Boolean);
      const parts = [`<button type="button" class="m-crumb-btn ${segments.length === 0 ? 'current' : ''}" data-crumb="">根目录</button>`];

      let acc = hasLeadingSlash ? '/' : '';
      segments.forEach((seg, idx) => {
        acc += seg + '/';
        const isLast = idx === segments.length - 1;
        parts.push('<span class="m-crumb-sep">/</span>');
        parts.push(`<button type="button" class="m-crumb-btn ${isLast ? 'current' : ''}" data-crumb="${escapeHtml(acc)}">${escapeHtml(seg)}</button>`);
      });

      list.innerHTML = parts.join('');
      list.querySelectorAll('[data-crumb]').forEach((btn) => {
        btn.addEventListener('click', () => navigateToPrefix(btn.getAttribute('data-crumb') || ''));
      });
      list.scrollLeft = list.scrollWidth;
    }

    // ---------- Temp Zone & Lifecycle ----------

    function updateTempBannerUI() {
      const pill = $('tempBadgePill');
      const navFilesBadge = $('navFilesBadge');
      if (!tempSummary || !tempSummary.totalCount) {
        pill.classList.add('hidden');
        pill.classList.remove('warn');
        navFilesBadge.classList.add('hidden');
      } else {
        pill.textContent = String(tempSummary.totalCount);
        pill.classList.remove('hidden');
        pill.classList.toggle('warn', tempSummary.expiredCount > 0);
        if (tempSummary.expiredCount > 0) {
          navFilesBadge.textContent = String(tempSummary.expiredCount > 99 ? '99+' : tempSummary.expiredCount);
          navFilesBadge.classList.remove('hidden');
        } else {
          navFilesBadge.classList.add('hidden');
        }
      }

      if (!tempSummary) {
        $('tempSummaryText').textContent = '临时区加载中...';
        $('tempExpiredPill').classList.add('hidden');
        $('btnCleanExpired').disabled = true;
        $('btnCleanAllTemp').disabled = true;
        return;
      }

      const truncNote = tempSummary.truncated ? '+' : '';
      $('tempSummaryText').textContent = `临时区 (${tempSummary.tempPrefix})：共 ${tempSummary.totalCount}${truncNote} 个 · ${fmtBytes(tempSummary.totalSize)}`;

      const expPill = $('tempExpiredPill');
      if (tempSummary.expiredCount > 0) {
        expPill.textContent = `${tempSummary.expiredCount} 已到期 (${fmtBytes(tempSummary.expiredSize)})`;
        expPill.classList.remove('hidden');
      } else {
        expPill.classList.add('hidden');
      }

      $('btnCleanExpired').disabled = tempSummary.expiredCount === 0;
      $('btnCleanAllTemp').disabled = tempSummary.totalCount === 0;
    }

    async function refreshTempSummary() {
      if (!adapter.isConfigured(CFG)) return;
      try {
        tempSummary = await adapter.getTempSummary(getActiveTempRoot());
        updateTempBannerUI();
      } catch {
        // silent
      }
    }

    function updateLifecyclePillUI() {
      const btn = $('btnOpenLifecycle');
      const txt = $('lifecycleStatusText');
      btn.classList.remove('ok', 'warn');

      if (!tempLifecycleStatus) {
        txt.textContent = '云端自动清理：点击查看或配置';
        return;
      }
      if (tempLifecycleStatus.permissionDenied) {
        btn.classList.add('warn');
        txt.textContent = '云端自动清理：需手动配置';
      } else if (tempLifecycleStatus.configured) {
        btn.classList.add('ok');
        txt.textContent = '云端自动清理：已启用';
      } else {
        btn.classList.add('warn');
        txt.textContent = `云端自动清理：未完整配置 (${tempLifecycleStatus.activeTiers?.length || 0}/3)`;
      }
    }

    async function refreshLifecycleStatus() {
      if (!adapter.isConfigured(CFG)) return;
      try {
        tempLifecycleStatus = await adapter.getTempLifecycle(getActiveTempRoot());
        updateLifecyclePillUI();
      } catch {
        // silent
      }
    }

    function renderLifecycleSheetContent(status) {
      const root = getActiveTempRoot();
      const bucket = status?.bucket || CFG.r2Bucket || '<your-bucket>';
      const specs = status?.specs || [
        { id: 'r2upload-tmp-1d', tier: '1d', prefix: `${root}/1d/`, days: 1 },
        { id: 'r2upload-tmp-7d', tier: '7d', prefix: `${root}/7d/`, days: 7 },
        { id: 'r2upload-tmp-30d', tier: '30d', prefix: `${root}/30d/`, days: 30 },
      ];
      const activeSet = new Set(status?.activeTiers || []);

      $('lifecycleRulesList').innerHTML = specs.map((s) => {
        const active = activeSet.has(s.tier);
        const badge = status?.permissionDenied
          ? '<span class="m-badge">状态未知</span>'
          : active
            ? '<span class="m-badge ok">已启用</span>'
            : '<span class="m-badge err">未配置</span>';
        return `
          <div class="m-rule-card">
            <div class="m-rule-top">
              <span class="m-rule-prefix">${escapeHtml(s.prefix)}</span>
              ${badge}
            </div>
            <span class="m-hint">规则 ID：${escapeHtml(s.id)} · ${s.days} 天后云端自动删除</span>
          </div>
        `;
      }).join('');

      const cmds = specs
        .map((s) => `npx wrangler r2 bucket lifecycle add ${bucket} ${s.id} "${s.prefix}" --expire-days ${s.days}`)
        .join('\n');
      $('wranglerCmdPre').textContent = cmds;

      const guideBox = $('lifecycleManualGuide');
      const enableBtn = $('btnEnableLifecycle');
      if (status?.permissionDenied) {
        guideBox.classList.remove('hidden');
        $('lifecycleGuideTitle').textContent = '当前 Token 仅具对象权限（需手动配置）';
        $('lifecycleGuideDesc').textContent = '请在 Cloudflare Dashboard → R2 → 存储桶 → Settings → Object lifecycle rules 按上方前缀添加，或运行下方 Wrangler 命令：';
        enableBtn.disabled = false;
        enableBtn.textContent = '重试同步';
      } else {
        guideBox.classList.toggle('hidden', Boolean(status?.configured));
        $('lifecycleGuideTitle').textContent = '备用手动配置（Wrangler CLI）';
        $('lifecycleGuideDesc').textContent = '除了一键同步，也可在电脑运行以下命令：';
        enableBtn.disabled = false;
        enableBtn.textContent = status?.configured ? '重新同步规则' : '一键同步规则';
      }
    }

    $('btnOpenLifecycle').addEventListener('click', async () => {
      if (!adapter.isConfigured(CFG)) {
        toast('请先配置 R2 凭证', 'warning');
        return;
      }
      renderLifecycleSheetContent(tempLifecycleStatus);
      openSheet('lifecycleSheet');
      await refreshLifecycleStatus();
      renderLifecycleSheetContent(tempLifecycleStatus);
    });

    $('btnCopyWrangler').addEventListener('click', async () => {
      const ok = await copyText($('wranglerCmdPre').textContent || '');
      toast(ok ? '已复制 Wrangler 命令' : '复制失败', ok ? 'success' : 'error');
    });

    $('btnEnableLifecycle').addEventListener('click', async () => {
      const btn = $('btnEnableLifecycle');
      btn.disabled = true;
      btn.textContent = '同步中...';
      try {
        const res = await adapter.ensureTempLifecycle(getActiveTempRoot());
        tempLifecycleStatus = res;
        updateLifecyclePillUI();
        renderLifecycleSheetContent(res);
        if (res.ok) {
          toast('R2 云端自动清理规则已同步成功', 'success', 3000);
        } else if (res.permissionDenied) {
          toast('Token 缺少 Bucket 写权限，请使用手动指引配置', 'warning', 3600);
        } else {
          toast(res.error || '同步规则失败', 'error');
        }
      } catch (err) {
        toast('同步失败：' + (err?.message || err), 'error');
      } finally {
        btn.disabled = false;
      }
    });

    $('tempTierChips').querySelectorAll('[data-temp-tier]').forEach((chip) => {
      chip.addEventListener('click', () => {
        tempTierFilter = chip.getAttribute('data-temp-tier') || '';
        $('tempTierChips').querySelectorAll('.m-chip').forEach((c) => c.classList.toggle('active', c === chip));
        refreshList(true);
      });
    });

    async function runTempCleanup(mode) {
      const isAll = mode === 'all';
      const tierLabel = tempTierFilter ? `（${TEMP_TTL_LABELS[tempTierFilter]}档位）` : '';
      const estCount = isAll
        ? (tempTierFilter ? (tempSummary?.byTier?.[tempTierFilter]?.count ?? 0) : (tempSummary?.totalCount ?? 0))
        : (tempTierFilter ? (tempSummary?.byTier?.[tempTierFilter]?.expiredCount ?? 0) : (tempSummary?.expiredCount ?? 0));

      const confirmed = await confirmModal({
        title: isAll ? `清空临时区${tierLabel}` : `清理已到期文件${tierLabel}`,
        message: isAll
          ? `将永久删除 ${getActiveTempRoot()}/${tempTierFilter ? tempTierFilter + '/' : ''} 下的全部临时文件（约 ${estCount} 个），不会影响正式文件。`
          : `将永久删除已超过有效期的临时文件（约 ${estCount} 个），未到期的临时文件将保留。`,
        okText: isAll ? '确认清空' : '清理已到期',
        danger: isAll,
      });
      if (!confirmed) return;

      try {
        const res = await adapter.cleanupTemp({
          mode,
          tier: tempTierFilter || undefined,
          prefix: getActiveTempRoot(),
        });
        if (res.deletedCount === 0) {
          toast(isAll ? '临时区已经为空' : '当前没有已到期的临时文件', 'info');
        } else if (res.errors?.length) {
          toast(`已清理 ${res.deletedCount} 个（释放 ${fmtBytes(res.freedBytes)}），${res.errors.length} 个失败`, 'warning', 3600);
        } else {
          toast(`已清理 ${res.deletedCount} 个文件，释放 ${fmtBytes(res.freedBytes)}`, 'success', 3000);
        }
        selectedKeys.clear();
        await Promise.all([refreshTempSummary(), refreshList(true)]);
      } catch (err) {
        toast('清理失败：' + (err?.message || err), 'error');
      }
    }

    $('btnCleanExpired').addEventListener('click', () => runTempCleanup('expired'));
    $('btnCleanAllTemp').addEventListener('click', () => runTempCleanup('all'));

    // ---------- Filter, Sort & Render Objects ----------

    function applyFilterAndSort() {
      let arr = currentObjects.slice();
      const tempPrefixWithSlash = `${getActiveTempRoot()}/`;

      if (CFG.browseMode === 'folder') {
        arr = arr.filter((o) => !(o.key === currentPrefix && (o.size || 0) === 0));
      }

      if (CFG.browseMode !== 'temp' && CFG.hideTempInNormal !== false && !currentPrefix.replace(/^\/+/, '').startsWith(getActiveTempRoot())) {
        arr = arr.filter((o) => !o.key.replace(/^\/+/, '').startsWith(tempPrefixWithSlash));
      }

      if (typeFilter !== 'all') {
        arr = arr.filter((o) => getFileCategory(o.key) === typeFilter);
      }

      if (quickFilterText) {
        arr = arr.filter((o) => o.key.toLowerCase().includes(quickFilterText));
      }

      switch (sortBy) {
        case 'date-desc':
          arr.sort((a, b) => new Date(b.lastModified || 0) - new Date(a.lastModified || 0));
          break;
        case 'date-asc':
          arr.sort((a, b) => new Date(a.lastModified || 0) - new Date(b.lastModified || 0));
          break;
        case 'size-desc':
          arr.sort((a, b) => (b.size || 0) - (a.size || 0));
          break;
        case 'size-asc':
          arr.sort((a, b) => (a.size || 0) - (b.size || 0));
          break;
        case 'name-asc':
          arr.sort((a, b) => a.key.localeCompare(b.key));
          break;
        default:
          break;
      }

      filteredObjects = arr;
    }

    function fileIconSvg(category) {
      if (category === 'image') {
        return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>';
      }
      if (category === 'video') {
        return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2"></rect></svg>';
      }
      return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>';
    }

    const FOLDER_SVG = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';
    const COPY_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
    const MORE_SVG = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="5" r="1.3" fill="currentColor"></circle><circle cx="12" cy="12" r="1.3" fill="currentColor"></circle><circle cx="12" cy="19" r="1.3" fill="currentColor"></circle></svg>';
    const CHEVRON_RIGHT_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"></polyline></svg>';

    function renderLoadingSkeleton() {
      $('listResult').innerHTML = `
        <div class="m-skeleton-list">
          <div class="m-skeleton-card"></div>
          <div class="m-skeleton-card"></div>
          <div class="m-skeleton-card"></div>
          <div class="m-skeleton-card"></div>
        </div>
      `;
    }

    function updateBatchBar() {
      const count = selectedKeys.size;
      const show = activeNav === 'files' && count > 0;
      $('batchBar').classList.toggle('hidden', !show);
      document.body.classList.toggle('has-batch-bar', show);
      $('batchSummary').textContent = `已选择 ${count} 个对象`;
      const allSelected = filteredObjects.length > 0 && count === filteredObjects.length;
      $('btnBatchSelectAll').textContent = allSelected ? '取消全选' : '全选本页';
    }

    function renderObjectsView() {
      const container = $('listResult');
      const tempPrefixWithSlash = `${getActiveTempRoot()}/`;
      const hideTemp = CFG.browseMode !== 'temp' && CFG.hideTempInNormal !== false && !currentPrefix.replace(/^\/+/, '').startsWith(getActiveTempRoot());
      const folders = CFG.browseMode === 'folder'
        ? currentCommonPrefixes
          .filter((p) => !hideTemp || !p.replace(/^\/+/, '').startsWith(tempPrefixWithSlash))
          .filter((p) => !quickFilterText || p.toLowerCase().includes(quickFilterText))
        : [];

      const visibleSet = new Set(filteredObjects.map((o) => o.key));
      for (const k of Array.from(selectedKeys)) {
        if (!visibleSet.has(k)) selectedKeys.delete(k);
      }

      if (!folders.length && !filteredObjects.length) {
        container.innerHTML = `
          <div class="m-empty">
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
            </svg>
            <div class="m-empty-title">没有匹配的文件</div>
            <div class="m-empty-desc">${currentPrefix || quickFilterText || typeFilter !== 'all' ? '可尝试切换筛选条件或清空搜索前缀' : '当前目录为空，切换到底部「上传」即可上传文件'}</div>
          </div>
        `;
        updateBatchBar();
        return;
      }

      if (CFG.viewMode === 'gallery') {
        renderMobileGalleryView(container, folders, filteredObjects);
      } else {
        renderMobileListView(container, folders, filteredObjects);
      }

      bindObjectInteractions(container);
      updateBatchBar();
    }

    function renderMobileListView(container, folders, objects) {
      const folderCards = folders.map((prefix) => {
        const display = (prefix.slice(currentPrefix.length) || prefix).replace(/\/$/, '');
        return `
          <div class="m-obj-card is-folder" data-folder-prefix="${escapeHtml(prefix)}">
            <div class="m-obj-thumb folder">${FOLDER_SVG}</div>
            <div class="m-obj-info">
              <div class="m-obj-name">${escapeHtml(display)}/</div>
              <div class="m-obj-meta"><span>目录 · 点击进入</span></div>
            </div>
            <span class="m-folder-chevron">${CHEVRON_RIGHT_SVG}</span>
          </div>
        `;
      }).join('');

      const objectCards = objects.map((o, idx) => {
        const pub = composePublicUrl(o);
        const cat = getFileCategory(o.key);
        const parts = o.key.split('/');
        const filename = parts.pop() || o.key;
        const dirPath = parts.join('/');
        const isSelected = selectedKeys.has(o.key);
        const tempInfo = parseTempMeta(o.key, o.lastModified);
        const thumbHtml = cat === 'image' && pub
          ? `<img src="${escapeHtml(pub)}" alt="" loading="lazy" />`
          : fileIconSvg(cat);

        return `
          <div class="m-obj-card ${isSelected ? 'selected' : ''}" data-card-key="${escapeHtml(o.key)}">
            <label class="m-check-hit" aria-label="选择 ${escapeHtml(filename)}">
              <input type="checkbox" data-select-key="${escapeHtml(o.key)}" ${isSelected ? 'checked' : ''} />
            </label>
            <div class="m-obj-thumb" data-preview-idx="${idx}">${thumbHtml}</div>
            <div class="m-obj-info" data-preview-idx="${idx}">
              <div class="m-obj-name">${escapeHtml(filename)}</div>
              ${dirPath && CFG.browseMode !== 'folder' ? `<div class="m-obj-subpath">${escapeHtml(dirPath)}</div>` : ''}
              <div class="m-obj-meta">
                <span>${fmtBytes(o.size)}</span>
                <span>·</span>
                <span>${fmtShortDate(o.lastModified)}</span>
                ${tempInfo.isTemp ? `<span class="m-exp-badge ${tempInfo.badgeClass}">${escapeHtml(tempInfo.label)}</span>` : ''}
              </div>
            </div>
            <div class="m-obj-actions">
              <button type="button" class="m-row-btn" data-copy-idx="${idx}" aria-label="复制链接">${COPY_SVG}</button>
              <button type="button" class="m-row-btn" data-more-idx="${idx}" aria-label="更多操作">${MORE_SVG}</button>
            </div>
          </div>
        `;
      }).join('');

      container.innerHTML = `<div class="m-obj-list">${folderCards}${objectCards}</div>`;
    }

    function renderMobileGalleryView(container, folders, objects) {
      const folderCards = folders.map((prefix) => {
        const display = (prefix.slice(currentPrefix.length) || prefix).replace(/\/$/, '');
        return `
          <div class="m-gal-card" data-folder-prefix="${escapeHtml(prefix)}">
            <div class="m-gal-media folder">
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
            </div>
            <div class="m-gal-body">
              <div class="m-gal-title">${escapeHtml(display)}/</div>
              <div class="m-gal-meta"><span>目录</span><span>进入 ›</span></div>
            </div>
          </div>
        `;
      }).join('');

      const objCards = objects.map((o, idx) => {
        const pub = composePublicUrl(o);
        const cat = getFileCategory(o.key);
        const filename = o.key.split('/').pop() || o.key;
        const isSelected = selectedKeys.has(o.key);
        const tempInfo = parseTempMeta(o.key, o.lastModified);
        const mediaHtml = cat === 'image' && pub
          ? `<img src="${escapeHtml(pub)}" alt="${escapeHtml(filename)}" loading="lazy" />`
          : `${fileIconSvg(cat)}<span class="m-gal-ext">${escapeHtml(extractExt(filename).toUpperCase() || 'FILE')}</span>`;

        return `
          <div class="m-gal-card ${isSelected ? 'selected' : ''}" data-card-key="${escapeHtml(o.key)}">
            <label class="m-gal-check" aria-label="选择 ${escapeHtml(filename)}">
              <input type="checkbox" data-select-key="${escapeHtml(o.key)}" ${isSelected ? 'checked' : ''} />
            </label>
            <div class="m-gal-media" data-preview-idx="${idx}">${mediaHtml}</div>
            <div class="m-gal-body">
              <div class="m-gal-title" data-preview-idx="${idx}">${escapeHtml(filename)}</div>
              <div class="m-gal-meta">
                <span>${fmtBytes(o.size)}</span>
                ${tempInfo.isTemp ? `<span class="m-exp-badge ${tempInfo.badgeClass}">${escapeHtml(tempInfo.label)}</span>` : `<span>${fmtShortDate(o.lastModified).slice(0, 5)}</span>`}
              </div>
              <div class="m-gal-actions">
                <button type="button" class="m-btn-xs m-btn-xs-accent" data-copy-idx="${idx}">复制</button>
                <button type="button" class="m-gal-more" data-more-idx="${idx}" aria-label="更多操作">${MORE_SVG}</button>
              </div>
            </div>
          </div>
        `;
      }).join('');

      container.innerHTML = `<div class="m-gallery-grid">${folderCards}${objCards}</div>`;
    }

    function bindObjectInteractions(scope) {
      scope.querySelectorAll('[data-folder-prefix]').forEach((el) => {
        el.addEventListener('click', () => navigateToPrefix(el.getAttribute('data-folder-prefix') || ''));
      });

      scope.querySelectorAll('input[data-select-key]').forEach((box) => {
        box.addEventListener('change', () => {
          const k = box.getAttribute('data-select-key');
          if (!k) return;
          if (box.checked) selectedKeys.add(k);
          else selectedKeys.delete(k);
          const card = box.closest('[data-card-key]');
          if (card) card.classList.toggle('selected', box.checked);
          updateBatchBar();
        });
      });

      scope.querySelectorAll('[data-preview-idx]').forEach((el) => {
        el.addEventListener('click', () => {
          openPreviewSheet(Number(el.getAttribute('data-preview-idx')));
        });
      });

      scope.querySelectorAll('[data-copy-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const obj = filteredObjects[Number(btn.getAttribute('data-copy-idx'))];
          if (obj) await copyObjectLink(obj);
        });
      });

      scope.querySelectorAll('[data-more-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-more-idx'));
          openObjectActionSheet(idx);
        });
      });
    }

    // ---------- Object Action Sheet ----------

    function openObjectActionSheet(idx) {
      const obj = filteredObjects[idx];
      if (!obj) return;
      const filename = obj.key.split('/').pop() || obj.key;
      const tempInfo = parseTempMeta(obj.key, obj.lastModified);

      $('actionSheetTitle').textContent = filename;
      $('actionSheetSub').textContent = `${fmtBytes(obj.size)} · ${fmtDate(obj.lastModified)}`;

      const actions = [
        { id: 'preview', label: '预览与元数据详情', cls: '' },
        { id: 'copy', label: '复制链接（按当前格式）', cls: '' },
        { id: 'presign', label: '生成 1 小时临时签名链', cls: '' },
        { id: 'download', label: '下载文件', cls: '' },
        ...(tempInfo.isTemp ? [{ id: 'promote', label: '转为永久文件', cls: 'warn' }] : []),
        { id: 'rename', label: '重命名 / 移动路径', cls: '' },
        { id: 'delete', label: '永久删除文件', cls: 'danger' },
      ];

      const list = $('actionSheetList');
      list.innerHTML = actions.map((a) => `
        <button type="button" class="m-action-row ${a.cls}" data-obj-action="${a.id}">${escapeHtml(a.label)}</button>
      `).join('');

      list.querySelectorAll('[data-obj-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const act = btn.getAttribute('data-obj-action');
          closeSheet('actionSheet');
          if (act === 'preview') openPreviewSheet(idx);
          else if (act === 'copy') await copyObjectLink(obj);
          else if (act === 'presign') {
            try {
              const res = await adapter.presignGet(obj.key, { expiresIn: 3600 });
              const ok = await copyText(res.url);
              toast(ok ? '已复制 1 小时有效临时签名链' : '复制失败', ok ? 'success' : 'error');
            } catch (err) {
              toast('生成临时链失败：' + (err?.message || err), 'error');
            }
          }
          else if (act === 'download') await downloadObject(obj);
          else if (act === 'promote') await promoteTempObjectFlow(obj);
          else if (act === 'rename') await renameObjectFlow(obj);
          else if (act === 'delete') await deleteSingleObjectFlow(obj);
        });
      });

      openSheet('actionSheet');
    }

    // ---------- Object Operations ----------

    async function copyObjectLink(obj, overrideFormat) {
      const fmt = overrideFormat || $('copyFormatSelect').value;
      let url = composePublicUrl(obj);
      let isTemporary = false;
      if (!url) {
        try {
          const res = await adapter.presignGet(obj.key, { expiresIn: 3600 });
          url = res.url;
          isTemporary = true;
        } catch (err) {
          toast('生成临时链接失败：' + (err?.message || err), 'error');
          return;
        }
      }
      const ok = await copyText(formatCopyLink(url, obj.key, fmt));
      toast(
        ok ? (isTemporary ? '已复制 1 小时有效临时链接' : '已复制到剪贴板') : '复制失败',
        ok ? 'success' : 'error'
      );
    }

    async function downloadObject(obj) {
      try {
        const res = await adapter.presignGet(obj.key, {
          expiresIn: 600,
          download: true,
          filename: obj.key.split('/').pop() || 'file',
        });
        openExternalUrl(res.url);
        toast('已调起下载', 'info', 1800);
      } catch (err) {
        toast('获取下载链接失败：' + (err?.message || err), 'error');
      }
    }

    async function promoteTempObjectFlow(obj) {
      const filename = obj.key.split('/').pop() || 'file';
      const suggestedPrefix = normalizePrefix(CFG.defaultPrefix);
      const suggested = suggestedPrefix ? `${suggestedPrefix}/${filename}` : filename;
      const newKey = await promptPathModal({
        title: '转为永久文件',
        label: '目标永久路径 (Key)',
        initialValue: suggested,
        hint: `将移出 ${getActiveTempRoot()}/ 目录，不再受临时过期规则影响`,
      });
      if (!newKey || newKey === obj.key) return;

      const root = getActiveTempRoot();
      if (newKey.replace(/^\/+/, '').startsWith(`${root}/`)) {
        toast(`目标路径不能仍在 ${root}/ 临时目录下`, 'warning');
        return;
      }

      try {
        await adapter.renameObject(obj.key, newKey);
        toast('已转为永久文件', 'success');
        closeSheet('previewSheet');
        refreshList(false);
        refreshTempSummary();
      } catch (err) {
        toast('转为永久失败：' + (err?.message || err), 'error');
      }
    }

    async function renameObjectFlow(obj) {
      const newKey = await promptPathModal({
        title: '重命名 / 移动对象',
        label: '新的完整对象路径 (Key)',
        initialValue: obj.key,
        hint: '修改目录前缀即可将文件移动到新路径',
      });
      if (!newKey || newKey === obj.key) return;

      try {
        await adapter.renameObject(obj.key, newKey);
        toast('对象已重命名', 'success');
        closeSheet('previewSheet');
        refreshList(false);
        refreshTempSummary();
      } catch (err) {
        toast('重命名失败：' + (err?.message || err), 'error');
      }
    }

    async function deleteSingleObjectFlow(obj) {
      const confirmed = await confirmModal({
        title: '确认删除对象',
        message: '删除后不可恢复，确定永久删除以下文件？',
        items: [obj.key],
        okText: '确认删除',
        danger: true,
      });
      if (!confirmed) return;

      try {
        await adapter.deleteObject(obj.key);
        selectedKeys.delete(obj.key);
        toast('已删除对象', 'success');
        closeSheet('previewSheet');
        refreshList(false);
        refreshTempSummary();
      } catch (err) {
        toast('删除失败：' + (err?.message || err), 'error');
      }
    }

    // ---------- Batch Actions ----------

    $('btnBatchSelectAll').addEventListener('click', () => {
      const allSelected = filteredObjects.length > 0 && selectedKeys.size === filteredObjects.length;
      if (allSelected) {
        selectedKeys.clear();
      } else {
        filteredObjects.forEach((o) => selectedKeys.add(o.key));
      }
      document.querySelectorAll('input[data-select-key]').forEach((b) => {
        const checked = selectedKeys.has(b.getAttribute('data-select-key'));
        b.checked = checked;
        b.closest('[data-card-key]')?.classList.toggle('selected', checked);
      });
      updateBatchBar();
    });

    $('btnClearSelection').addEventListener('click', () => {
      selectedKeys.clear();
      document.querySelectorAll('input[data-select-key]').forEach((b) => {
        b.checked = false;
        b.closest('[data-card-key]')?.classList.remove('selected');
      });
      updateBatchBar();
    });

    $('btnBatchCopy').addEventListener('click', async () => {
      const fmt = $('copyFormatSelect').value;
      const selected = filteredObjects.filter((o) => selectedKeys.has(o.key));
      const links = selected
        .map((o) => {
          const url = composePublicUrl(o);
          return url ? formatCopyLink(url, o.key, fmt) : '';
        })
        .filter(Boolean);
      if (!links.length) {
        toast('未配置公开访问域名，无法批量生成公开链接', 'warning');
        return;
      }
      const ok = await copyText(links.join('\n'));
      toast(ok ? `已复制 ${links.length} 条链接` : '复制失败', ok ? 'success' : 'error');
    });

    async function handleBatchTransfer(action) {
      const keys = Array.from(selectedKeys);
      if (!keys.length) return;
      const actionLabel = action === 'move' ? '移动' : '复制';
      const target = await promptPathModal({
        title: `批量${actionLabel} (${keys.length} 项)`,
        label: '目标目录前缀（留空表示根目录）',
        initialValue: normalizePrefix(currentPrefix),
        placeholder: '例如：archive/2026',
        hint: `所选文件将保留原文件名并${actionLabel}到该前缀下`,
        allowEmpty: true,
      });
      if (target === null) return;

      try {
        const res = await adapter.batchTransfer(action, keys, target);
        const doneCount = res.items?.length || 0;
        const skipCount = res.skipped?.length || 0;
        const errCount = res.errors?.length || 0;
        if (errCount > 0) {
          toast(`批量${actionLabel}完成：${doneCount} 成功，${skipCount} 跳过，${errCount} 失败`, 'warning', 3400);
        } else {
          toast(`已${actionLabel} ${doneCount} 个对象${skipCount ? `（跳过 ${skipCount} 个）` : ''}`, 'success');
        }
        selectedKeys.clear();
        refreshList(false);
        refreshTempSummary();
      } catch (err) {
        toast(`批量${actionLabel}失败：` + (err?.message || err), 'error');
      }
    }

    $('btnBatchMove').addEventListener('click', () => handleBatchTransfer('move'));
    $('btnBatchDuplicate').addEventListener('click', () => handleBatchTransfer('copy'));

    $('btnDeleteSelected').addEventListener('click', async () => {
      const keys = Array.from(selectedKeys);
      if (!keys.length) return;
      const confirmed = await confirmModal({
        title: `批量删除 (${keys.length} 个文件)`,
        message: '此操作不可撤销，将永久删除以下 R2 对象：',
        items: keys,
        okText: `删除 ${keys.length} 个`,
        danger: true,
      });
      if (!confirmed) return;

      try {
        const res = await adapter.deleteObjects(keys);
        const errCount = res.errors?.length || 0;
        if (errCount > 0) {
          toast(`已删除 ${res.count || 0} 个，${errCount} 个失败`, 'warning', 3400);
        } else {
          toast(`已删除 ${res.count || keys.length} 个文件`, 'success');
        }
        selectedKeys.clear();
        refreshList(false);
        refreshTempSummary();
      } catch (err) {
        toast('批量删除失败：' + (err?.message || err), 'error');
      }
    });

    // ---------- Refresh Object List ----------

    async function refreshList(reset) {
      if (isListing) return;
      if (!adapter.isConfigured(CFG)) {
        $('listResult').innerHTML = `
          <div class="m-empty">
            <div class="m-empty-title">尚未配置 R2 凭证</div>
            <div class="m-empty-desc">支持从电脑一键导出迁移码快速导入，也可手动填写 R2 存储桶凭证</div>
            <div class="m-empty-actions">
              <button type="button" class="m-btn m-btn-primary m-btn-sm" id="btnEmptyImport">导入配置</button>
              <button type="button" class="m-btn m-btn-secondary m-btn-sm" id="btnEmptySettings">前往设置</button>
            </div>
          </div>
        `;
        $('btnEmptyImport')?.addEventListener('click', () => {
          navigateTab('migrate');
          switchMigrateTab('import');
        });
        $('btnEmptySettings')?.addEventListener('click', () => navigateTab('settings'));
        $('breadcrumbsBar').classList.add('hidden');
        $('pageInfo').textContent = '未配置';
        $('btnPrev').disabled = true;
        $('btnNext').disabled = true;
        return;
      }

      if (reset) {
        page = 1;
        tokenStack = [''];
        nextToken = null;
        selectedKeys.clear();
      }

      const isTempModeView = CFG.browseMode === 'temp';
      const typedPrefix = $('listPrefix').value.trim();
      if (isTempModeView) {
        const baseTemp = `${getActiveTempRoot()}/${tempTierFilter ? `${tempTierFilter}/` : ''}`;
        const sub = normalizePrefix(typedPrefix);
        currentPrefix = sub ? `${baseTemp}${sub}` : baseTemp;
      } else {
        currentPrefix = typedPrefix;
      }
      $('btnClearPrefix').classList.toggle('hidden', !typedPrefix);

      const token = tokenStack[tokenStack.length - 1];
      const delimiter = CFG.browseMode === 'folder' ? '/' : '';

      isListing = true;
      $('refreshIcon')?.classList.add('spinning');
      renderLoadingSkeleton();

      try {
        const res = await adapter.listObjects({
          prefix: currentPrefix,
          maxKeys: CFG.pageSize || 100,
          continuationToken: token || undefined,
          delimiter,
        });

        currentCommonPrefixes = res.commonPrefixes || [];
        currentObjects = res.contents || [];
        nextToken = res.nextContinuationToken || null;

        renderBreadcrumbs();
        applyFilterAndSort();
        renderObjectsView();

        $('btnNext').disabled = !nextToken;
        $('btnPrev').disabled = tokenStack.length <= 1;
        const folderNote = currentCommonPrefixes.length ? `${currentCommonPrefixes.length} 目录 · ` : '';
        $('pageInfo').textContent = `第 ${page} 页 · ${folderNote}${currentObjects.length} 项`;
      } catch (err) {
        $('listResult').innerHTML = `
          <div class="m-empty">
            <div class="m-empty-title" style="color:var(--color-danger);">加载列表失败</div>
            <div class="m-empty-desc">${escapeHtml(err?.message || String(err))}</div>
            <div class="m-empty-actions">
              <button type="button" class="m-btn m-btn-primary m-btn-sm" id="btnListRetry">重试</button>
              <button type="button" class="m-btn m-btn-secondary m-btn-sm" id="btnListCheckCfg">检查配置</button>
            </div>
          </div>
        `;
        $('btnListRetry')?.addEventListener('click', () => refreshList(true));
        $('btnListCheckCfg')?.addEventListener('click', () => navigateTab('settings'));
      } finally {
        isListing = false;
        $('refreshIcon')?.classList.remove('spinning');
      }
    }

    // ---------- Preview & Metadata Sheet ----------

    function renderMetaRow(k, vHtml) {
      return `<div class="m-meta-row"><span class="m-meta-k">${escapeHtml(k)}</span><span class="m-meta-v">${vHtml}</span></div>`;
    }

    async function openPreviewSheet(index) {
      if (index < 0 || index >= filteredObjects.length) return;
      activePreviewIndex = index;
      const obj = filteredObjects[index];
      activePreviewObj = obj;

      const tempInfo = parseTempMeta(obj.key, obj.lastModified);
      $('previewTitle').textContent = obj.key.split('/').pop() || obj.key;
      $('btnPreviewPromote').classList.toggle('hidden', !tempInfo.isTemp);
      $('btnPreviewPrev').classList.toggle('hidden', index <= 0);
      $('btnPreviewNext').classList.toggle('hidden', index >= filteredObjects.length - 1);

      const stage = $('previewStage');
      const metaKv = $('previewMetaKv');

      stage.innerHTML = '<span class="m-hint">正在加载预览...</span>';
      const tempRowHtml = tempInfo.isTemp
        ? renderMetaRow('临时状态', `<span class="m-exp-badge ${tempInfo.badgeClass}">${escapeHtml(tempInfo.label)}</span>${tempInfo.tier ? ` (${escapeHtml(TEMP_TTL_LABELS[tempInfo.tier])}档位)` : ''}`)
        : '';

      metaKv.innerHTML = [
        renderMetaRow('完整路径', escapeHtml(obj.key)),
        tempRowHtml,
        renderMetaRow('文件大小', `${fmtBytes(obj.size)} (${obj.size} B)`),
        renderMetaRow('修改时间', fmtDate(obj.lastModified)),
        renderMetaRow('ETag', escapeHtml(obj.eTag || '-')),
        renderMetaRow('元数据', '正在读取 Head...'),
      ].join('');

      openSheet('previewSheet');

      let previewUrl = composePublicUrl(obj);
      if (!previewUrl) {
        try {
          const p = await adapter.presignGet(obj.key, { expiresIn: 900 });
          previewUrl = p.url;
        } catch {
          previewUrl = '';
        }
      }

      if (activePreviewObj?.key !== obj.key) return;

      const ext = extractExt(obj.key);
      let mediaHtml = '';
      if (!previewUrl) {
        mediaHtml = '<span class="m-hint">无法生成预览链接</span>';
      } else if (IMAGE_EXTS.has(ext)) {
        mediaHtml = `<img src="${escapeHtml(previewUrl)}" alt="${escapeHtml(obj.key)}" />`;
      } else if (VIDEO_EXTS.has(ext)) {
        mediaHtml = `<video src="${escapeHtml(previewUrl)}" controls playsinline preload="metadata"></video>`;
      } else if (AUDIO_EXTS.has(ext)) {
        mediaHtml = `<audio src="${escapeHtml(previewUrl)}" controls></audio>`;
      } else if (TEXT_EXTS.has(ext) && (obj.size || 0) <= 512 * 1024) {
        try {
          const resp = await fetch(previewUrl);
          if (resp.ok) {
            const text = await resp.text();
            mediaHtml = `<pre>${escapeHtml(text.slice(0, 60000))}</pre>`;
          } else {
            mediaHtml = '<span class="m-hint">文本加载失败，可点击下方下载查看</span>';
          }
        } catch {
          mediaHtml = '<span class="m-hint">受跨域限制无法直接预览文本，请点击「浏览器打开」或「下载文件」</span>';
        }
      } else {
        mediaHtml = `
          <div style="text-align:center; display:flex; flex-direction:column; align-items:center; gap:8px; padding:12px;">
            ${fileIconSvg(getFileCategory(obj.key))}
            <strong style="font-size:15px;">${escapeHtml(ext.toUpperCase() || 'FILE')}</strong>
            <span class="m-hint">移动端暂不支持内联预览此格式，请点击下方「浏览器打开」或「下载文件」</span>
          </div>
        `;
      }

      if (activePreviewObj?.key !== obj.key) return;
      stage.innerHTML = mediaHtml;

      try {
        const h = await adapter.headObject(obj.key);
        if (activePreviewObj?.key !== obj.key) return;
        const customMeta = h.metadata && Object.keys(h.metadata).length ? JSON.stringify(h.metadata) : '无';
        metaKv.innerHTML = [
          renderMetaRow('完整路径', escapeHtml(obj.key)),
          tempRowHtml,
          renderMetaRow('文件大小', fmtBytes(h.contentLength ?? obj.size)),
          renderMetaRow('MIME 类型', escapeHtml(h.contentType || '-')),
          renderMetaRow('缓存策略', escapeHtml(h.cacheControl || '-')),
          renderMetaRow('ETag', escapeHtml(h.eTag || obj.eTag || '-')),
          renderMetaRow('修改时间', fmtDate(h.lastModified || obj.lastModified)),
          renderMetaRow('自定义元数据', escapeHtml(customMeta)),
        ].join('');
      } catch (err) {
        if (activePreviewObj?.key !== obj.key) return;
        metaKv.innerHTML += renderMetaRow('Head 错误', `<span style="color:var(--color-danger)">${escapeHtml(err?.message || '读取失败')}</span>`);
      }
    }

    $('btnPreviewPrev').addEventListener('click', () => {
      if (activePreviewIndex > 0) openPreviewSheet(activePreviewIndex - 1);
    });
    $('btnPreviewNext').addEventListener('click', () => {
      if (activePreviewIndex < filteredObjects.length - 1) openPreviewSheet(activePreviewIndex + 1);
    });

    $('btnPreviewCopyUrl').addEventListener('click', () => activePreviewObj && copyObjectLink(activePreviewObj, 'url'));
    $('btnPreviewCopyMd').addEventListener('click', () => activePreviewObj && copyObjectLink(activePreviewObj, 'markdown'));
    $('btnPreviewDownload').addEventListener('click', () => activePreviewObj && downloadObject(activePreviewObj));
    $('btnPreviewOpen').addEventListener('click', async () => {
      if (!activePreviewObj) return;
      let url = composePublicUrl(activePreviewObj);
      if (!url) {
        try {
          const res = await adapter.presignGet(activePreviewObj.key, { expiresIn: 3600 });
          url = res.url;
        } catch (err) {
          toast('无法获取访问链接：' + (err?.message || err), 'error');
          return;
        }
      }
      openExternalUrl(url);
    });

    $('btnGeneratePresign').addEventListener('click', async () => {
      if (!activePreviewObj) return;
      const ttl = Number($('presignTtl').value) || 3600;
      try {
        const res = await adapter.presignGet(activePreviewObj.key, { expiresIn: ttl });
        const ok = await copyText(res.url);
        toast(ok ? '已生成并复制临时签名链接' : '生成成功，但剪贴板复制失败', ok ? 'success' : 'warning');
      } catch (err) {
        toast('生成临时链接失败：' + (err?.message || err), 'error');
      }
    });

    $('btnPreviewPromote').addEventListener('click', () => activePreviewObj && promoteTempObjectFlow(activePreviewObj));
    $('btnPreviewRename').addEventListener('click', () => activePreviewObj && renameObjectFlow(activePreviewObj));
    $('btnPreviewDelete').addEventListener('click', () => activePreviewObj && deleteSingleObjectFlow(activePreviewObj));

    // ---------- Initial Boot ----------

    adapter.init(CFG);
    applyFormDefaults(true);
    updateTempUploadUI();
    updateExplorerModeUI();
    updateTopbarProfileUI();
    syncSettingsFormFromCfg();
    updateTabBadges();

    (async () => {
      await checkHealth();
      if (adapter.isConfigured(CFG)) {
        refreshList(true);
        refreshTempSummary();
        refreshLifecycleStatus();
      } else {
        refreshList(true);
      }
    })();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAndroidApp);
  } else {
    initAndroidApp();
  }
})();
