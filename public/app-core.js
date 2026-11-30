/* ==========================================================================
   R2 Upload Console - Unified Frontend Application Core
   Shared across Web (app.js) and Standalone Tauri Desktop (app-standalone.js)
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
        // Fall through to browser download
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

  // ---------- Image Optimization (Canvas) ----------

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

      // Skip if keeping format and result got larger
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

  // ---------- Folder Drag-and-Drop Recursive Traversal ----------

  async function extractDroppedFiles(dataTransfer) {
    const items = Array.from(dataTransfer?.items || []);
    const entries = items
      .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
      .filter(Boolean);

    if (!entries.length) {
      return Array.from(dataTransfer?.files || []).map((file) => ({
        file,
        relativePath: file.webkitRelativePath || '',
      }));
    }

    const collected = [];

    async function walk(entry, pathPrefix) {
      if (entry.isFile) {
        await new Promise((resolve) => {
          entry.file(
            (file) => {
              const rel = pathPrefix ? `${pathPrefix}/${file.name}` : file.name;
              collected.push({ file, relativePath: pathPrefix ? rel : '' });
              resolve();
            },
            () => resolve()
          );
        });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const nextPrefix = pathPrefix ? `${pathPrefix}/${entry.name}` : entry.name;
        const readBatch = () => new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
        let batch = await readBatch();
        while (batch.length > 0) {
          for (const child of batch) {
            await walk(child, nextPrefix);
          }
          batch = await readBatch();
        }
      }
    }

    for (const entry of entries) {
      await walk(entry, '');
    }

    return collected;
  }

  // ---------- Main App Factory ----------

  window.initR2App = function initR2App(adapter) {
    const isDesktop = adapter.mode === 'desktop';

    const DEFAULT_CFG = {
      apiBase: '',
      authToken: '',
      publicBaseOverride: '',
      defaultPrefix: '',
      defaultStrategy: 'hash',
      defaultCopyFormat: 'url',
      theme: 'system',
      browseMode: 'folder', // folder | flat | temp
      viewMode: 'table', // table | gallery
      pageSize: 100,
      tempPrefix: '',
      hideTempInNormal: true,
      tempMode: false,
      tempTtl: '1d', // 1d | 7d | 30d
      tempLinkMode: 'public', // public | presign:900 | presign:3600 | presign:21600 | presign:86400
      tempAutoCopy: true,
      r2Endpoint: '',
      r2AccessKey: '',
      r2SecretKey: '',
      r2Bucket: '',
      activeProfileId: 'default',
      profiles: [],
    };

    function loadCfg() {
      let raw = {};
      try {
        raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
      } catch {
        raw = {};
      }
      const cfg = { ...DEFAULT_CFG, ...raw };

      // Migrate legacy hardcoded http://localhost:3000 default on web mode
      if (!isDesktop && cfg.apiBase === 'http://localhost:3000' && !cfg._apiBaseExplicit) {
        cfg.apiBase = '';
      }

      // Initialize profiles for desktop mode
      if (isDesktop) {
        if (!Array.isArray(cfg.profiles) || cfg.profiles.length === 0) {
          cfg.profiles = [{
            id: 'default',
            name: cfg.r2Bucket ? cfg.r2Bucket : '默认配置',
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
      }

      return cfg;
    }

    function syncActiveProfileToRoot(cfg) {
      if (!isDesktop || !Array.isArray(cfg.profiles) || !cfg.profiles.length) return;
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
    let serverMeta = {
      bucket: '',
      publicBaseUrl: '',
      defaultStrategy: 'hash',
      tempPrefix: '_tmp',
      allowHeaderCredentials: false,
      authRequired: false,
      authenticated: true,
    };

    // Temporary mode & lifecycle state
    const TEMP_TTL_DAYS = { '1d': 1, '7d': 7, '30d': 30 };
    const TEMP_TTL_LABELS = { '1d': '1 天', '7d': '7 天', '30d': '30 天' };
    let tempTierFilter = '';
    let tempSummary = null;
    let tempLifecycleStatus = null;
    let savedNormalPrefix = '';

    function getActiveTempRoot() {
      return normalizePrefix(CFG.tempPrefix || serverMeta.tempPrefix) || '_tmp';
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

    // Upload state
    let queue = [];
    let seq = 1;
    let isUploading = false;
    let uploadCancelled = false;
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

    // Toast state
    let toastTimer = null;

    // ---------- Toast ----------

    const TOAST_ICONS = {
      success: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
      error: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>',
      warning: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
      info: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>',
    };

    function toast(msg, type = 'success', ms = 2600) {
      const el = $('toast');
      const msgEl = el.querySelector('.toast-message');
      const iconEl = $('toastIcon');
      el.classList.remove('toast-success', 'toast-error', 'toast-warning', 'toast-info');
      el.classList.add(`toast-${type}`);
      if (iconEl) iconEl.innerHTML = TOAST_ICONS[type] || TOAST_ICONS.info;
      if (msgEl) msgEl.textContent = msg;

      if (toastTimer) clearTimeout(toastTimer);
      el.classList.add('show');
      toastTimer = setTimeout(() => {
        el.classList.remove('show');
        toastTimer = null;
      }, ms);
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
      toast(`已切换至${CFG.theme === 'dark' ? '深色' : '浅色'}模式`, 'info', 1500);
    });

    applyTheme(CFG.theme);

    // ---------- Custom Modals (Confirm & Path) ----------

    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = $(btn.getAttribute('data-close-dialog'));
        if (target?.open) target.close();
      });
    });

    document.querySelectorAll('dialog').forEach((dlg) => {
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg) dlg.close();
      });
    });

    function confirmModal({ title = '确认操作', message = '', items = [], okText = '确认', danger = true }) {
      return new Promise((resolve) => {
        const dlg = $('confirmDialog');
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
        okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';

        const cleanup = (val) => {
          okBtn.onclick = null;
          cancelBtn.onclick = null;
          dlg.onclose = null;
          if (dlg.open) dlg.close();
          resolve(val);
        };

        okBtn.onclick = () => cleanup(true);
        cancelBtn.onclick = () => cleanup(false);
        dlg.onclose = () => cleanup(false);
        dlg.showModal();
      });
    }

    function promptPathModal({ title, label, initialValue = '', hint = '', placeholder = '', allowEmpty = false }) {
      return new Promise((resolve) => {
        const dlg = $('pathDialog');
        const form = $('pathDialogForm');
        const input = $('pathDialogInput');

        $('pathDialogTitle').textContent = title;
        $('pathDialogLabel').textContent = label;
        $('pathDialogHint').textContent = hint;
        input.value = initialValue;
        input.placeholder = placeholder;
        input.required = !allowEmpty;

        const finish = (val) => {
          form.onsubmit = null;
          dlg.onclose = null;
          if (dlg.open) dlg.close();
          resolve(val);
        };

        form.onsubmit = (e) => {
          e.preventDefault();
          const val = input.value.trim();
          if (!allowEmpty && !val) return;
          finish(val);
        };
        dlg.onclose = () => finish(null);
        dlg.showModal();
        input.focus();
        input.select();
      });
    }

    // ---------- Health & Bucket Status ----------

    const HEALTH_ICONS = {
      checking: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"></path></svg>',
      healthy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
      unhealthy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>',
    };

    function setHealthUI(status, text, title) {
      const el = $('healthStatus');
      el.classList.remove('healthy', 'unhealthy', 'checking');
      el.classList.add(status);
      el.title = title || text;
      el.querySelector('.health-icon').innerHTML = HEALTH_ICONS[status] || HEALTH_ICONS.checking;
      el.querySelector('.health-text').textContent = text;
    }

    function updateBucketBadge(name) {
      const badge = $('bucketBadge');
      if (name) {
        badge.textContent = name;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    async function checkHealth() {
      setHealthUI('checking', '检测中...');
      try {
        const res = await adapter.checkHealth(CFG);
        if (res.bucket) serverMeta.bucket = res.bucket;
        if (res.publicBaseUrl !== undefined) serverMeta.publicBaseUrl = res.publicBaseUrl || '';
        if (res.defaultStrategy) serverMeta.defaultStrategy = res.defaultStrategy;
        if (res.tempPrefix) serverMeta.tempPrefix = res.tempPrefix;
        if (res.allowHeaderCredentials !== undefined) serverMeta.allowHeaderCredentials = Boolean(res.allowHeaderCredentials);
        updateTempUploadUI();
        serverMeta.authRequired = Boolean(res.authRequired);
        serverMeta.authenticated = res.authenticated !== false;

        updateBucketBadge(isDesktop ? CFG.r2Bucket : serverMeta.bucket);

        if (serverMeta.authRequired && !serverMeta.authenticated) {
          setHealthUI('unhealthy', '需要验证', '后端启用了访问令牌，请在设置中填写 AUTH_TOKEN');
          return false;
        }

        if (res.ok) {
          setHealthUI('healthy', res.label || '连接正常', `已连接存储桶: ${isDesktop ? CFG.r2Bucket : serverMeta.bucket}`);
          return true;
        }
        setHealthUI('unhealthy', res.label || '连接异常', res.error || '连接失败');
        return false;
      } catch (err) {
        setHealthUI('unhealthy', '离线', err?.message || '无法连接服务');
        return false;
      }
    }

    $('healthStatus').addEventListener('click', () => checkHealth());

    // ---------- Settings & Multi-Profile Management ----------

    function setupPasswordToggle(btnId, inputId) {
      const btn = $(btnId);
      const input = $(inputId);
      if (!btn || !input) return;
      btn.addEventListener('click', () => {
        input.type = input.type === 'password' ? 'text' : 'password';
      });
    }
    setupPasswordToggle('btnToggleSecret', 'cfgSecretKey');
    setupPasswordToggle('btnToggleAuthToken', 'cfgAuthToken');

    $('btnCopyCors')?.addEventListener('click', async () => {
      const text = $('corsExampleJson')?.textContent || '';
      const ok = await copyText(text);
      toast(ok ? '已复制 CORS 配置示例' : '复制失败', ok ? 'success' : 'error');
    });

    function renderProfileQuickSelect() {
      const quickSel = $('profileQuickSelect');
      if (!isDesktop || !quickSel) return;
      quickSel.classList.remove('hidden');
      quickSel.innerHTML = CFG.profiles
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.r2Bucket || '未命名配置')}</option>`)
        .join('');
      quickSel.value = CFG.activeProfileId;
    }

    function renderSettingsProfileSelect(selectedId) {
      const sel = $('cfgProfileSelect');
      if (!isDesktop || !sel) return;
      sel.innerHTML = CFG.profiles
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.r2Bucket || '未命名配置')}</option>`)
        .join('');
      sel.value = selectedId || CFG.activeProfileId;
      $('btnDeleteProfile').disabled = CFG.profiles.length <= 1;
    }

    function fillProfileFields(profile) {
      $('cfgProfileName').value = profile.name || '';
      $('cfgEndpoint').value = profile.r2Endpoint || '';
      $('cfgAccessKey').value = profile.r2AccessKey || '';
      $('cfgSecretKey').value = profile.r2SecretKey || '';
      $('cfgBucket').value = profile.r2Bucket || '';
      $('cfgPublicBase').value = profile.publicBaseOverride || '';
      $('cfgDefaultPrefix').value = profile.defaultPrefix || '';
      $('cfgDefaultStrategy').value = profile.defaultStrategy || 'hash';
    }

    let editingProfileId = CFG.activeProfileId;

    if (isDesktop) {
      $('profileQuickSelect').addEventListener('change', async (e) => {
        CFG.activeProfileId = e.target.value;
        syncActiveProfileToRoot(CFG);
        saveCfg(CFG);
        adapter.init(CFG);
        applyFormDefaults(true);
        updateBucketBadge(CFG.r2Bucket);
        toast(`已切换配置：${CFG.profiles.find((p) => p.id === CFG.activeProfileId)?.name || ''}`, 'info');
        await checkHealth();
        refreshList(true);
        refreshTempSummary();
        refreshLifecycleStatus();
      });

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
      });

      $('btnDeleteProfile').addEventListener('click', () => {
        if (CFG.profiles.length <= 1) return;
        CFG.profiles = CFG.profiles.filter((p) => p.id !== editingProfileId);
        editingProfileId = CFG.profiles[0].id;
        if (CFG.activeProfileId !== editingProfileId) {
          CFG.activeProfileId = editingProfileId;
        }
        renderSettingsProfileSelect(editingProfileId);
        fillProfileFields(CFG.profiles[0]);
      });

      $('btnExportProfiles').addEventListener('click', () => {
        if ($('settingsDialog')?.open) $('settingsDialog').close();
        openMigrateDialog('export');
      });

      $('btnImportProfiles').addEventListener('click', () => {
        if ($('settingsDialog')?.open) $('settingsDialog').close();
        openMigrateDialog('import');
      });
    }

    // ---------- Config One-Click Export & Migration ----------

    const Migration = window.R2ConfigMigration;
    let currentMigrateTab = 'export';
    let lastPreviewedBundle = null;

    setupPasswordToggle('btnToggleExportPwd', 'migrateExportPassword');

    function getCurrentExportBundle() {
      if (!Migration) throw new Error('配置迁移模块未加载');
      const scope = $('migrateExportScope')?.value === 'active' ? 'active' : 'all';
      const includePreferences = $('migrateIncludePrefs') ? $('migrateIncludePrefs').checked : true;
      return Migration.buildExportBundle(CFG, {
        mode: isDesktop ? 'desktop' : 'web',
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
      const parts = [];
      if (isDesktop) {
        const names = summary.profileNames.slice(0, 4).map((n) => `<code>${escapeHtml(n)}</code>`).join('、');
        const more = summary.profileNames.length > 4 ? ` 等 ${summary.profileNames.length} 个` : '';
        parts.push(`<strong>存储桶配置：</strong>${summary.profileCount} 个（${names}${more}）`);
      } else {
        const apiDesc = bundle.web?.apiBase ? escapeHtml(bundle.web.apiBase) : '同源默认接口';
        parts.push(`<strong>网页端服务配置：</strong>${apiDesc}${bundle.web?.authToken ? ' · 含访问令牌' : ''}`);
        if (summary.profileCount > 0) {
          parts.push(`<strong>R2 凭证配置：</strong>${summary.profileCount} 个`);
        }
      }
      if (summary.hasPreferences) {
        parts.push('<strong>偏好设置：</strong>主题、复制格式、视图与临时上传选项');
      }
      box.innerHTML = parts.map((line) => `<div>${line}</div>`).join('');

      const cryptoHint = $('migrateExportCryptoHint');
      if (cryptoHint && !Migration.isEncryptionSupported()) {
        cryptoHint.textContent = '当前非安全上下文（如局域网 HTTP），暂不支持 AES 加密口令；仍可使用明文导出与迁移码。';
        const pwdInput = $('migrateExportPassword');
        if (pwdInput) {
          pwdInput.value = '';
          pwdInput.disabled = true;
        }
      }
    }

    function hideMigrateQr() {
      const qrBox = $('migrateQrBox');
      if (qrBox) qrBox.classList.add('hidden');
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
      $('tabMigrateExport')?.classList.toggle('active', isExport);
      $('tabMigrateExport')?.setAttribute('aria-selected', String(isExport));
      $('tabMigrateImport')?.classList.toggle('active', !isExport);
      $('tabMigrateImport')?.setAttribute('aria-selected', String(!isExport));
      $('migrateExportPanel')?.classList.toggle('hidden', !isExport);
      $('migrateImportPanel')?.classList.toggle('hidden', isExport);
      $('btnConfirmImport')?.classList.toggle('hidden', isExport);
      if (isExport) {
        updateMigrateExportSummary();
      } else {
        $('migrateImportText')?.focus();
      }
    }

    function openMigrateDialog(initialTab = 'export') {
      if (!Migration) {
        toast('配置迁移模块未加载，请刷新页面', 'error');
        return;
      }
      $('migrateScopeRow')?.classList.toggle('hidden', !isDesktop);
      $('migrateImportStrategyRow')?.classList.toggle('hidden', !isDesktop);
      $('btnQuickShareConfig')?.classList.toggle('hidden', typeof navigator.share !== 'function');
      $('btnImportScanQrImage')?.classList.toggle('hidden', typeof window.BarcodeDetector === 'undefined');

      if ($('migrateExportResult')) $('migrateExportResult').classList.add('hidden');
      if ($('migrateImportPreview')) $('migrateImportPreview').classList.add('hidden');
      if ($('migrateImportPasswordRow')) $('migrateImportPasswordRow').classList.add('hidden');
      if ($('migrateImportText')) $('migrateImportText').value = '';
      if ($('migrateImportPassword')) $('migrateImportPassword').value = '';
      lastPreviewedBundle = null;
      hideMigrateQr();

      switchMigrateTab(initialTab);
      $('migrateDialog')?.showModal();
    }

    $('btnMigrateConfig')?.addEventListener('click', () => openMigrateDialog('export'));
    $('btnSettingsOpenMigrate')?.addEventListener('click', () => {
      if ($('settingsDialog')?.open) $('settingsDialog').close();
      openMigrateDialog('export');
    });
    $('tabMigrateExport')?.addEventListener('click', () => switchMigrateTab('export'));
    $('tabMigrateImport')?.addEventListener('click', () => switchMigrateTab('import'));

    $('migrateExportScope')?.addEventListener('change', () => {
      updateMigrateExportSummary();
      hideMigrateQr();
    });
    $('migrateIncludePrefs')?.addEventListener('change', () => {
      updateMigrateExportSummary();
      hideMigrateQr();
    });
    $('migrateExportPassword')?.addEventListener('input', () => {
      hideMigrateQr();
    });

    $('btnQuickExportFile')?.addEventListener('click', async () => {
      try {
        const bundle = getCurrentExportBundle();
        const password = ($('migrateExportPassword')?.value || '').trim();
        const jsonText = await Migration.serializeExportJson(bundle, password);
        const dateTag = new Date().toISOString().slice(0, 10);
        const filename = password
          ? `r2upload-config-encrypted-${dateTag}.json`
          : `r2upload-config-${dateTag}.json`;

        const saved = await saveTextExportFile(filename, jsonText, 'application/json');
        if (!saved.ok) {
          throw new Error(saved.error || '文件导出失败');
        }
        if (saved.method === 'tauri') {
          showMigrateExportResult(
            `<strong>已导出${password ? '加密' : ''}配置文件：</strong><div class="migrate-path">${escapeHtml(saved.path)}</div>`,
            password ? 'success' : 'warning'
          );
          toast('配置文件已保存到本机', 'success', 3000);
        } else {
          showMigrateExportResult(
            `<strong>已开始下载：</strong><code>${escapeHtml(filename)}</code>${password ? '（AES-256-GCM 已加密）' : '（明文含密钥，请妥善保管）'}`,
            password ? 'success' : 'warning'
          );
          toast(password ? '已导出加密配置文件' : '已导出配置文件（注意保管其中密钥）', password ? 'success' : 'warning', 3200);
        }
      } catch (err) {
        toast('导出失败：' + (err?.message || err), 'error');
      }
    });

    $('btnQuickCopyToken')?.addEventListener('click', async () => {
      try {
        const bundle = getCurrentExportBundle();
        const password = ($('migrateExportPassword')?.value || '').trim();
        const token = await Migration.encodeTransferToken(bundle, password);
        const ok = await copyText(token);
        if (!ok) throw new Error('无法写入剪贴板');
        showMigrateExportResult(
          `<strong>已复制${password ? '加密' : ''}迁移码</strong>（共 ${token.length} 字符）。在新设备打开「迁移 → 导入迁移 → 从剪贴板粘贴」即可恢复。`,
          password ? 'success' : 'warning'
        );
        toast(password ? '已复制加密迁移码' : '已复制迁移码（含密钥，发送后请清理）', password ? 'success' : 'warning', 3200);
      } catch (err) {
        toast('复制迁移码失败：' + (err?.message || err), 'error');
      }
    });

    $('btnToggleQrExport')?.addEventListener('click', async () => {
      const qrBox = $('migrateQrBox');
      const qrBtn = $('btnToggleQrExport');
      if (!qrBox || !qrBtn) return;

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
        const password = ($('migrateExportPassword')?.value || '').trim();
        const token = await Migration.encodeTransferToken(bundle, password);
        const qr = window.QRCodeLite.toSvg(token, { margin: 3 });
        $('migrateQrSvgWrap').innerHTML = qr.svg;
        $('migrateQrCaption').textContent =
          `${password ? '已加密迁移码' : '明文迁移码（含密钥）'} · ${qr.byteLength} 字节 · QR v${qr.version}（本地离线生成，扫码复制文本后粘贴导入）`;
        qrBox.classList.remove('hidden');
        qrBtn.dataset.open = 'true';
      } catch (err) {
        hideMigrateQr();
        showMigrateExportResult(
          `<strong>无法生成单张二维码：</strong>${escapeHtml(err?.message || err)}。可切换为「仅导出当前存储桶配置」，或直接使用「一键复制迁移码 / 导出 JSON 文件」。`,
          'warning'
        );
        toast('配置数据较长，建议使用迁移码或 JSON 文件', 'warning', 3400);
      }
    });

    $('btnQuickShareConfig')?.addEventListener('click', async () => {
      if (typeof navigator.share !== 'function') return;
      try {
        const bundle = getCurrentExportBundle();
        const password = ($('migrateExportPassword')?.value || '').trim();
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
      const lines = [];
      lines.push(`<strong>识别成功（v${summary.version} ${summary.sourceMode === 'web' ? '网页端' : '客户端'}导出）</strong>`);
      if (summary.profileCount > 0) {
        const badges = summary.profileNames.map((n) => `<span class="badge ok">${escapeHtml(n)}</span>`).join(' ');
        lines.push(`<div class="migrate-preview-badges">存储桶配置 (${summary.profileCount}): ${badges}</div>`);
      }
      if (summary.hasWebConfig) {
        lines.push(`<div>包含网页端服务配置${bundle.web?.apiBase ? ` (${escapeHtml(bundle.web.apiBase)})` : ''}</div>`);
      }
      if (summary.hasPreferences) {
        lines.push('<div>包含界面主题、复制格式与临时上传偏好设置</div>');
      }
      box.classList.remove('hidden', 'is-error');
      box.classList.add('is-success');
      box.innerHTML = lines.join('');
    }

    function showImportPreviewError(message) {
      const box = $('migrateImportPreview');
      if (!box) return;
      box.classList.remove('hidden', 'is-success');
      box.classList.add('is-error');
      box.innerHTML = `<strong>解析提示：</strong>${escapeHtml(message)}`;
    }

    function inspectImportInputLive() {
      const raw = ($('migrateImportText')?.value || '').trim();
      const pwdRow = $('migrateImportPasswordRow');
      const previewBox = $('migrateImportPreview');
      lastPreviewedBundle = null;

      if (!raw) {
        pwdRow?.classList.add('hidden');
        previewBox?.classList.add('hidden');
        return;
      }

      try {
        const inspected = Migration.inspectImportText(raw);
        if (inspected.encrypted) {
          pwdRow?.classList.remove('hidden');
          previewBox?.classList.add('hidden');
          if (!Migration.isEncryptionSupported()) {
            showImportPreviewError('当前浏览器非安全上下文，无法解密 AES 加密配置');
          }
        } else {
          pwdRow?.classList.add('hidden');
          lastPreviewedBundle = inspected.bundle;
          renderImportPreviewBox(inspected.bundle);
        }
      } catch (err) {
        pwdRow?.classList.add('hidden');
        showImportPreviewError(err?.message || '无法解析输入内容');
      }
    }

    $('migrateImportText')?.addEventListener('input', inspectImportInputLive);

    $('btnImportSelectFile')?.addEventListener('click', () => $('migrateImportFile')?.click());
    $('migrateImportFile')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        $('migrateImportText').value = text.trim();
        inspectImportInputLive();
        toast(`已读取文件：${file.name}`, 'info', 2000);
      } catch (err) {
        toast('读取文件失败：' + (err?.message || err), 'error');
      }
    });

    $('btnImportPasteClipboard')?.addEventListener('click', async () => {
      try {
        if (!navigator.clipboard?.readText) {
          throw new Error('请直接在下方输入框长按粘贴');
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
        $('migrateImportText')?.focus();
        toast(err?.message || '浏览器未授予剪贴板读取权限，请手动粘贴', 'warning', 2800);
      }
    });

    $('btnImportScanQrImage')?.addEventListener('click', () => $('migrateQrImageFile')?.click());
    $('migrateQrImageFile')?.addEventListener('change', async (e) => {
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
          toast('未在图片中识别到有效二维码', 'warning');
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
      const raw = ($('migrateImportText')?.value || '').trim();
      const password = ($('migrateImportPassword')?.value || '').trim();
      try {
        const bundle = await Migration.parseImportText(raw, password);
        lastPreviewedBundle = bundle;
        renderImportPreviewBox(bundle);
        toast('解密成功，可点击「确认导入并生效」', 'success', 2200);
        return bundle;
      } catch (err) {
        lastPreviewedBundle = null;
        showImportPreviewError(err?.message || '解密失败');
        toast(err?.message || '解密失败', 'error');
        return null;
      }
    }

    $('btnImportDecryptPreview')?.addEventListener('click', decryptAndPreviewImport);
    $('migrateImportPassword')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        decryptAndPreviewImport();
      }
    });

    $('btnConfirmImport')?.addEventListener('click', async () => {
      const raw = ($('migrateImportText')?.value || '').trim();
      if (!raw) {
        toast('请先选择文件或粘贴迁移码 / JSON', 'warning');
        return;
      }

      let bundle = lastPreviewedBundle;
      if (!bundle) {
        const password = ($('migrateImportPassword')?.value || '').trim();
        try {
          bundle = await Migration.parseImportText(raw, password);
        } catch (err) {
          showImportPreviewError(err?.message || '解析失败');
          toast(err?.message || '导入失败', 'error');
          return;
        }
      }

      const strategy = $('migrateImportStrategy')?.value === 'replace' ? 'replace' : 'merge';
      const applyPreferences = $('migrateImportApplyPrefs') ? $('migrateImportApplyPrefs').checked : true;

      if (strategy === 'replace' && isDesktop && bundle.profiles?.length) {
        const confirmed = await confirmModal({
          title: '确认覆盖现有配置',
          message: `将清空当前本机的 ${CFG.profiles.length} 个配置，并替换为导入的 ${bundle.profiles.length} 个存储桶配置。`,
          okText: '确认覆盖',
          danger: true,
        });
        if (!confirmed) return;
      }

      const applied = Migration.applyImportedBundle(CFG, bundle, {
        mode: isDesktop ? 'desktop' : 'web',
        strategy,
        applyPreferences,
        allowHeaderCredentials: serverMeta.allowHeaderCredentials,
      });

      CFG = applied.cfg;
      if (isDesktop) {
        syncActiveProfileToRoot(CFG);
        editingProfileId = CFG.activeProfileId;
      }
      saveCfg(CFG);
      applyTheme(CFG.theme);
      applyFormDefaults(true);
      updateTempUploadUI();
      updateExplorerModeUI();
      renderProfileQuickSelect();
      updateBucketBadge(isDesktop ? CFG.r2Bucket : serverMeta.bucket);
      adapter.init(CFG);

      $('migrateDialog')?.close();

      const msgParts = [];
      if (applied.importedProfilesCount > 0) msgParts.push(`${applied.importedProfilesCount} 个存储桶配置`);
      if (applied.appliedWebConfig) msgParts.push('网页端服务配置');
      if (applied.appliedPreferences) msgParts.push('界面与偏好设置');
      toast(`已成功导入 ${msgParts.join('与') || '配置'}`, 'success', 3200);

      const ok = await checkHealth();
      if (ok) {
        refreshList(true);
        refreshTempSummary();
        refreshLifecycleStatus();
      } else {
        refreshList(true);
      }
    });

    function openSettingsDialog() {
      const showCreds = isDesktop || serverMeta.allowHeaderCredentials;
      $('profilesSection').classList.toggle('hidden', !isDesktop);
      $('r2CredentialsSection').classList.toggle('hidden', !showCreds);
      $('corsHelpBox').classList.toggle('hidden', !isDesktop);
      $('webApiSection').classList.toggle('hidden', isDesktop);

      if (isDesktop) {
        editingProfileId = CFG.activeProfileId;
        renderSettingsProfileSelect(editingProfileId);
        const active = CFG.profiles.find((p) => p.id === editingProfileId) || CFG.profiles[0];
        fillProfileFields(active);
      } else {
        $('cfgApiBase').value = CFG.apiBase || '';
        $('cfgAuthToken').value = CFG.authToken || '';
        $('cfgEndpoint').value = CFG.r2Endpoint || '';
        $('cfgAccessKey').value = CFG.r2AccessKey || '';
        $('cfgSecretKey').value = CFG.r2SecretKey || '';
        $('cfgBucket').value = CFG.r2Bucket || '';
        $('cfgPublicBase').value = CFG.publicBaseOverride || '';
        $('cfgDefaultPrefix').value = CFG.defaultPrefix || '';
        $('cfgDefaultStrategy').value = CFG.defaultStrategy || 'hash';
        if (serverMeta.publicBaseUrl) {
          $('publicBaseHint').textContent = `当前服务端已配置公开地址：${serverMeta.publicBaseUrl}（留空将自动继承）`;
        }
      }

      $('cfgTheme').value = CFG.theme || 'system';
      $('cfgDefaultCopyFormat').value = CFG.defaultCopyFormat || 'url';
      $('cfgTempPrefix').value = CFG.tempPrefix || '';
      $('cfgHideTempInNormal').checked = CFG.hideTempInNormal !== false;
      $('settingsDialog').showModal();
    }

    $('btnSettings').addEventListener('click', openSettingsDialog);

    $('btnSaveSettings').addEventListener('click', async (e) => {
      e.preventDefault();

      const publicBase = $('cfgPublicBase').value.trim().replace(/\/+$/, '');
      const defaultPrefix = normalizePrefix($('cfgDefaultPrefix').value);
      const defaultStrategy = $('cfgDefaultStrategy').value === 'original' ? 'original' : 'hash';
      const theme = $('cfgTheme').value;
      const defaultCopyFormat = $('cfgDefaultCopyFormat').value || 'url';

      if (isDesktop) {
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
      } else {
        const rawApiBase = $('cfgApiBase').value.trim().replace(/\/+$/, '');
        CFG.apiBase = rawApiBase;
        CFG._apiBaseExplicit = Boolean(rawApiBase);
        CFG.authToken = $('cfgAuthToken').value.trim();
        CFG.publicBaseOverride = publicBase;
        CFG.defaultPrefix = defaultPrefix;
        CFG.defaultStrategy = defaultStrategy;
        if (serverMeta.allowHeaderCredentials) {
          CFG.r2Endpoint = $('cfgEndpoint').value.trim().replace(/\/+$/, '');
          CFG.r2AccessKey = $('cfgAccessKey').value.trim();
          CFG.r2SecretKey = $('cfgSecretKey').value.trim();
          CFG.r2Bucket = $('cfgBucket').value.trim();
        }
      }

      CFG.theme = theme;
      CFG.defaultCopyFormat = defaultCopyFormat;
      CFG.tempPrefix = normalizePrefix($('cfgTempPrefix').value);
      CFG.hideTempInNormal = $('cfgHideTempInNormal').checked;
      saveCfg(CFG);
      applyTheme(CFG.theme);
      $('copyFormatSelect').value = CFG.defaultCopyFormat;
      applyFormDefaults(true);
      updateTempUploadUI();
      renderProfileQuickSelect();
      adapter.init(CFG);
      $('settingsDialog').close();

      const ok = await checkHealth();
      if (ok) {
        toast('设置已保存并连接成功', 'success');
        refreshList(true);
        refreshTempSummary();
        refreshLifecycleStatus();
      } else if (isDesktop && !adapter.isConfigured(CFG)) {
        toast('设置已保存，请补全 R2 凭证', 'warning');
      } else {
        toast('设置已保存，但连接检测未通过', 'warning');
      }
    });

    function applyFormDefaults(force) {
      if (force || !$('prefix').value) {
        $('prefix').value = CFG.defaultPrefix || '';
      }
      $('strategy').value = CFG.defaultStrategy || 'hash';
      $('copyFormatSelect').value = CFG.defaultCopyFormat || 'url';
    }

    // ---------- Upload Tabs (Queue vs History) ----------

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
      const qPill = $('queueCountPill');
      qPill.textContent = String(queue.length);
      qPill.classList.toggle('hidden', queue.length === 0);

      const hPill = $('historyCountPill');
      hPill.textContent = String(uploadHistory.length);
      hPill.classList.toggle('hidden', uploadHistory.length === 0);
    }

    function renderHistory() {
      const container = $('historyList');
      if (!uploadHistory.length) {
        container.innerHTML = '<div class="empty-state" style="padding:32px 12px;"><div class="empty-state-title">暂无上传记录</div><div class="empty-state-desc">上传成功的文件会自动保存在此，方便随时复制链接</div></div>';
        return;
      }
      container.innerHTML = uploadHistory.map((item, idx) => {
        const pub = safeHttpUrl(item.publicUrl) || buildPublicUrl(CFG.publicBaseOverride || serverMeta.publicBaseUrl, item.key);
        const tempTag = item.temporary ? `<span class="exp-badge soon" style="margin-right:4px;">临时 ${escapeHtml(TEMP_TTL_LABELS[item.tempTtl] || '1 天')}</span>` : '';
        return `
          <div class="history-item">
            <div class="history-item-info">
              <div class="history-item-key" title="${escapeHtml(item.key)}">${tempTag}${escapeHtml(item.key)}</div>
              <div class="history-item-meta">${fmtBytes(item.size)} · ${fmtDate(item.uploadedAt)}</div>
            </div>
            <div class="history-item-actions">
              ${pub ? `<button type="button" class="btn btn-sm" data-hist-copy="${idx}">复制</button>` : ''}
              ${pub ? `<button type="button" class="btn btn-sm btn-ghost" data-hist-open="${idx}">打开</button>` : ''}
            </div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('[data-hist-copy]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const item = uploadHistory[Number(btn.getAttribute('data-hist-copy'))];
          if (!item) return;
          const pub = safeHttpUrl(item.publicUrl) || buildPublicUrl(CFG.publicBaseOverride || serverMeta.publicBaseUrl, item.key);
          if (!pub) return;
          const formatted = formatCopyLink(pub, item.key, $('copyFormatSelect').value);
          const ok = await copyText(formatted);
          toast(ok ? '已复制链接' : '复制失败', ok ? 'success' : 'error');
        });
      });

      container.querySelectorAll('[data-hist-open]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = uploadHistory[Number(btn.getAttribute('data-hist-open'))];
          const pub = item && (safeHttpUrl(item.publicUrl) || buildPublicUrl(CFG.publicBaseOverride || serverMeta.publicBaseUrl, item.key));
          if (pub) openExternalUrl(pub);
        });
      });
    }

    $('btnCopyAllHistory').addEventListener('click', async () => {
      const fmt = $('copyFormatSelect').value;
      const links = uploadHistory
        .map((it) => {
          const pub = safeHttpUrl(it.publicUrl) || buildPublicUrl(CFG.publicBaseOverride || serverMeta.publicBaseUrl, it.key);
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
        message: '仅清理本机记录，不会删除 R2 存储桶中的任何文件。',
        okText: '确认清空',
        danger: false,
      });
      if (!confirmed) return;
      uploadHistory = [];
      saveHistory(uploadHistory);
      updateTabBadges();
      renderHistory();
      toast('已清空本地上传历史', 'info');
    });

    // ---------- Upload Queue, Temporary Mode & Drop / Paste ----------

    function updateTempUploadUI() {
      const enabled = Boolean(CFG.tempMode);
      const ttl = TEMP_TTL_DAYS[CFG.tempTtl] ? CFG.tempTtl : '1d';
      const root = getActiveTempRoot();

      $('tempModeToggle').checked = enabled;
      $('tempOptionsPanel').classList.toggle('hidden', !enabled);
      document.querySelector('.card-upload')?.classList.toggle('temp-active', enabled);
      $('standardUploadFields')?.classList.toggle('form-dimmed', enabled);

      $('tempTtlGroup').querySelectorAll('[data-temp-ttl]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-temp-ttl') === ttl);
      });

      $('tempLinkMode').value = CFG.tempLinkMode || 'public';
      $('tempAutoCopy').checked = CFG.tempAutoCopy !== false;
      $('tempPathPreview').textContent = `存储路径: ${root}/${ttl}/<id>/<原始文件名> · Cache-Control: no-store`;
    }

    $('tempModeToggle').addEventListener('change', (e) => {
      CFG.tempMode = e.target.checked;
      saveCfg(CFG);
      updateTempUploadUI();
      if (CFG.tempMode) {
        toast(`已开启临时上传模式（${TEMP_TTL_LABELS[CFG.tempTtl] || '1 天'}自动过期）`, 'info', 2000);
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

    const drop = $('dropZone');
    const fileInput = $('file');
    const folderInput = $('folderInput');
    let dragDepth = 0;

    $('compressImages').addEventListener('change', (e) => {
      $('compressOptions').classList.toggle('hidden', !e.target.checked);
    });

    $('btnChoose').addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });

    $('btnChooseFolder').addEventListener('click', (e) => {
      e.stopPropagation();
      folderInput.click();
    });

    drop.addEventListener('click', () => {
      if (!isUploading) fileInput.click();
    });

    drop.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
        e.preventDefault();
        fileInput.click();
      }
    });

    drop.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth++;
      drop.classList.add('drag');
    });

    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });

    drop.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) drop.classList.remove('drag');
    });

    drop.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragDepth = 0;
      drop.classList.remove('drag');
      if (isUploading) {
        toast('当前正在上传中，请稍后再添加文件', 'warning');
        return;
      }
      const extracted = await extractDroppedFiles(e.dataTransfer);
      if (extracted.length) {
        addFileEntries(extracted);
        toast(`已添加 ${extracted.length} 个文件到队列`, 'info', 1800);
      }
    });

    fileInput.addEventListener('change', () => {
      if (fileInput.files?.length) {
        const entries = Array.from(fileInput.files).map((file) => ({ file, relativePath: '' }));
        addFileEntries(entries);
      }
      fileInput.value = '';
    });

    folderInput.addEventListener('change', () => {
      if (folderInput.files?.length) {
        const entries = Array.from(folderInput.files).map((file) => ({
          file,
          relativePath: file.webkitRelativePath || '',
        }));
        addFileEntries(entries);
        toast(`已从文件夹添加 ${entries.length} 个文件`, 'info', 1800);
      }
      folderInput.value = '';
    });

    // Global Ctrl+V clipboard paste upload
    document.addEventListener('paste', (e) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable) {
        return;
      }
      if (document.querySelector('dialog[open]')) return;

      const items = Array.from(e.clipboardData?.items || []);
      const files = [];
      for (const item of items) {
        if (item.kind === 'file') {
          let f = item.getAsFile();
          if (!f) continue;
          if (!f.name || f.name === 'image.png' || f.name === 'blob') {
            const ext = (f.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
            const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
            f = new File([f], `paste-${stamp}-${Math.random().toString(36).slice(2, 6)}.${ext}`, { type: f.type });
          }
          files.push({ file: f, relativePath: '' });
        }
      }
      if (files.length) {
        e.preventDefault();
        switchUploadTab('upload');
        addFileEntries(files);
        toast(`已从剪贴板粘贴 ${files.length} 个文件`, 'success', 2000);
      }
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
      $('uploadStats').classList.add('hidden');
      renderQueue();
      updateOverallProgress();
      updateTabBadges();
    }

    $('btnClear').addEventListener('click', clearQueue);

    function createQueueItemElement(it) {
      const el = document.createElement('div');
      el.className = 'preview-item';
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

      let badgeHtml = '<span class="badge">等待</span>';
      if (it.status === 'uploading') badgeHtml = '<span class="badge uploading">上传中</span>';
      else if (it.status === 'done') badgeHtml = '<span class="badge ok">完成</span>';
      else if (it.status === 'error') badgeHtml = `<span class="badge err" title="${escapeHtml(it.error)}">失败</span>`;
      else if (it.status === 'cancelled') badgeHtml = '<span class="badge">已取消</span>';

      const safePub = safeHttpUrl(it.publicUrl);
      const linksHtml = it.status === 'done' && safePub
        ? `<div class="meta-links">
             <button type="button" data-q-copy="${it.id}">复制链接</button>
             <span>·</span>
             <a href="${escapeHtml(safePub)}" target="_blank" rel="noopener noreferrer" data-q-open="${it.id}">打开</a>
           </div>`
        : it.status === 'error'
          ? `<div class="meta-links"><span style="color:var(--color-danger);font-size:11px;" title="${escapeHtml(it.error)}">${escapeHtml(it.error.slice(0, 32))}</span></div>`
          : '';

      if (initial || !el.querySelector('.thumb')) {
        el.innerHTML = `
          <div class="thumb">
            ${isImg && it.url ? `<img src="${escapeHtml(it.url)}" alt="${safeName}" />` : `<div class="file-type">${escapeHtml(ext.slice(0, 6))}</div>`}
            <div class="thumb-actions">
              <button type="button" class="thumb-btn retry hidden" data-q-retry="${it.id}" title="重试">↻</button>
              <button type="button" class="thumb-btn remove" data-q-remove="${it.id}" title="移除">×</button>
            </div>
          </div>
          <div class="meta">
            <div class="name" title="${safeName}">${safeName}</div>
            <div class="info"><span class="q-size">${sizeStr}${savedNote}</span><span class="q-badge">${badgeHtml}</span></div>
            <div class="q-links">${linksHtml}</div>
            <progress value="${it.progress}" max="100"></progress>
          </div>
        `;
        el.querySelector('[data-q-remove]').addEventListener('click', () => removeFromQueue(it.id));
        el.querySelector('[data-q-retry]').addEventListener('click', () => retrySingleItem(it.id));
      } else {
        el.querySelector('.q-size').textContent = `${sizeStr}${savedNote}`;
        el.querySelector('.q-badge').innerHTML = badgeHtml;
        el.querySelector('.q-links').innerHTML = linksHtml;
        const prog = el.querySelector('progress');
        if (prog) prog.value = it.progress;
      }

      const retryBtn = el.querySelector('[data-q-retry]');
      if (retryBtn) retryBtn.classList.toggle('hidden', it.status !== 'error' && it.status !== 'cancelled');

      const copyBtn = el.querySelector('[data-q-copy]');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          const formatted = formatCopyLink(safePub, it.key, $('copyFormatSelect').value);
          const ok = await copyText(formatted);
          toast(ok ? '已复制链接' : '复制失败', ok ? 'success' : 'error');
        };
      }
      const openLink = el.querySelector('[data-q-open]');
      if (openLink) {
        openLink.onclick = (e) => {
          e.preventDefault();
          openExternalUrl(safePub);
        };
      }
    }

    function renderQueue() {
      const grid = $('previewGrid');
      if (!queue.length) {
        grid.innerHTML = '';
        return;
      }
      const existingMap = new Map();
      grid.querySelectorAll('.preview-item[data-id]').forEach((node) => {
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
      const el = document.querySelector(`.preview-item[data-id="${it.id}"]`);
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

    let uploadStartTime = 0;

    function updateOverallProgress() {
      const progEl = $('overallProgress');
      const textEl = document.querySelector('.progress-text');
      if (!queue.length) {
        progEl.value = 0;
        if (textEl) textEl.textContent = '0%';
        $('uploadStats').classList.add('hidden');
        return;
      }

      const totalBytes = queue.reduce((acc, it) => acc + Math.max(1, it.totalBytes || 0), 0);
      const loadedBytes = queue.reduce((acc, it) => {
        if (it.status === 'done') return acc + Math.max(1, it.totalBytes || 0);
        return acc + Math.min(it.totalBytes || 0, it.loadedBytes || 0);
      }, 0);

      const percent = Math.min(100, Math.floor((loadedBytes / totalBytes) * 100));
      progEl.value = percent;
      if (textEl) textEl.textContent = `${percent}%`;

      if (isUploading && uploadStartTime > 0) {
        const elapsed = (Date.now() - uploadStartTime) / 1000;
        if (elapsed > 0.3 && loadedBytes > 0) {
          const speed = loadedBytes / elapsed;
          const remaining = Math.max(0, totalBytes - loadedBytes) / Math.max(1, speed);
          $('uploadStats').classList.remove('hidden');
          $('uploadSpeedText').textContent = `速度: ${fmtBytes(speed)}/s`;
          $('uploadEtaText').textContent = remaining > 0.5 ? `预计剩余 ${fmtDuration(remaining)}` : '即将完成...';
        }
      }
    }

    function setUploadBusy(busy) {
      isUploading = busy;
      $('btnUploadAll').disabled = busy;
      $('btnChoose').disabled = busy;
      $('btnChooseFolder').disabled = busy;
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
          if (e.lengthComputable) {
            onProgress(e.loaded, e.total);
          }
        });
        xhr.onreadystatechange = () => {
          if (xhr.readyState === 4) {
            item.xhr = null;
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve();
            } else if (xhr.status === 0 && uploadCancelled) {
              reject(new Error('CANCELLED'));
            } else {
              reject(new Error(`HTTP ${xhr.status || '网络/CORS 错误'}`));
            }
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
        toast('请先在设置中配置 R2 凭证', 'warning');
        openSettingsDialog();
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

            const signRes = await adapter.signUpload(CFG, {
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
              const progEl = document.querySelector(`.preview-item[data-id="${it.id}"] progress`);
              if (progEl) progEl.value = it.progress;
              updateOverallProgress();
            });

            it.key = signRes.key;
            let resolvedUrl = safeHttpUrl(signRes.publicUrl)
              || buildPublicUrl(CFG.publicBaseOverride || serverMeta.publicBaseUrl, signRes.key);

            // In temporary mode, generate a timed download URL when selected or when no public domain is set
            if (isTempUpload) {
              const wantsPresign = tempLinkMode.startsWith('presign:');
              if (wantsPresign || !resolvedUrl) {
                const sec = wantsPresign ? (Number(tempLinkMode.split(':')[1]) || 3600) : 3600;
                try {
                  const dl = await adapter.presignGet(CFG, signRes.key, {
                    expiresIn: sec,
                    download: true,
                    filename: uploadFile.name,
                  });
                  if (dl?.url) resolvedUrl = dl.url;
                } catch {
                  // fall back to publicUrl if presign fails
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
      }

      const doneWithUrls = queue.filter((it) => it.status === 'done' && safeHttpUrl(it.publicUrl));
      $('btnCopyUploaded').classList.toggle('hidden', doneWithUrls.length === 0);

      // Auto-copy temporary links if enabled
      let autoCopied = false;
      if (isTempUpload && CFG.tempAutoCopy !== false && batchUploadedItems.length > 0 && !uploadCancelled) {
        const fmt = tempLinkMode.startsWith('presign:') ? 'url' : $('copyFormatSelect').value;
        const links = batchUploadedItems
          .filter((it) => safeHttpUrl(it.publicUrl))
          .map((it) => formatCopyLink(it.publicUrl, it.key, fmt));
        if (links.length) {
          autoCopied = await copyText(links.join('\n'));
        }
      }

      if (uploadCancelled) {
        toast(`上传已取消（已完成 ${succeeded} 个）`, 'warning');
      } else if (failed === 0 && succeeded > 0) {
        if (isTempUpload && autoCopied) {
          toast(`临时文件已上传并自动复制链接（${TEMP_TTL_LABELS[tempTtl]}后到期）`, 'success', 3200);
        } else if (isTempUpload) {
          toast(`临时文件上传完成（共 ${succeeded} 个，${TEMP_TTL_LABELS[tempTtl]}后到期）`, 'success', 3000);
        } else {
          toast(`全部 ${succeeded} 个文件上传完成`, 'success');
        }
      } else if (succeeded > 0 && failed > 0) {
        toast(`上传结束：${succeeded} 成功，${failed} 失败`, 'warning', 3600);
      } else if (failed > 0) {
        toast(`${failed} 个文件上传失败，可悬停失败标签查看原因`, 'error', 3600);
      }

      if (succeeded > 0) {
        refreshList(false);
        if (isTempUpload) refreshTempSummary();
      }
    }

    $('btnUploadAll').addEventListener('click', () => {
      const pending = queue.filter((it) => it.status === 'queued' || it.status === 'error' || it.status === 'cancelled');
      if (!pending.length) {
        toast('没有待上传的文件', 'info');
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
      toast(ok ? `已复制 ${links.length} 条上传链接` : '复制失败', ok ? 'success' : 'error');
    });

    // ---------- Object Explorer ----------

    function composePublicUrl(obj) {
      if (CFG.publicBaseOverride) {
        return buildPublicUrl(CFG.publicBaseOverride, obj.key);
      }
      if (obj.publicUrl) {
        return safeHttpUrl(obj.publicUrl);
      }
      if (serverMeta.publicBaseUrl) {
        return buildPublicUrl(serverMeta.publicBaseUrl, obj.key);
      }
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

    // ---------- Temp Explorer Banner, Cleanup & R2 Lifecycle ----------

    function updateTempBannerUI() {
      const pill = $('tempBadgePill');
      if (!tempSummary || !tempSummary.totalCount) {
        pill.classList.add('hidden');
        pill.classList.remove('warn');
      } else {
        pill.textContent = String(tempSummary.totalCount);
        pill.classList.remove('hidden');
        pill.classList.toggle('warn', tempSummary.expiredCount > 0);
      }

      if (!tempSummary) {
        $('tempSummaryText').textContent = '临时区加载中...';
        $('tempExpiredPill').classList.add('hidden');
        $('btnCleanExpired').disabled = true;
        $('btnCleanAllTemp').disabled = true;
        return;
      }

      const truncNote = tempSummary.truncated ? '+' : '';
      $('tempSummaryText').textContent = `临时区 (${tempSummary.tempPrefix})：共 ${tempSummary.totalCount}${truncNote} 个文件 · ${fmtBytes(tempSummary.totalSize)}`;

      const expPill = $('tempExpiredPill');
      if (tempSummary.expiredCount > 0) {
        expPill.textContent = `${tempSummary.expiredCount} 个已到期 (${fmtBytes(tempSummary.expiredSize)})`;
        expPill.classList.remove('hidden');
      } else {
        expPill.classList.add('hidden');
      }

      $('btnCleanExpired').disabled = tempSummary.expiredCount === 0;
      $('btnCleanAllTemp').disabled = tempSummary.totalCount === 0;
    }

    async function refreshTempSummary() {
      if (!adapter.isConfigured(CFG) || (serverMeta.authRequired && !serverMeta.authenticated)) return;
      try {
        tempSummary = await adapter.getTempSummary(CFG, getActiveTempRoot());
        updateTempBannerUI();
      } catch {
        // Ignore silent badge refresh errors
      }
    }

    function updateLifecyclePillUI() {
      const btn = $('btnOpenLifecycle');
      const txt = $('lifecycleStatusText');
      btn.classList.remove('ok', 'warn');

      if (!tempLifecycleStatus) {
        txt.textContent = '云端自动清理: 点击检测';
        return;
      }
      if (tempLifecycleStatus.permissionDenied) {
        btn.classList.add('warn');
        txt.textContent = '云端自动清理: 手动配置';
      } else if (tempLifecycleStatus.configured) {
        btn.classList.add('ok');
        txt.textContent = '云端自动清理: 已启用';
      } else {
        btn.classList.add('warn');
        txt.textContent = `云端自动清理: 未完整配置 (${tempLifecycleStatus.activeTiers?.length || 0}/3)`;
      }
    }

    async function refreshLifecycleStatus() {
      if (!adapter.isConfigured(CFG) || (serverMeta.authRequired && !serverMeta.authenticated)) return;
      try {
        tempLifecycleStatus = await adapter.getTempLifecycle(CFG, getActiveTempRoot());
        updateLifecyclePillUI();
      } catch {
        // Ignore silent status check errors
      }
    }

    function renderLifecycleDialogContent(status) {
      const root = getActiveTempRoot();
      const bucket = status?.bucket || (isDesktop ? CFG.r2Bucket : serverMeta.bucket) || '<your-bucket>';
      const specs = status?.specs || [
        { id: 'r2upload-tmp-1d', tier: '1d', prefix: `${root}/1d/`, days: 1 },
        { id: 'r2upload-tmp-7d', tier: '7d', prefix: `${root}/7d/`, days: 7 },
        { id: 'r2upload-tmp-30d', tier: '30d', prefix: `${root}/30d/`, days: 30 },
      ];
      const activeSet = new Set(status?.activeTiers || []);

      $('lifecycleRulesList').innerHTML = specs.map((s) => {
        const active = activeSet.has(s.tier);
        const badge = status?.permissionDenied
          ? '<span class="badge">状态未知（无读取权限）</span>'
          : active
            ? '<span class="badge ok">已启用</span>'
            : '<span class="badge err">未配置</span>';
        return `
          <div class="lifecycle-rule-row">
            <div>
              <div class="lifecycle-rule-prefix">${escapeHtml(s.prefix)}</div>
              <div class="field-hint">规则 ID: ${escapeHtml(s.id)} · ${s.days} 天后云端自动删除</div>
            </div>
            ${badge}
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
        $('lifecycleGuideTitle').textContent = '当前 API Token 仅具对象权限（无法通过 API 自动写入）';
        $('lifecycleGuideDesc').textContent = '这是符合最小权限原则的安全现象。您可直接在 Cloudflare Dashboard → R2 → 存储桶 → Settings → Object lifecycle rules 中按上方前缀添加规则，或运行下方 Wrangler 命令；同时可随时使用应用内「清理已到期 / 清空临时区」。';
        enableBtn.disabled = false;
        enableBtn.textContent = '重试同步';
      } else {
        guideBox.classList.toggle('hidden', Boolean(status?.configured));
        $('lifecycleGuideTitle').textContent = '备用手动配置（Wrangler CLI / Dashboard）';
        $('lifecycleGuideDesc').textContent = '除了点击下方按钮一键同步，也可以运行以下 Wrangler 命令完成配置：';
        enableBtn.disabled = false;
        enableBtn.textContent = status?.configured ? '重新同步云端规则' : '一键启用 / 同步云端规则';
      }
    }

    $('btnOpenLifecycle').addEventListener('click', async () => {
      if (!adapter.isConfigured(CFG)) {
        toast('请先配置 R2 凭证', 'warning');
        return;
      }
      renderLifecycleDialogContent(tempLifecycleStatus);
      $('lifecycleDialog').showModal();
      await refreshLifecycleStatus();
      renderLifecycleDialogContent(tempLifecycleStatus);
    });

    $('btnCopyWrangler').addEventListener('click', async () => {
      const cmd = $('wranglerCmdPre').textContent || '';
      const ok = await copyText(cmd);
      toast(ok ? '已复制 Wrangler 命令' : '复制失败', ok ? 'success' : 'error');
    });

    $('btnEnableLifecycle').addEventListener('click', async () => {
      const btn = $('btnEnableLifecycle');
      btn.disabled = true;
      btn.textContent = '正在同步...';
      try {
        const res = await adapter.ensureTempLifecycle(CFG, getActiveTempRoot());
        tempLifecycleStatus = res;
        updateLifecyclePillUI();
        renderLifecycleDialogContent(res);
        if (res.ok) {
          toast('R2 云端自动清理规则已启用并同步成功', 'success', 3200);
        } else if (res.permissionDenied) {
          toast('当前 Token 缺少 Bucket 写权限，请使用下方手动指引配置', 'warning', 4000);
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
        $('tempTierChips').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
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
        title: isAll ? `清空临时区${tierLabel}` : `清理已到期临时文件${tierLabel}`,
        message: isAll
          ? `将永久删除 ${getActiveTempRoot()}/${tempTierFilter ? tempTierFilter + '/' : ''} 下的全部临时文件（约 ${estCount} 个），不会影响任何正式文件。`
          : `将永久删除已超过有效期的临时文件（约 ${estCount} 个），未到期的临时文件将保留。`,
        okText: isAll ? '确认清空' : '清理已到期',
        danger: isAll,
      });
      if (!confirmed) return;

      try {
        const res = await adapter.cleanupTemp(CFG, {
          mode,
          tier: tempTierFilter || undefined,
          prefix: getActiveTempRoot(),
        });
        if (res.deletedCount === 0) {
          toast(isAll ? '临时区已经为空' : '当前没有已到期的临时文件', 'info');
        } else if (res.errors?.length) {
          toast(`已清理 ${res.deletedCount} 个（释放 ${fmtBytes(res.freedBytes)}），${res.errors.length} 个失败`, 'warning', 3800);
        } else {
          toast(`已清理 ${res.deletedCount} 个临时文件，释放 ${fmtBytes(res.freedBytes)}`, 'success', 3200);
        }
        selectedKeys.clear();
        await Promise.all([refreshTempSummary(), refreshList(true)]);
      } catch (err) {
        toast('清理临时文件失败：' + (err?.message || err), 'error');
      }
    }

    $('btnCleanExpired').addEventListener('click', () => runTempCleanup('expired'));
    $('btnCleanAllTemp').addEventListener('click', () => runTempCleanup('all'));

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
        $('typeFilterChips').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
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
      }
    });
    $('btnPrev').addEventListener('click', () => {
      if (tokenStack.length > 1) {
        tokenStack.pop();
        page = Math.max(1, page - 1);
        refreshList(false);
      }
    });

    $('btnUseAsUploadPrefix').addEventListener('click', () => {
      const clean = normalizePrefix(currentPrefix);
      $('prefix').value = clean;
      toast(clean ? `上传前缀已设为: ${clean}` : '上传前缀已设为根目录', 'info', 1800);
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
      const parts = [`<button type="button" class="crumb-btn ${segments.length === 0 ? 'current' : ''}" data-crumb="">根目录</button>`];

      let acc = hasLeadingSlash ? '/' : '';
      segments.forEach((seg, idx) => {
        acc += seg + '/';
        const isLast = idx === segments.length - 1;
        parts.push('<span class="crumb-sep">/</span>');
        parts.push(`<button type="button" class="crumb-btn ${isLast ? 'current' : ''}" data-crumb="${escapeHtml(acc)}">${escapeHtml(seg)}</button>`);
      });

      list.innerHTML = parts.join('');
      list.querySelectorAll('[data-crumb]').forEach((btn) => {
        btn.addEventListener('click', () => navigateToPrefix(btn.getAttribute('data-crumb') || ''));
      });
    }

    function applyFilterAndSort() {
      let arr = currentObjects.slice();
      const tempPrefixWithSlash = `${getActiveTempRoot()}/`;

      // Hide directory placeholder objects (0-byte key ending with '/') in folder view
      if (CFG.browseMode === 'folder') {
        arr = arr.filter((o) => !(o.key === currentPrefix && (o.size || 0) === 0));
      }

      // Hide temporary files from normal folder/flat views unless user explicitly searches _tmp/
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

    function renderLoadingSkeleton() {
      $('listResult').innerHTML = `
        <div class="skeleton-list">
          <div class="skeleton-row"></div>
          <div class="skeleton-row"></div>
          <div class="skeleton-row"></div>
          <div class="skeleton-row"></div>
          <div class="skeleton-row"></div>
        </div>
      `;
    }

    function updateBatchBar() {
      const count = selectedKeys.size;
      const bar = $('batchBar');
      bar.classList.toggle('hidden', count === 0);
      $('batchSummary').textContent = `已选择 ${count} 个对象`;

      const chkAll = $('chkAll');
      if (chkAll) {
        const visibleCount = filteredObjects.length;
        chkAll.checked = visibleCount > 0 && count === visibleCount;
        chkAll.indeterminate = count > 0 && count < visibleCount;
      }
    }

    function fileIconSvg(category) {
      if (category === 'image') {
        return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>';
      }
      if (category === 'video') {
        return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2"></rect></svg>';
      }
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>';
    }

    const FOLDER_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';

    function renderObjectsView() {
      const container = $('listResult');
      const tempPrefixWithSlash = `${getActiveTempRoot()}/`;
      const hideTemp = CFG.browseMode !== 'temp' && CFG.hideTempInNormal !== false && !currentPrefix.replace(/^\/+/, '').startsWith(getActiveTempRoot());
      const folders = CFG.browseMode === 'folder'
        ? currentCommonPrefixes
          .filter((p) => !hideTemp || !p.replace(/^\/+/, '').startsWith(tempPrefixWithSlash))
          .filter((p) => !quickFilterText || p.toLowerCase().includes(quickFilterText))
        : [];

      // Prune selection to visible keys
      const visibleSet = new Set(filteredObjects.map((o) => o.key));
      for (const k of Array.from(selectedKeys)) {
        if (!visibleSet.has(k)) selectedKeys.delete(k);
      }

      if (!folders.length && !filteredObjects.length) {
        container.innerHTML = `
          <div class="empty-state">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
            </svg>
            <div class="empty-state-title">没有匹配的对象</div>
            <div class="empty-state-desc">${currentPrefix || quickFilterText || typeFilter !== 'all' ? '尝试切换筛选条件或清空路径前缀' : '存储桶为空，拖入文件即可开始上传'}</div>
          </div>
        `;
        updateBatchBar();
        return;
      }

      if (CFG.viewMode === 'gallery') {
        renderGalleryView(container, folders, filteredObjects);
      } else {
        renderTableView(container, folders, filteredObjects);
      }

      bindObjectInteractions(container);
      updateBatchBar();
    }

    function renderTableView(container, folders, objects) {
      const folderRows = folders.map((prefix) => {
        const display = prefix.slice(currentPrefix.length) || prefix;
        return `
          <tr class="folder-row" data-folder-prefix="${escapeHtml(prefix)}">
            <td class="col-check"></td>
            <td>
              <div class="object-cell">
                <div class="object-thumb is-folder">${FOLDER_SVG}</div>
                <div class="object-name-wrap">
                  <div class="object-filename">${escapeHtml(display)}</div>
                  <div class="object-subpath">目录 · 点击进入</div>
                </div>
              </div>
            </td>
            <td class="col-size">-</td>
            <td class="col-date">-</td>
            <td class="col-actions">
              <button type="button" class="btn btn-sm btn-ghost" data-folder-open="${escapeHtml(prefix)}">进入</button>
            </td>
          </tr>
        `;
      }).join('');

      const objectRows = objects.map((o, idx) => {
        const pub = composePublicUrl(o);
        const cat = getFileCategory(o.key);
        const parts = o.key.split('/');
        const filename = parts.pop() || o.key;
        const dirPath = parts.join('/');
        const checked = selectedKeys.has(o.key) ? 'checked' : '';
        const tempInfo = parseTempMeta(o.key, o.lastModified);
        const expBadge = tempInfo.isTemp
          ? `<span class="exp-badge ${tempInfo.badgeClass}" style="margin-left:6px;">${escapeHtml(tempInfo.label)}</span>`
          : '';
        const thumbHtml = cat === 'image' && pub
          ? `<img src="${escapeHtml(pub)}" alt="" loading="lazy" />`
          : fileIconSvg(cat);

        return `
          <tr>
            <td class="col-check"><input type="checkbox" data-select-key="${escapeHtml(o.key)}" ${checked} /></td>
            <td>
              <div class="object-cell">
                <div class="object-thumb" data-preview-idx="${idx}" title="点击预览与详情">${thumbHtml}</div>
                <div class="object-name-wrap">
                  <div class="object-filename" data-preview-idx="${idx}" title="${escapeHtml(o.key)}">${escapeHtml(filename)}${expBadge}</div>
                  ${dirPath ? `<div class="object-subpath" title="${escapeHtml(dirPath)}">${escapeHtml(dirPath)}</div>` : ''}
                </div>
              </div>
            </td>
            <td class="col-size">${fmtBytes(o.size)}</td>
            <td class="col-date">${fmtDate(o.lastModified)}</td>
            <td class="col-actions">
              <div class="row-actions">
                <button type="button" class="btn btn-icon-sm btn-ghost" data-preview-idx="${idx}" title="预览与元数据">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                </button>
                <button type="button" class="btn btn-icon-sm btn-ghost" data-copy-idx="${idx}" title="${pub ? '复制链接' : '复制临时签名链接'}">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                </button>
                <button type="button" class="btn btn-icon-sm btn-ghost" data-download-idx="${idx}" title="下载文件">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                </button>
                ${tempInfo.isTemp ? `<button type="button" class="btn btn-icon-sm btn-ghost" style="color:var(--color-warning)" data-promote-idx="${idx}" title="转为永久文件">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>
                </button>` : ''}
                <button type="button" class="btn btn-icon-sm btn-ghost" data-rename-idx="${idx}" title="重命名">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                </button>
                <button type="button" class="btn btn-icon-sm btn-ghost" style="color:var(--color-danger)" data-del-idx="${idx}" title="删除">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th class="col-check"><input type="checkbox" id="chkAll" aria-label="全选" /></th>
              <th>名称 / 路径</th>
              <th>大小</th>
              <th>修改时间</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>${folderRows}${objectRows}</tbody>
        </table>
      `;
    }

    function renderGalleryView(container, folders, objects) {
      const folderCards = folders.map((prefix) => {
        const display = prefix.slice(currentPrefix.length) || prefix;
        return `
          <div class="gallery-card folder-card" data-folder-prefix="${escapeHtml(prefix)}">
            <div class="gallery-media" style="color:var(--cf-orange);">
              <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
            </div>
            <div class="gallery-body">
              <div class="gallery-title" title="${escapeHtml(prefix)}">${escapeHtml(display)}</div>
              <div class="gallery-meta"><span>目录</span><span>进入 →</span></div>
            </div>
          </div>
        `;
      }).join('');

      const objCards = objects.map((o, idx) => {
        const pub = composePublicUrl(o);
        const cat = getFileCategory(o.key);
        const filename = o.key.split('/').pop() || o.key;
        const checked = selectedKeys.has(o.key) ? 'checked' : '';
        const tempInfo = parseTempMeta(o.key, o.lastModified);
        const mediaHtml = cat === 'image' && pub
          ? `<img src="${escapeHtml(pub)}" alt="${escapeHtml(filename)}" loading="lazy" />`
          : `<div style="text-align:center;">${fileIconSvg(cat)}<div style="font-size:11px;margin-top:4px;font-family:var(--font-mono);">${escapeHtml(extractExt(filename).toUpperCase() || 'FILE')}</div></div>`;

        return `
          <div class="gallery-card">
            <label class="gallery-check">
              <input type="checkbox" data-select-key="${escapeHtml(o.key)}" ${checked} />
            </label>
            <div class="gallery-media" data-preview-idx="${idx}">${mediaHtml}</div>
            <div class="gallery-body">
              <div class="gallery-title" title="${escapeHtml(o.key)}">${escapeHtml(filename)}</div>
              <div class="gallery-meta">
                <span>${fmtBytes(o.size)}</span>
                ${tempInfo.isTemp ? `<span class="exp-badge ${tempInfo.badgeClass}">${escapeHtml(tempInfo.label)}</span>` : `<span>${fmtDate(o.lastModified).slice(5, 16)}</span>`}
              </div>
              <div class="gallery-actions">
                <button type="button" class="btn btn-sm btn-ghost" style="flex:1;" data-copy-idx="${idx}">复制</button>
                ${tempInfo.isTemp ? `<button type="button" class="btn btn-sm btn-ghost" style="color:var(--color-warning)" data-promote-idx="${idx}" title="转为永久">转永久</button>` : `<button type="button" class="btn btn-sm btn-ghost" data-rename-idx="${idx}" title="重命名">改名</button>`}
                <button type="button" class="btn btn-sm btn-ghost" style="color:var(--color-danger)" data-del-idx="${idx}" title="删除">删</button>
              </div>
            </div>
          </div>
        `;
      }).join('');

      container.innerHTML = `<div class="gallery-grid">${folderCards}${objCards}</div>`;
    }

    function bindObjectInteractions(scope) {
      scope.querySelectorAll('[data-folder-prefix]').forEach((el) => {
        el.addEventListener('click', () => navigateToPrefix(el.getAttribute('data-folder-prefix') || ''));
      });
      scope.querySelectorAll('[data-folder-open]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          navigateToPrefix(btn.getAttribute('data-folder-open') || '');
        });
      });

      const chkAll = $('chkAll');
      if (chkAll) {
        chkAll.addEventListener('change', () => {
          if (chkAll.checked) {
            filteredObjects.forEach((o) => selectedKeys.add(o.key));
          } else {
            selectedKeys.clear();
          }
          scope.querySelectorAll('input[data-select-key]').forEach((box) => {
            box.checked = chkAll.checked;
          });
          updateBatchBar();
        });
      }

      scope.querySelectorAll('input[data-select-key]').forEach((box) => {
        box.addEventListener('change', () => {
          const k = box.getAttribute('data-select-key');
          if (!k) return;
          if (box.checked) selectedKeys.add(k);
          else selectedKeys.delete(k);
          updateBatchBar();
        });
      });

      scope.querySelectorAll('[data-preview-idx]').forEach((el) => {
        el.addEventListener('click', () => {
          const idx = Number(el.getAttribute('data-preview-idx'));
          openPreviewModal(idx);
        });
      });

      scope.querySelectorAll('[data-copy-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const obj = filteredObjects[Number(btn.getAttribute('data-copy-idx'))];
          if (!obj) return;
          await copyObjectLink(obj);
        });
      });

      scope.querySelectorAll('[data-download-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const obj = filteredObjects[Number(btn.getAttribute('data-download-idx'))];
          if (!obj) return;
          await downloadObject(obj);
        });
      });

      scope.querySelectorAll('[data-rename-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const obj = filteredObjects[Number(btn.getAttribute('data-rename-idx'))];
          if (!obj) return;
          await renameObjectFlow(obj);
        });
      });

      scope.querySelectorAll('[data-promote-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const obj = filteredObjects[Number(btn.getAttribute('data-promote-idx'))];
          if (!obj) return;
          await promoteTempObjectFlow(obj);
        });
      });

      scope.querySelectorAll('[data-del-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const obj = filteredObjects[Number(btn.getAttribute('data-del-idx'))];
          if (!obj) return;
          await deleteSingleObjectFlow(obj);
        });
      });
    }

    async function copyObjectLink(obj, overrideFormat) {
      const fmt = overrideFormat || $('copyFormatSelect').value;
      let url = composePublicUrl(obj);
      let isTemporary = false;
      if (!url) {
        try {
          const res = await adapter.presignGet(CFG, obj.key, { expiresIn: 3600 });
          url = res.url;
          isTemporary = true;
        } catch (err) {
          toast('生成临时链接失败：' + (err?.message || err), 'error');
          return;
        }
      }
      const text = formatCopyLink(url, obj.key, fmt);
      const ok = await copyText(text);
      toast(
        ok ? (isTemporary ? '已复制 1 小时有效临时链接' : '已复制到剪贴板') : '复制失败，请检查剪贴板权限',
        ok ? 'success' : 'error'
      );
    }

    async function downloadObject(obj) {
      try {
        const res = await adapter.presignGet(CFG, obj.key, {
          expiresIn: 600,
          download: true,
          filename: obj.key.split('/').pop() || 'file',
        });
        openExternalUrl(res.url);
        toast('已开始下载', 'info', 1800);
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
        hint: `将把文件移出 ${getActiveTempRoot()}/ 目录，移出后不再受临时过期规则影响`,
      });
      if (!newKey || newKey === obj.key) return;

      const root = getActiveTempRoot();
      if (newKey.replace(/^\/+/, '').startsWith(`${root}/`)) {
        toast(`目标路径不能仍在 ${root}/ 临时目录下`, 'warning');
        return;
      }

      try {
        await adapter.renameObject(CFG, obj.key, newKey);
        toast('已转为永久文件', 'success');
        if ($('previewDialog').open) $('previewDialog').close();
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
        hint: '修改目录部分即可将文件移动到新路径（不会覆盖原同名保护）',
      });
      if (!newKey || newKey === obj.key) return;

      try {
        await adapter.renameObject(CFG, obj.key, newKey);
        toast('对象重命名成功', 'success');
        if ($('previewDialog').open) $('previewDialog').close();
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
        await adapter.deleteObject(CFG, obj.key);
        selectedKeys.delete(obj.key);
        toast('已删除对象', 'success');
        if ($('previewDialog').open) $('previewDialog').close();
        refreshList(false);
        refreshTempSummary();
      } catch (err) {
        toast('删除失败：' + (err?.message || err), 'error');
      }
    }

    // ---------- Batch Actions ----------

    $('btnClearSelection').addEventListener('click', () => {
      selectedKeys.clear();
      document.querySelectorAll('input[data-select-key]').forEach((b) => { b.checked = false; });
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
        toast('所选文件未配置公开访问域名，无法批量生成公开链接', 'warning');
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
        title: `批量${actionLabel} (${keys.length} 个对象)`,
        label: '目标目录前缀（留空表示移动到根目录）',
        initialValue: normalizePrefix(currentPrefix),
        placeholder: '例如: archive/2026',
        hint: `所选文件将保留各自文件名并${actionLabel}到该前缀下`,
        allowEmpty: true,
      });
      if (target === null) return;

      try {
        const res = await adapter.batchTransfer(CFG, action, keys, target);
        const doneCount = res.items?.length || 0;
        const skipCount = res.skipped?.length || 0;
        const errCount = res.errors?.length || 0;
        if (errCount > 0) {
          toast(`批量${actionLabel}完成：${doneCount} 成功，${skipCount} 跳过，${errCount} 失败`, 'warning', 3500);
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
        title: `确认批量删除 (${keys.length} 个文件)`,
        message: '此操作不可撤销，将永久删除以下 R2 对象：',
        items: keys,
        okText: `删除 ${keys.length} 个文件`,
        danger: true,
      });
      if (!confirmed) return;

      try {
        const res = await adapter.deleteObjects(CFG, keys);
        const errCount = res.errors?.length || 0;
        if (errCount > 0) {
          toast(`已删除 ${res.count || 0} 个，${errCount} 个失败`, 'warning', 3500);
        } else {
          toast(`批量删除成功（共 ${res.count || keys.length} 个）`, 'success');
        }
        selectedKeys.clear();
        refreshList(false);
        refreshTempSummary();
      } catch (err) {
        toast('批量删除失败：' + (err?.message || err), 'error');
      }
    });

    // ---------- Refresh List ----------

    async function refreshList(reset) {
      if (isListing) return;
      if (!adapter.isConfigured(CFG)) {
        $('listResult').innerHTML = `
          <div class="empty-state">
            <div class="empty-state-title">尚未配置 R2 凭证</div>
            <div class="empty-state-desc">可手动填写 R2 凭证，或一键导入其他设备导出的配置文件 / 迁移码</div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center; margin-top:4px;">
              <button type="button" class="btn btn-primary btn-sm" id="btnEmptyOpenSettings">前往设置</button>
              <button type="button" class="btn btn-sm" id="btnEmptyImportConfig">导入已有配置</button>
            </div>
          </div>
        `;
        $('btnEmptyOpenSettings')?.addEventListener('click', openSettingsDialog);
        $('btnEmptyImportConfig')?.addEventListener('click', () => openMigrateDialog('import'));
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
        const res = await adapter.listObjects(CFG, {
          prefix: currentPrefix,
          maxKeys: CFG.pageSize || 100,
          continuationToken: token || undefined,
          delimiter,
        });

        if (res.publicBaseUrl) {
          serverMeta.publicBaseUrl = res.publicBaseUrl;
        }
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
        const isAuthErr = err?.status === 401;
        $('listResult').innerHTML = `
          <div class="empty-state">
            <div class="empty-state-title" style="color:var(--color-danger);">${isAuthErr ? '需要访问令牌' : '加载对象列表失败'}</div>
            <div class="empty-state-desc">${escapeHtml(err?.message || String(err))}</div>
            ${isAuthErr ? '<button type="button" class="btn btn-primary btn-sm" id="btnAuthRetry">去填写令牌</button>' : ''}
          </div>
        `;
        $('btnAuthRetry')?.addEventListener('click', openSettingsDialog);
      } finally {
        isListing = false;
        $('refreshIcon')?.classList.remove('spinning');
      }
    }

    // ---------- Preview & Metadata Inspector ----------

    async function openPreviewModal(index) {
      if (index < 0 || index >= filteredObjects.length) return;
      activePreviewIndex = index;
      const obj = filteredObjects[index];
      activePreviewObj = obj;

      const dlg = $('previewDialog');
      const tempInfo = parseTempMeta(obj.key, obj.lastModified);
      $('previewTitle').textContent = obj.key.split('/').pop() || obj.key;
      $('btnPreviewPromote').classList.toggle('hidden', !tempInfo.isTemp);
      const stage = $('previewStage');
      const metaKv = $('previewMetaKv');

      stage.innerHTML = '<span class="field-hint">正在加载预览...</span>';
      const tempRowHtml = tempInfo.isTemp
        ? `<span class="meta-k">临时状态</span><span class="meta-v"><span class="exp-badge ${tempInfo.badgeClass}">${escapeHtml(tempInfo.label)}</span>${tempInfo.tier ? ` (${escapeHtml(TEMP_TTL_LABELS[tempInfo.tier])}档位)` : ''}</span>`
        : '';
      metaKv.innerHTML = `
        <span class="meta-k">完整路径</span><span class="meta-v">${escapeHtml(obj.key)}</span>
        ${tempRowHtml}
        <span class="meta-k">文件大小</span><span class="meta-v">${fmtBytes(obj.size)} (${obj.size} B)</span>
        <span class="meta-k">修改时间</span><span class="meta-v">${fmtDate(obj.lastModified)}</span>
        <span class="meta-k">ETag</span><span class="meta-v">${escapeHtml(obj.eTag || '-')}</span>
        <span class="meta-k">元数据</span><span class="meta-v">正在读取 Head...</span>
      `;

      if (!dlg.open) dlg.showModal();

      // Determine playable/viewable URL (public or presigned)
      let previewUrl = composePublicUrl(obj);
      if (!previewUrl) {
        try {
          const p = await adapter.presignGet(CFG, obj.key, { expiresIn: 900 });
          previewUrl = p.url;
        } catch {
          previewUrl = '';
        }
      }

      const ext = extractExt(obj.key);
      let mediaHtml = '';
      if (!previewUrl) {
        mediaHtml = '<div class="empty-state-desc">无法生成预览链接</div>';
      } else if (IMAGE_EXTS.has(ext)) {
        mediaHtml = `<img src="${escapeHtml(previewUrl)}" alt="${escapeHtml(obj.key)}" />`;
      } else if (VIDEO_EXTS.has(ext)) {
        mediaHtml = `<video src="${escapeHtml(previewUrl)}" controls preload="metadata"></video>`;
      } else if (AUDIO_EXTS.has(ext)) {
        mediaHtml = `<audio src="${escapeHtml(previewUrl)}" controls></audio>`;
      } else if (ext === 'pdf') {
        mediaHtml = `<iframe src="${escapeHtml(previewUrl)}" title="PDF 预览"></iframe>`;
      } else if (TEXT_EXTS.has(ext) && (obj.size || 0) <= 512 * 1024) {
        try {
          const resp = await fetch(previewUrl);
          if (resp.ok) {
            const text = await resp.text();
            mediaHtml = `<pre>${escapeHtml(text.slice(0, 60000))}</pre>`;
          } else {
            mediaHtml = '<div class="empty-state-desc">文本加载失败，可直接点击下载</div>';
          }
        } catch {
          mediaHtml = '<div class="empty-state-desc">受跨域策略限制无法读取文本内容，请直接打开或下载</div>';
        }
      } else {
        mediaHtml = `<div class="empty-state" style="padding:20px;">${fileIconSvg(getFileCategory(obj.key))}<div class="empty-state-title">${escapeHtml(ext.toUpperCase() || 'BINARY')}</div><div class="empty-state-desc">该类型不支持内联预览，可点击右侧下载或浏览器打开</div></div>`;
      }

      const prevBtn = index > 0 ? '<button type="button" class="preview-nav-btn prev" id="btnPreviewPrev" title="上一个">‹</button>' : '';
      const nextBtn = index < filteredObjects.length - 1 ? '<button type="button" class="preview-nav-btn next" id="btnPreviewNext" title="下一个">›</button>' : '';
      stage.innerHTML = `${prevBtn}${mediaHtml}${nextBtn}`;
      $('btnPreviewPrev')?.addEventListener('click', () => openPreviewModal(index - 1));
      $('btnPreviewNext')?.addEventListener('click', () => openPreviewModal(index + 1));

      // Fetch live HEAD metadata
      try {
        const h = await adapter.headObject(CFG, obj.key);
        if (activePreviewObj?.key !== obj.key) return;
        const customMeta = h.metadata && Object.keys(h.metadata).length
          ? JSON.stringify(h.metadata)
          : '无';
        metaKv.innerHTML = `
          <span class="meta-k">完整路径</span><span class="meta-v">${escapeHtml(obj.key)}</span>
          ${tempRowHtml}
          <span class="meta-k">文件大小</span><span class="meta-v">${fmtBytes(h.contentLength ?? obj.size)}</span>
          <span class="meta-k">MIME 类型</span><span class="meta-v">${escapeHtml(h.contentType || '-')}</span>
          <span class="meta-k">缓存策略</span><span class="meta-v">${escapeHtml(h.cacheControl || '-')}</span>
          <span class="meta-k">ETag</span><span class="meta-v">${escapeHtml(h.eTag || obj.eTag || '-')}</span>
          <span class="meta-k">修改时间</span><span class="meta-v">${fmtDate(h.lastModified || obj.lastModified)}</span>
          <span class="meta-k">自定义元数据</span><span class="meta-v">${escapeHtml(customMeta)}</span>
        `;
      } catch (err) {
        if (activePreviewObj?.key !== obj.key) return;
        metaKv.innerHTML += `<span class="meta-k">Head 错误</span><span class="meta-v" style="color:var(--color-danger)">${escapeHtml(err?.message || '读取失败')}</span>`;
      }
    }

    $('btnPreviewCopyUrl').addEventListener('click', () => activePreviewObj && copyObjectLink(activePreviewObj, 'url'));
    $('btnPreviewCopyMd').addEventListener('click', () => activePreviewObj && copyObjectLink(activePreviewObj, 'markdown'));
    $('btnPreviewDownload').addEventListener('click', () => activePreviewObj && downloadObject(activePreviewObj));
    $('btnPreviewOpen').addEventListener('click', async () => {
      if (!activePreviewObj) return;
      let url = composePublicUrl(activePreviewObj);
      if (!url) {
        try {
          const res = await adapter.presignGet(CFG, activePreviewObj.key, { expiresIn: 3600 });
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
        const res = await adapter.presignGet(CFG, activePreviewObj.key, { expiresIn: ttl });
        const ok = await copyText(res.url);
        toast(ok ? '已生成并复制临时签名链接' : '生成成功，但剪贴板复制失败', ok ? 'success' : 'warning');
      } catch (err) {
        toast('生成临时链接失败：' + (err?.message || err), 'error');
      }
    });

    $('btnPreviewPromote').addEventListener('click', () => activePreviewObj && promoteTempObjectFlow(activePreviewObj));
    $('btnPreviewRename').addEventListener('click', () => activePreviewObj && renameObjectFlow(activePreviewObj));
    $('btnPreviewDelete').addEventListener('click', () => activePreviewObj && deleteSingleObjectFlow(activePreviewObj));

    document.addEventListener('keydown', (e) => {
      if (!$('previewDialog').open) return;
      if (e.key === 'ArrowLeft' && activePreviewIndex > 0) {
        openPreviewModal(activePreviewIndex - 1);
      } else if (e.key === 'ArrowRight' && activePreviewIndex < filteredObjects.length - 1) {
        openPreviewModal(activePreviewIndex + 1);
      }
    });

    // External link interceptor for Tauri opener / shell
    document.querySelectorAll('[data-external-link]').forEach((a) => {
      a.addEventListener('click', (e) => {
        if (window.__TAURI__?.opener?.openUrl || window.__TAURI__?.shell?.open) {
          e.preventDefault();
          openExternalUrl(a.href);
        }
      });
    });

    // ---------- Mobile Pane Switcher & Android Runtime Adaptations ----------

    function setMobilePane(pane) {
      const target = pane === 'objects' ? 'objects' : 'upload';
      const grid = $('mainGrid');
      if (grid) grid.setAttribute('data-mobile-active', target);
      $('mobileTabUpload')?.classList.toggle('active', target === 'upload');
      $('mobileTabUpload')?.setAttribute('aria-selected', String(target === 'upload'));
      $('mobileTabObjects')?.classList.toggle('active', target === 'objects');
      $('mobileTabObjects')?.setAttribute('aria-selected', String(target === 'objects'));
    }

    $('mobileTabUpload')?.addEventListener('click', () => setMobilePane('upload'));
    $('mobileTabObjects')?.addEventListener('click', () => setMobilePane('objects'));

    function applyAndroidAdaptations() {
      document.documentElement.classList.add('platform-android');
      const uploadSubtitle = document.querySelector('.card-upload .card-subtitle');
      if (uploadSubtitle) uploadSubtitle.textContent = '点选手机相册或文件快速上传到 R2';
      const dropText = document.querySelector('.drop-text');
      if (dropText) dropText.textContent = '点击选择要上传的文件或图片';
      const dropHint = document.querySelector('.drop-hint');
      if (dropHint) dropHint.classList.add('hidden');
      // Android WebView file picker does not reliably support webkitdirectory folder selection
      $('btnChooseFolder')?.classList.add('hidden');
    }

    if (/android/i.test(navigator.userAgent || '')) {
      applyAndroidAdaptations();
    } else if (typeof window.__TAURI__?.core?.invoke === 'function') {
      window.__TAURI__.core.invoke('get_runtime_platform')
        .then((platform) => {
          if (platform === 'android') applyAndroidAdaptations();
        })
        .catch(() => { /* ignore */ });
    }

    // ---------- Boot ----------

    adapter.init(CFG);
    applyFormDefaults(true);
    updateTempUploadUI();
    updateExplorerModeUI();
    renderProfileQuickSelect();
    updateTabBadges();
    updateBucketBadge(isDesktop ? CFG.r2Bucket : '');

    (async () => {
      await checkHealth();
      if (adapter.isConfigured(CFG) && (!serverMeta.authRequired || serverMeta.authenticated)) {
        refreshList(true);
        refreshTempSummary();
        refreshLifecycleStatus();
      } else if (!adapter.isConfigured(CFG)) {
        if (window.innerWidth <= 768) {
          setMobilePane('objects');
        }
        refreshList(true);
      }
    })();
  };
})();
