// R2 Upload Console - Standalone Tauri Desktop Direct-R2 Adapter
(function () {
  'use strict';

  function getClient() {
    if (!window.R2Client) {
      throw new Error('R2 客户端模块未加载，请重新构建 r2-bundle.js');
    }
    return window.R2Client;
  }

  const standaloneAdapter = {
    mode: 'desktop',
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
        return { ok: false, label: '未配置', error: '请先在设置中填写 R2 凭证' };
      }
      const res = await getClient().checkHealth();
      return {
        ok: Boolean(res.ok),
        label: res.ok ? '正常' : (res.corsHint ? 'CORS / 网络错误' : '连接异常'),
        error: res.error,
        corsHint: res.corsHint,
        bucket: cfg.r2Bucket,
        publicBaseUrl: cfg.publicBaseOverride || '',
      };
    },
    signUpload(_cfg, params) {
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
    listObjects(_cfg, params) {
      return getClient().listObjects(params);
    },
    deleteObject(_cfg, key) {
      return getClient().deleteObject(key);
    },
    deleteObjects(_cfg, keys) {
      return getClient().deleteObjects(keys);
    },
    renameObject(_cfg, oldKey, newKey) {
      return getClient().renameObject(oldKey, newKey);
    },
    batchTransfer(_cfg, action, keys, targetPrefix) {
      return getClient().batchMoveOrCopy(action, keys, targetPrefix);
    },
    headObject(_cfg, key) {
      return getClient().headObject(key);
    },
    presignGet(_cfg, key, options = {}) {
      return getClient().createDownloadUrl(key, options);
    },
    getTempSummary(_cfg, prefix) {
      return getClient().getTempSummary(prefix);
    },
    cleanupTemp(_cfg, params) {
      return getClient().cleanupTempObjects({
        mode: params?.mode || 'expired',
        tier: params?.tier,
        tempRoot: params?.prefix,
      });
    },
    getTempLifecycle(_cfg, prefix) {
      return getClient().getTempLifecycleStatus(prefix);
    },
    ensureTempLifecycle(_cfg, prefix) {
      return getClient().ensureTempLifecycleRules(prefix);
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => window.initR2App(standaloneAdapter));
  } else {
    window.initR2App(standaloneAdapter);
  }
})();
