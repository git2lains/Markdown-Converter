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
  accept: string;
  dropLabel: string;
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
    <div class="workspace-card">
      <div class="dropzone dropzone-compact" data-role="dropzone">${cfg.dropLabel}</div>
      <input type="file" data-role="file-input" accept="${cfg.accept}" ${cfg.multiple ? 'multiple' : ''} style="display:none;" />
      <div data-role="module-options"></div>
      <div data-role="status" class="status-banner" style="display:none;"></div>

      <div class="editor-bar">
        <div class="toolbar-group">
          <span class="meta-text" data-role="metrics">0 Tokens</span>
          <label class="field-inline">
            <input type="checkbox" data-llm="compactWhitespace" checked />
            <span>精简空行</span>
          </label>
          <label class="field-inline">
            <input type="checkbox" data-llm="wrapXmlTag" />
            <span>&lt;document&gt;</span>
          </label>
          <label class="field-inline">
            <input type="checkbox" data-llm="addFrontmatter" />
            <span>YAML</span>
          </label>
        </div>

        <div class="toolbar-group">
          <button type="button" class="btn btn-sm" data-action="insert-webdav-asset">上传插图</button>
          <input type="file" data-role="extra-asset-input" style="display:none;" multiple />
          <button type="button" class="btn btn-sm" data-action="toggle-preview">预览</button>
          <button type="button" class="btn btn-sm" data-action="copy-md">复制</button>
          <button type="button" class="btn btn-sm btn-primary" data-action="download-md">下载 .md</button>
        </div>
      </div>

      <textarea
        class="textarea"
        data-role="output-editor"
        placeholder="转换结果..."
      ></textarea>
      <div class="md-preview" data-role="preview-box" style="display:none;"></div>

      <div class="assets-strip" data-role="assets-panel" style="display:none;">
        <div class="editor-bar">
          <span class="meta-text">附件 (<span data-role="assets-count">0</span>)</span>
          <button type="button" class="btn btn-sm" data-action="upload-all-webdav" style="display:none;">
            补传 WebDAV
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
    metricsEl.textContent = `${m.estimatedTokens.toLocaleString()} Tokens · ${m.chars.toLocaleString()} 字`;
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
    assetsPanel.style.display = 'flex';
    assetsCountEl.textContent = String(currentAssets.length);
    const hasPendingUpload = currentAssets.some((a) => !a.uploadedUrl);
    uploadAllBtn.style.display = hasPendingUpload ? 'inline-flex' : 'none';

    assetListEl.innerHTML = '';
    for (const asset of currentAssets) {
      const chip = document.createElement('div');
      chip.className = 'asset-chip';

      const nameEl = document.createElement('span');
      nameEl.className = 'asset-chip-name';
      nameEl.title = asset.uploadedUrl || asset.placeholderPath || asset.filename;
      nameEl.textContent = asset.filename;
      chip.appendChild(nameEl);

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn-sm btn-ghost';
      dlBtn.textContent = '下载';
      dlBtn.addEventListener('click', () => downloadBlob(asset.data, asset.filename, asset.mimeType));
      chip.appendChild(dlBtn);

      if (asset.uploadedUrl) {
        const cpBtn = document.createElement('button');
        cpBtn.type = 'button';
        cpBtn.className = 'btn btn-sm btn-ghost';
        cpBtn.textContent = '复制链接';
        cpBtn.addEventListener('click', async () => {
          await copyToClipboard(asset.uploadedUrl!);
          showToast('已复制链接', 'ok');
        });
        chip.appendChild(cpBtn);
      }

      assetListEl.appendChild(chip);
    }
  };

  const handleFiles = async (files: File[]) => {
    try {
      setStatus('转换中...', 'info');
      const res = await cfg.onConvertFiles(files, { setStatus });
      rawMarkdown = res.rawMarkdown;
      currentSourceName = res.sourceName;
      currentAssets = res.assets ?? [];
      applyFormattedOutput();
      renderAssets();
      if (res.warnings && res.warnings.length > 0) {
        setStatus(res.warnings[0], 'warn');
      } else {
        setStatus('');
        showToast(`已转换 ${res.sourceName}`, 'ok');
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), 'error');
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
    toggleBtn.textContent = previewMode ? '源码' : '预览';
    if (previewMode) {
      await renderPreviewIfActive();
    }
  });

  container.querySelector('[data-action="copy-md"]')?.addEventListener('click', async () => {
    if (!editor.value) {
      showToast('暂无内容', 'error');
      return;
    }
    const ok = await copyToClipboard(editor.value);
    showToast(ok ? '已复制' : '复制失败', ok ? 'ok' : 'error');
  });

  container.querySelector('[data-action="download-md"]')?.addEventListener('click', () => {
    if (!editor.value) {
      showToast('暂无内容', 'error');
      return;
    }
    downloadBlob(editor.value, replaceFileExtension(currentSourceName, '.md'), 'text/markdown;charset=utf-8');
  });

  uploadAllBtn.addEventListener('click', async () => {
    const webdavCfg = getWebDAVConfig();
    if (!isWebDAVReady(webdavCfg)) {
      showToast('请先配置并启用 WebDAV', 'error');
      return;
    }
    uploadAllBtn.disabled = true;
    try {
      const { uploadAssetToWebDAV } = await import('../services/webdav');
      const dirCache = new Set<string>();
      for (const asset of currentAssets) {
        if (asset.uploadedUrl) continue;
        setStatus(`正在上传 ${asset.filename}...`, 'info');
        const uploaded = await uploadAssetToWebDAV(webdavCfg, asset, dirCache);
        asset.uploadedUrl = uploaded.publicUrl;
        asset.error = undefined;
        if (asset.placeholderPath) {
          rawMarkdown = rawMarkdown.split(asset.placeholderPath).join(uploaded.publicUrl);
        }
      }
      applyFormattedOutput();
      renderAssets();
      setStatus('');
      showToast('已上传并替换链接', 'ok');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), 'error');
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
      showToast('请先配置并启用 WebDAV', 'error');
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
        setStatus(`上传 ${f.name}...`, 'info');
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
      setStatus('');
      showToast(`已插入 ${files.length} 个链接`, 'ok');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  });

  onWebDAVConfigChange(() => renderAssets());

  return { handleFiles };
}
