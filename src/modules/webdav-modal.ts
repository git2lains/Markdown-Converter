import { testWebDAVConnection } from '../services/webdav';
import {
  clearWebDAVConfig,
  getWebDAVConfig,
  saveWebDAVConfig,
} from '../services/webdav-store';
import type { WebDAVConfig } from '../types/index';
import { showToast } from '../utils/download';

export function openWebDAVModal(): void {
  const existing = document.getElementById('webdav-modal-backdrop');
  if (existing) existing.remove();

  const current = getWebDAVConfig();
  const backdrop = document.createElement('div');
  backdrop.id = 'webdav-modal-backdrop';
  backdrop.className = 'modal-backdrop';

  backdrop.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="webdav-modal-title">
      <div class="modal-header">
        <h3 id="webdav-modal-title">WebDAV 配置</h3>
        <button type="button" class="btn btn-sm btn-ghost" data-action="close">✕</button>
      </div>

      <form class="form-stack" id="webdav-form">
        <label class="field-inline">
          <input type="checkbox" name="enabled" ${current.enabled ? 'checked' : ''} />
          <span>启用 WebDAV</span>
        </label>

        <label class="field">
          <span>服务器地址</span>
          <input
            class="input input-full"
            name="serverUrl"
            type="url"
            placeholder="https://dav.jianguoyun.com/dav/assets"
            value="${escapeAttr(current.serverUrl)}"
          />
        </label>

        <div class="form-row-2">
          <label class="field">
            <span>用户名</span>
            <input class="input input-full" name="username" type="text" autocomplete="username" value="${escapeAttr(current.username)}" />
          </label>
          <label class="field">
            <span>密码</span>
            <input class="input input-full" name="password" type="password" autocomplete="current-password" value="${escapeAttr(current.password)}" />
          </label>
        </div>

        <div class="form-row-2">
          <label class="field">
            <span>上传目录</span>
            <input class="input input-full" name="uploadSubdir" type="text" placeholder="markdown-assets/{date}" value="${escapeAttr(current.uploadSubdir)}" />
          </label>
          <label class="field">
            <span>公开 URL 前缀（可选）</span>
            <input
              class="input input-full"
              name="publicBaseUrl"
              type="url"
              placeholder="默认同服务器地址"
              value="${escapeAttr(current.publicBaseUrl)}"
            />
          </label>
        </div>

        <div class="toolbar-group">
          <label class="field-inline">
            <input type="checkbox" name="useProxy" ${current.useProxy ? 'checked' : ''} />
            <span>使用同源代理（解决 CORS）</span>
          </label>
          <label class="field-inline">
            <input type="checkbox" name="rememberInBrowser" ${current.rememberInBrowser ? 'checked' : ''} />
            <span>记住配置</span>
          </label>
        </div>

        <div id="webdav-test-status" class="status-banner" style="display:none;"></div>

        <div class="modal-footer">
          <button type="button" class="btn btn-danger btn-sm" data-action="clear">清除</button>
          <button type="button" class="btn btn-sm" data-action="test">测试</button>
          <button type="button" class="btn btn-sm" data-action="close">取消</button>
          <button type="submit" class="btn btn-sm btn-primary">保存</button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(backdrop);

  const form = backdrop.querySelector('#webdav-form') as HTMLFormElement;
  const statusEl = backdrop.querySelector('#webdav-test-status') as HTMLDivElement;

  const readForm = (): WebDAVConfig => {
    const fd = new FormData(form);
    return {
      enabled: fd.get('enabled') === 'on',
      serverUrl: String(fd.get('serverUrl') ?? '').trim(),
      username: String(fd.get('username') ?? '').trim(),
      password: String(fd.get('password') ?? ''),
      uploadSubdir: String(fd.get('uploadSubdir') ?? '').trim(),
      publicBaseUrl: String(fd.get('publicBaseUrl') ?? '').trim(),
      useProxy: fd.get('useProxy') === 'on',
      rememberInBrowser: fd.get('rememberInBrowser') === 'on',
    };
  };

  const close = () => backdrop.remove();

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  backdrop.querySelectorAll('[data-action="close"]').forEach((btn) => {
    btn.addEventListener('click', close);
  });

  backdrop.querySelector('[data-action="clear"]')?.addEventListener('click', () => {
    clearWebDAVConfig();
    showToast('已清除配置', 'info');
    close();
  });

  backdrop.querySelector('[data-action="test"]')?.addEventListener('click', async () => {
    const cfg = readForm();
    statusEl.style.display = 'block';
    statusEl.className = 'status-banner';
    statusEl.textContent = '测试中...';
    const result = await testWebDAVConnection(cfg);
    statusEl.className = `status-banner ${result.ok ? 'ok' : 'error'}`;
    statusEl.textContent = result.message;
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const cfg = readForm();
    if (cfg.enabled && !cfg.serverUrl) {
      statusEl.style.display = 'block';
      statusEl.className = 'status-banner error';
      statusEl.textContent = '请填写服务器地址';
      return;
    }
    saveWebDAVConfig(cfg);
    showToast('已保存', 'ok');
    close();
  });
}

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
