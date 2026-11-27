import { convertXlsxToMd, inspectXlsxWorkbook, type XlsxSheetInfo } from '../converters/xlsx2md';
import { getWebDAVConfig, isWebDAVReady, onWebDAVConfigChange } from '../services/webdav-store';
import type { AssetMode, ModuleController } from '../types/index';
import { createToMdWorkspace } from './to-md-workspace';

export function createModule(): ModuleController {
  let workspace: ReturnType<typeof createToMdWorkspace> | null = null;
  let unsubscribe: (() => void) | null = null;

  return {
    async mount(container, initialFiles) {
      let assetMode: AssetMode = isWebDAVReady() ? 'webdav' : 'placeholder';
      let expandMerges = true;
      let skipEmptyRows = true;
      let currentFileBuffer: ArrayBuffer | null = null;
      let currentFileName = 'workbook.xlsx';
      let sheets: XlsxSheetInfo[] = [];

      let sheetBoxEl: HTMLElement | null = null;

      const runWorkbookConvert = async (
        selectedSheets: string[],
        setStatus: (msg: string, kind?: 'info' | 'ok' | 'warn' | 'error') => void,
      ) => {
        if (!currentFileBuffer) return null;
        const webdavCfg = getWebDAVConfig();
        if (assetMode === 'webdav' && !isWebDAVReady(webdavCfg)) {
          throw new Error('当前选择了“WebDAV 上传”，但尚未配置或启用 WebDAV。请先点击右上角配置，或切换为“本地占位符”。');
        }
        return convertXlsxToMd(currentFileBuffer, {
          selectedSheets,
          expandMerges,
          skipEmptyRows,
          assetMode,
          webdavConfig: webdavCfg,
          onProgress: (msg) => setStatus(msg, 'info'),
        });
      };

      workspace = createToMdWorkspace(container, {
        title: 'XLSX → Markdown',
        subtitle: '解析 Excel 多工作表（.xlsx / .xls）、智能展开合并单元格，并支持提取工作表内嵌图片上传至 WebDAV。',
        accept: '.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel',
        dropLabel: '拖拽 .xlsx / .xls 文件到此处，或点击选择工作簿',
        dropHint: '支持多 Sheet 勾选导出、Floating 图片及 WPS DISPIMG 单元格图片提取',
        multiple: false,
        renderOptionsHtml: () => `
          <div class="options-bar">
            <label class="field">
              <span>内嵌图片处理策略</span>
              <select class="select" data-opt="assetMode">
                <option value="webdav" ${assetMode === 'webdav' ? 'selected' : ''}>WebDAV 上传并嵌入 URL（推荐）</option>
                <option value="placeholder" ${assetMode === 'placeholder' ? 'selected' : ''}>本地占位符（assets/xxx + 资源下载）</option>
                <option value="base64" ${assetMode === 'base64' ? 'selected' : ''}>Base64 内联</option>
                <option value="strip" ${assetMode === 'strip' ? 'selected' : ''}>仅保留文字标注 [图片: xxx]</option>
              </select>
            </label>
            <label class="field-inline" style="margin-top:16px;">
              <input type="checkbox" data-opt="expandMerges" checked />
              <span>展开合并单元格</span>
            </label>
            <label class="field-inline" style="margin-top:16px;">
              <input type="checkbox" data-opt="skipEmptyRows" checked />
              <span>过滤空白行</span>
            </label>
          </div>
          <div data-opt="sheet-selector" style="display:none; margin-top:12px;">
            <div style="font-size:0.82rem; color:var(--text-muted); font-weight:600;">选择要转换的工作表（Sheets）：</div>
            <div class="sheet-list" data-opt="sheet-list"></div>
          </div>
        `,
        onOptionsMounted: (optionsEl) => {
          const assetSel = optionsEl.querySelector('[data-opt="assetMode"]') as HTMLSelectElement;
          const mergeChk = optionsEl.querySelector('[data-opt="expandMerges"]') as HTMLInputElement;
          const emptyChk = optionsEl.querySelector('[data-opt="skipEmptyRows"]') as HTMLInputElement;
          sheetBoxEl = optionsEl.querySelector('[data-opt="sheet-selector"]') as HTMLElement;

          assetSel.addEventListener('change', () => {
            assetMode = assetSel.value as AssetMode;
          });
          mergeChk.addEventListener('change', () => {
            expandMerges = mergeChk.checked;
          });
          emptyChk.addEventListener('change', () => {
            skipEmptyRows = emptyChk.checked;
          });

          unsubscribe = onWebDAVConfigChange((cfg) => {
            if (isWebDAVReady(cfg) && assetSel.value === 'placeholder') {
              assetSel.value = 'webdav';
              assetMode = 'webdav';
            }
          });
        },
        onConvertFiles: async (files, { setStatus }) => {
          const file = files[0];
          currentFileName = file.name;
          currentFileBuffer = await file.arrayBuffer();

          const inspected = await inspectXlsxWorkbook(currentFileBuffer);
          sheets = inspected.sheets;

          const getSelected = (): string[] => {
            if (!sheetBoxEl) return sheets.map((s) => s.name);
            const checked = Array.from(
              sheetBoxEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked'),
            ).map((el) => el.value);
            return checked.length > 0 ? checked : sheets.map((s) => s.name);
          };

          if (sheetBoxEl && sheets.length > 0) {
            sheetBoxEl.style.display = 'block';
            const listEl = sheetBoxEl.querySelector('[data-opt="sheet-list"]') as HTMLElement;
            listEl.innerHTML = '';
            for (const s of sheets) {
              const label = document.createElement('label');
              label.className = 'sheet-chip';
              const chk = document.createElement('input');
              chk.type = 'checkbox';
              chk.value = s.name;
              chk.checked = true;
              chk.addEventListener('change', async () => {
                const selected = getSelected();
                const res = await runWorkbookConvert(selected, setStatus);
                if (res) {
                  const editor = container.querySelector('[data-role="output-editor"]') as HTMLTextAreaElement;
                  if (editor) {
                    editor.value = res.markdown;
                    editor.dispatchEvent(new Event('input'));
                  }
                }
              });
              label.appendChild(chk);
              label.appendChild(document.createTextNode(`${s.name} (${s.rowCount}×${s.colCount})`));
              listEl.appendChild(label);
            }
          }

          const res = await runWorkbookConvert(sheets.map((s) => s.name), setStatus);
          if (!res) {
            throw new Error('工作簿为空或无法解析。');
          }

          return {
            rawMarkdown: res.markdown,
            sourceName: currentFileName,
            assets: res.assets,
            warnings: res.warnings,
          };
        },
      });

      if (initialFiles && initialFiles.length > 0) {
        await workspace.handleFiles(initialFiles);
      }
    },
    async acceptFiles(files) {
      await workspace?.handleFiles(files);
    },
    unmount() {
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
