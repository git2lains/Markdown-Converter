import { getWebDAVConfig, isWebDAVReady, onWebDAVConfigChange } from '../services/webdav-store';
import type { ExtractedAsset, LLMFormatOptions } from '../types/index';
import {
  copyToClipboard,
  downloadBlob,
  replaceFileExtension,
  sanitizeHtmlForPreview,
  showToast,
  wireDropzone,
} from '../utils/download';
import { estimateTokens, formatForLLM } from '../utils/llm';

export interface ToMdWorkspaceConfig {
  title: string;
  subtitle: string;
  accept: string;
  dropLabel: string;
  dropHint: string;
  multiple?: boolean;
  renderOptionsHtml?: () => string;
  onOptionsMounted?: (optionsEl: HTMLElement) => void;
  onConvertFiles: (
    files: File[],
    helpers: { setStatus: (msg: string, kind?: 'info' | 'ok' | 'warn' | 'error') => void },
  ) => Promise<{
    rawMarkdown: string;
    sourceName: string;
    assets?: ExtractedAsset[];
    warnings?: string[];
  }>;
}

export function createToMdWorkspace(
  container: HTMLElement,
  cfg: ToMdWorkspaceConfig,
): { handleFiles: (files: File[]) => Promise<void> } {
  let rawMarkdown = '';
  let currentSourceName = 'converted.md';
  let currentAssets: ExtractedAsset[] = [];
  let previewMode = false;

  const llmOpts: LLMFormatOptions = {
    wrapXmlTag: false,
    addFrontmatter: false,
    compactWhitespace: true,
  };

  container.innerHTML = `
    <div class="workspace-header">
      <div>
        <h2>${cfg.title}</h2>
        <p class="workspace-subtitle">${cfg.subtitle}</p>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-sm" data-action="insert-webdav-asset">上传图片/文件插入 URL</button>
        <input type="file" data-role="extra-asset-input" style="display:none;" multiple />
      </div>
    </div>

    <div class="panel">
      <div class="dropzone" data-role="dropzone">
        <div class="dropzone-title">${cfg.dropLabel}</div>
        <div class="dropzone-sub">${cfg.dropHint}</div>
      </div>
      <input type="file" data-role="file-input" accept="${cfg.accept}" ${cfg.multiple ? 'multiple' : ''} style="display:none;" />
      <div data-role="module-options"></div>
      <div data-role="status" class="status-banner" style="display:none;"></div>
    </div>

    <div class="panel" style="margin-top: 16px;">
      <div class="toolbar">
        <div class="toolbar-group">
          <label class="field-inline">
            <input type="checkbox" data-llm="compactWhitespace" checked />
            <span>压缩多余空行</span>
          </label>
          <label class="field-inline">
            <input type="checkbox" data-llm="addFrontmatter" />
            <span>YAML 元信息</span>
          </label>
          <label class="field-inline">
            <input type="checkbox" data-llm="wrapXmlTag" />
            <span>&lt;document&gt; 标签包裹（LLM推荐）</span>
          </label>
        </div>

        <div class="toolbar-group">
          <button type="button" class="btn btn-sm" data-action="toggle-preview">切换预览</button>
          <button type="button" class="btn btn-sm" data-action="copy-md">复制 Markdown</button>
          <button type="button" class="btn btn-sm btn-primary" data-action="download-md">下载 .md</button>
        </div>
      </div>

      <div class="metrics-bar" data-role="metrics">约 0 Tokens · 0 字符 · 0 行</div>

      <textarea
        class="textarea"
        data-role="output-editor"
        placeholder="转换后的 Markdown 将显示在这里，可直接编辑并复制给 LLM..."
      ></textarea>
      <div class="md-preview" data-role="preview-box" style="display:none;"></div>

      <div class="assets-panel" data-role="assets-panel" style="display:none;">
        <div class="toolbar">
          <strong style="font-size:0.9rem;">提取的图片与嵌入附件（<span data-role="assets-count">0</span>）</strong>
          <button type="button" class="btn btn-sm" data-action="upload-all-webdav" style="display:none;">
            一键补传至 WebDAV 并替换链接
          </button>
        </div>
        <div class="asset-list" data-role="asset-list"></div>
      </div>
    </div>
  `;

  const dropzone = container.querySelector('[data-role="dropzone"]') as HTMLElement;
  const fileInput = container.querySelector('[data-role="file-input"]') as HTMLInputElement;
  const optionsEl = container.querySelector('[data-role="module-options"]') as HTMLElement;
  const statusEl = container.querySelector('[data-role="status"]') as HTMLElement;
  const metricsEl = container.querySelector('[data-role="metrics"]') as HTMLElement;
  const editor = container.querySelector('[data-role="output-editor"]') as HTMLTextAreaElement;
  const previewBox = container.querySelector('[data-role="preview-box"]') as HTMLElement;
  const assetsPanel = container.querySelector('[data-role="assets-panel"]') as HTMLElement;
  const assetsCountEl = container.querySelector('[data-role="assets-count"]') as HTMLElement;
  const assetListEl = container.querySelector('[data-role="asset-list"]') as HTMLElement;
  const uploadAllBtn = container.querySelector('[data-action="upload-all-webdav"]') as HTMLButtonElement;
  const extraAssetInput = container.querySelector('[data-role="extra-asset-input"]') as HTMLInputElement;

  if (cfg.renderOptionsHtml) {
    optionsEl.innerHTML = cfg.renderOptionsHtml();
    cfg.onOptionsMounted?.(optionsEl);
  }

  const setStatus = (msg: string, kind: 'info' | 'ok' | 'warn' | 'error' = 'info') => {
    if (!msg) {
      statusEl.style.display = 'none';
      return;
    }
    statusEl.style.display = 'block';
    statusEl.className = kind === 'info' ? 'status-banner' : `status-banner ${kind}`;
    statusEl.textContent = msg;
  };

  const updateMetrics = () => {
    const m = estimateTokens(editor.value);
    metricsEl.textContent = `约 ${m.estimatedTokens.toLocaleString()} Tokens · ${m.chars.toLocaleString()} 字符 · ${m.lines.toLocaleString()} 行`;
  };

  const renderPreviewIfActive = async () => {
    if (!previewMode) return;
    const { marked } = await import('marked');
    const rendered = await marked.parse(editor.value, { gfm: true, breaks: true });
    previewBox.innerHTML = sanitizeHtmlForPreview(rendered);
  };

  const applyFormattedOutput = () => {
    editor.value = rawMarkdown
      ? formatForLLM(rawMarkdown, currentSourceName, llmOpts)
      : '';
    updateMetrics();
    void renderPreviewIfActive();
  };

  const renderAssets = () => {
    if (currentAssets.length === 0) {
      assetsPanel.style.display = 'none';
      return;
    }
    assetsPanel.style.display = 'block';
    assetsCountEl.textContent = String(currentAssets.length);
    const hasPendingUpload = currentAssets.some((a) => !a.uploadedUrl);
    uploadAllBtn.style.display = hasPendingUpload ? 'inline-flex' : 'none';

    assetListEl.innerHTML = '';
    for (const asset of currentAssets) {
      const card = document.createElement('div');
      card.className = 'asset-card';

      const nameEl = document.createElement('div');
      nameEl.className = 'asset-name';
      nameEl.textContent = `${asset.kind === 'image' ? '🖼' : '📎'} ${asset.filename}`;
      card.appendChild(nameEl);

      const urlEl = document.createElement('div');
      urlEl.className = 'asset-url';
      if (asset.uploadedUrl) {
        urlEl.textContent = `已上传: ${asset.uploadedUrl}`;
      } else if (asset.error) {
        urlEl.textContent = `上传失败: ${asset.error}`;
      } else {
        urlEl.textContent = `本地占位: ${asset.placeholderPath || asset.filename}`;
      }
      card.appendChild(urlEl);

      const actions = document.createElement('div');
      actions.className = 'toolbar-group';

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn-sm';
      dlBtn.textContent = '下载';
      dlBtn.addEventListener('click', () => downloadBlob(asset.data, asset.filename, asset.mimeType));
      actions.appendChild(dlBtn);

      if (asset.uploadedUrl) {
        const cpBtn = document.createElement('button');
        cpBtn.type = 'button';
        cpBtn.className = 'btn btn-sm';
        cpBtn.textContent = '复制 URL';
        cpBtn.addEventListener('click', async () => {
          await copyToClipboard(asset.uploadedUrl!);
          showToast('已复制资源 URL', 'ok');
        });
        actions.appendChild(cpBtn);
      }

      card.appendChild(actions);
      assetListEl.appendChild(card);
    }
  };

  const handleFiles = async (files: File[]) => {
    try {
      setStatus('正在处理文件...', 'info');
      const res = await cfg.onConvertFiles(files, { setStatus });
      rawMarkdown = res.rawMarkdown;
      currentSourceName = res.sourceName;
      currentAssets = res.assets ?? [];
      applyFormattedOutput();
      renderAssets();
      if (res.warnings && res.warnings.length > 0) {
        setStatus(`转换完成（含 ${res.warnings.length} 条提示）：${res.warnings[0]}`, 'warn');
      } else {
        setStatus(`转换完成：${res.sourceName}`, 'ok');
      }
    } catch (err) {
      setStatus(`转换失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  wireDropzone(dropzone, fileInput, (files) => void handleFiles(files));

  container.querySelectorAll<HTMLInputElement>('[data-llm]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const key = checkbox.dataset.llm as keyof LLMFormatOptions;
      llmOpts[key] = checkbox.checked;
      applyFormattedOutput();
    });
  });

  editor.addEventListener('input', () => {
    rawMarkdown = editor.value;
    updateMetrics();
  });

  const toggleBtn = container.querySelector('[data-action="toggle-preview"]') as HTMLButtonElement;
  toggleBtn.addEventListener('click', async () => {
    previewMode = !previewMode;
    editor.style.display = previewMode ? 'none' : 'block';
    previewBox.style.display = previewMode ? 'block' : 'none';
    toggleBtn.textContent = previewMode ? '返回源码编辑' : '切换预览';
    if (previewMode) {
      await renderPreviewIfActive();
    }
  });

  container.querySelector('[data-action="copy-md"]')?.addEventListener('click', async () => {
    if (!editor.value) {
      showToast('暂无可复制的 Markdown 内容', 'error');
      return;
    }
    const ok = await copyToClipboard(editor.value);
    showToast(ok ? '已复制 Markdown 到剪贴板' : '复制失败', ok ? 'ok' : 'error');
  });

  container.querySelector('[data-action="download-md"]')?.addEventListener('click', () => {
    if (!editor.value) {
      showToast('暂无可下载的 Markdown 内容', 'error');
      return;
    }
    downloadBlob(editor.value, replaceFileExtension(currentSourceName, '.md'), 'text/markdown;charset=utf-8');
  });

  uploadAllBtn.addEventListener('click', async () => {
    const webdavCfg = getWebDAVConfig();
    if (!isWebDAVReady(webdavCfg)) {
      showToast('请先点击右上角配置并启用 WebDAV', 'error');
      return;
    }
    uploadAllBtn.disabled = true;
    try {
      const { uploadAssetToWebDAV } = await import('../services/webdav');
      const dirCache = new Set<string>();
      for (const asset of currentAssets) {
        if (asset.uploadedUrl) continue;
        setStatus(`正在上传 ${asset.filename} 至 WebDAV...`, 'info');
        const uploaded = await uploadAssetToWebDAV(webdavCfg, asset, dirCache);
        asset.uploadedUrl = uploaded.publicUrl;
        asset.error = undefined;
        if (asset.placeholderPath) {
          rawMarkdown = rawMarkdown.split(asset.placeholderPath).join(uploaded.publicUrl);
        }
      }
      applyFormattedOutput();
      renderAssets();
      setStatus('所有资源已补传至 WebDAV 并替换 Markdown 链接', 'ok');
      showToast('WebDAV 补传成功', 'ok');
    } catch (err) {
      setStatus(`补传失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      uploadAllBtn.disabled = false;
    }
  });

  const insertAtCursor = (snippet: string) => {
    const start = editor.selectionStart ?? editor.value.length;
    const end = editor.selectionEnd ?? editor.value.length;
    const before = editor.value.slice(0, start);
    const after = editor.value.slice(end);
    editor.value = `${before}${snippet}${after}`;
    rawMarkdown = editor.value;
    updateMetrics();
  };

  container.querySelector('[data-action="insert-webdav-asset"]')?.addEventListener('click', () => {
    if (!isWebDAVReady(getWebDAVConfig())) {
      showToast('请先在右上角配置并启用 WebDAV', 'error');
      return;
    }
    extraAssetInput.click();
  });

  extraAssetInput.addEventListener('change', async () => {
    const files = Array.from(extraAssetInput.files ?? []);
    extraAssetInput.value = '';
    if (files.length === 0) return;
    const webdavCfg = getWebDAVConfig();
    try {
      const { uploadAssetToWebDAV } = await import('../services/webdav');
      const dirCache = new Set<string>();
      const snippets: string[] = [];
      for (const f of files) {
        setStatus(`正在上传 ${f.name} 到 WebDAV...`, 'info');
        const bytes = new Uint8Array(await f.arrayBuffer());
        const uploaded = await uploadAssetToWebDAV(
          webdavCfg,
          { filename: f.name, mimeType: f.type || 'application/octet-stream', data: bytes },
          dirCache,
        );
        const isImg = f.type.startsWith('image/');
        snippets.push(isImg ? `![${f.name}](${uploaded.publicUrl})` : `[${f.name}](${uploaded.publicUrl})`);
      }
      insertAtCursor(`\n${snippets.join('\n')}\n`);
      setStatus(`已上传 ${files.length} 个资源并插入 Markdown 链接`, 'ok');
    } catch (err) {
      setStatus(`上传失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  });

  onWebDAVConfigChange(() => renderAssets());

  return { handleFiles };
}
