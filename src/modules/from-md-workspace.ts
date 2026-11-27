import { downloadBlob, showToast } from '../utils/download';

export interface FromMdWorkspaceConfig {
  title: string;
  subtitle: string;
  sampleMarkdown: string;
  exportLabel: string;
  renderOptionsHtml: () => string;
  onOptionsMounted?: (optionsEl: HTMLElement, onUpdate: () => void) => void;
  onUpdatePreview: (markdown: string, previewEl: HTMLElement) => void | Promise<void>;
  onExport: (markdown: string) => Promise<{
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    summary: string;
    warnings?: string[];
  }>;
}

export function createFromMdWorkspace(
  container: HTMLElement,
  cfg: FromMdWorkspaceConfig,
): { setMarkdownFile: (file: File) => Promise<void> } {
  container.innerHTML = `
    <div class="workspace-header">
      <div>
        <h2>${cfg.title}</h2>
        <p class="workspace-subtitle">${cfg.subtitle}</p>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-sm" data-action="load-sample">载入示例 Markdown</button>
        <button type="button" class="btn btn-sm" data-action="upload-md">打开 .md 文件</button>
        <input type="file" data-role="md-file-input" accept=".md,.markdown,.txt,text/markdown,text/plain" style="display:none;" />
      </div>
    </div>

    <div class="split-grid">
      <div class="panel">
        <div class="toolbar">
          <strong style="font-size:0.92rem;">Markdown 输入</strong>
          <button type="button" class="btn btn-sm btn-ghost" data-action="clear-md">清空</button>
        </div>
        <textarea
          class="textarea"
          data-role="md-input"
          placeholder="在此粘贴 LLM 输出的 Markdown 或表格内容，或点击右上角打开本地 .md 文件..."
        ></textarea>
      </div>

      <div class="panel">
        <div class="toolbar">
          <strong style="font-size:0.92rem;">结构解析与导出设置</strong>
          <button type="button" class="btn btn-primary" data-action="export-file">${cfg.exportLabel}</button>
        </div>
        <div data-role="options-slot"></div>
        <div data-role="preview-slot" class="status-banner" style="margin-top:12px;"></div>
        <div data-role="export-status" class="status-banner" style="display:none;"></div>
      </div>
    </div>
  `;

  const inputEl = container.querySelector('[data-role="md-input"]') as HTMLTextAreaElement;
  const fileInput = container.querySelector('[data-role="md-file-input"]') as HTMLInputElement;
  const optionsSlot = container.querySelector('[data-role="options-slot"]') as HTMLElement;
  const previewSlot = container.querySelector('[data-role="preview-slot"]') as HTMLElement;
  const statusEl = container.querySelector('[data-role="export-status"]') as HTMLElement;
  const exportBtn = container.querySelector('[data-action="export-file"]') as HTMLButtonElement;

  optionsSlot.innerHTML = cfg.renderOptionsHtml();

  const refreshPreview = () => {
    void cfg.onUpdatePreview(inputEl.value, previewSlot);
  };

  cfg.onOptionsMounted?.(optionsSlot, refreshPreview);
  inputEl.value = cfg.sampleMarkdown;
  refreshPreview();

  inputEl.addEventListener('input', refreshPreview);

  container.querySelector('[data-action="load-sample"]')?.addEventListener('click', () => {
    inputEl.value = cfg.sampleMarkdown;
    refreshPreview();
  });

  container.querySelector('[data-action="clear-md"]')?.addEventListener('click', () => {
    inputEl.value = '';
    refreshPreview();
  });

  container.querySelector('[data-action="upload-md"]')?.addEventListener('click', () => {
    fileInput.click();
  });

  const setMarkdownFile = async (file: File) => {
    inputEl.value = await file.text();
    refreshPreview();
    showToast(`已载入 ${file.name}`, 'ok');
  };

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) void setMarkdownFile(file);
  });

  exportBtn.addEventListener('click', async () => {
    if (!inputEl.value.trim()) {
      showToast('请先输入 Markdown 内容', 'error');
      return;
    }
    exportBtn.disabled = true;
    statusEl.style.display = 'block';
    statusEl.className = 'status-banner';
    statusEl.textContent = '正在生成导出文件...';
    try {
      const res = await cfg.onExport(inputEl.value);
      downloadBlob(res.bytes, res.filename, res.mimeType);
      if (res.warnings && res.warnings.length > 0) {
        statusEl.className = 'status-banner warn';
        statusEl.textContent = `${res.summary}（提示：${res.warnings[0]}）`;
      } else {
        statusEl.className = 'status-banner ok';
        statusEl.textContent = res.summary;
      }
      showToast(`已导出 ${res.filename}`, 'ok');
    } catch (err) {
      statusEl.className = 'status-banner error';
      statusEl.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      exportBtn.disabled = false;
    }
  });

  return { setMarkdownFile };
}
