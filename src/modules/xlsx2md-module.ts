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
          throw new Error('请先在右上角配置 WebDAV，或切换图片策略为“本地占位”。');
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
        accept: '.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel',
        dropLabel: '拖入或点击选择 .xlsx / .xls 文件',
        multiple: false,
        renderOptionsHtml: () => `
          <div class="control-row">
            <div class="toolbar-group">
              <label class="ctrl">
                <span>图片</span>
                <select class="select" data-opt="assetMode">
                  <option value="webdav" ${assetMode === 'webdav' ? 'selected' : ''}>WebDAV 图床</option>
                  <option value="placeholder" ${assetMode === 'placeholder' ? 'selected' : ''}>本地占位</option>
                  <option value="base64" ${assetMode === 'base64' ? 'selected' : ''}>Base64</option>
                  <option value="strip" ${assetMode === 'strip' ? 'selected' : ''}>忽略图片</option>
                </select>
              </label>
              <label class="field-inline">
                <input type="checkbox" data-opt="expandMerges" checked />
                <span>展开合并格</span>
              </label>
              <label class="field-inline">
                <input type="checkbox" data-opt="skipEmptyRows" checked />
                <span>跳过空行</span>
              </label>
            </div>
            <div class="sheet-list" data-opt="sheet-selector" style="display:none;"></div>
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

          if (sheetBoxEl) {
            sheetBoxEl.innerHTML = '';
            if (sheets.length > 1) {
              sheetBoxEl.style.display = 'flex';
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
                label.appendChild(document.createTextNode(s.name));
                sheetBoxEl.appendChild(label);
              }
            } else {
              sheetBoxEl.style.display = 'none';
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
