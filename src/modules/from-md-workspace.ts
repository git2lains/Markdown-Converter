import { downloadBlob, showToast } from '../utils/download';

export interface FromMdWorkspaceConfig {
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
    <div class="workspace-card">
      <div class="editor-bar">
        <div class="toolbar-group">
          <button type="button" class="btn btn-sm" data-action="upload-md">导入 .md</button>
          <input type="file" data-role="md-file-input" accept=".md,.markdown,.txt,text/markdown,text/plain" style="display:none;" />
          <button type="button" class="btn btn-sm btn-ghost" data-action="load-sample">示例</button>
          <button type="button" class="btn btn-sm btn-ghost" data-action="clear-md">清空</button>
          <span class="meta-text" data-role="preview-slot"></span>
        </div>

        <div class="toolbar-group">
          <div class="toolbar-group" data-role="options-slot"></div>
          <button type="button" class="btn btn-sm btn-primary" data-action="export-file">${cfg.exportLabel}</button>
        </div>
      </div>

      <textarea
        class="textarea"
        data-role="md-input"
        placeholder="粘贴 Markdown，或直接拖入 .md 文件..."
      ></textarea>
      <div data-role="export-status" class="status-banner" style="display:none;"></div>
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
  refreshPreview();

  inputEl.addEventListener('input', refreshPreview);

  const setMarkdownFile = async (file: File) => {
    inputEl.value = await file.text();
    refreshPreview();
    showToast(`已载入 ${file.name}`, 'ok');
  };

  // Allow direct drag-and-drop onto textarea
  inputEl.addEventListener('dragover', (e) => e.preventDefault());
  inputEl.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      e.preventDefault();
      void setMarkdownFile(file);
    }
  });

  container.querySelector('[data-action="load-sample"]')?.addEventListener('click', () => {
    inputEl.value = cfg.sampleMarkdown;
    refreshPreview();
  });

  container.querySelector('[data-action="clear-md"]')?.addEventListener('click', () => {
    inputEl.value = '';
    statusEl.style.display = 'none';
    refreshPreview();
  });

  container.querySelector('[data-action="upload-md"]')?.addEventListener('click', () => {
    fileInput.click();
  });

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
    statusEl.style.display = 'none';
    try {
      const res = await cfg.onExport(inputEl.value);
      downloadBlob(res.bytes, res.filename, res.mimeType);
      showToast(`已导出 ${res.filename}`, 'ok');
    } catch (err) {
      statusEl.style.display = 'block';
      statusEl.className = 'status-banner error';
      statusEl.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      exportBtn.disabled = false;
    }
  });

  return { setMarkdownFile };
}
