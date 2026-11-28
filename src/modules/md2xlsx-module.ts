import { extractMarkdownTables } from '../converters/md-tables';
import { convertMdToXlsx } from '../converters/md2xlsx';
import type { ModuleController } from '../types/index';
import { createFromMdWorkspace } from './from-md-workspace';

const SAMPLE_MD = `## 任务清单

| 编号 | 任务 | 工时 | 链接 |
| :--- | :--- | ---: | :--- |
| 001 | 核心开发 | 12 | [GitLab](https://gitlab.com) |
| 002 | 部署上线 | 4.5 | [Pages](https://pages.cloudflare.com) |
`;

export function createModule(): ModuleController {
  let workspace: ReturnType<typeof createFromMdWorkspace> | null = null;

  return {
    async mount(container, initialFiles) {
      let sheetMode: 'multi-sheet' | 'single-sheet' = 'multi-sheet';
      let autoDetectNumbers = true;
      let fallbackFromLists = false;

      workspace = createFromMdWorkspace(container, {
        sampleMarkdown: SAMPLE_MD,
        exportLabel: '导出 .xlsx',
        renderOptionsHtml: () => `
          <select class="select" data-opt="sheetMode">
            <option value="multi-sheet" selected>多表分 Sheet</option>
            <option value="single-sheet">合并单 Sheet</option>
          </select>
          <label class="field-inline">
            <input type="checkbox" data-opt="autoDetectNumbers" checked />
            <span>数值类型</span>
          </label>
          <label class="field-inline">
            <input type="checkbox" data-opt="fallbackFromLists" />
            <span>列表兜底</span>
          </label>
        `,
        onOptionsMounted: (optionsEl, onUpdate) => {
          const modeSel = optionsEl.querySelector('[data-opt="sheetMode"]') as HTMLSelectElement;
          const numChk = optionsEl.querySelector('[data-opt="autoDetectNumbers"]') as HTMLInputElement;
          const listChk = optionsEl.querySelector('[data-opt="fallbackFromLists"]') as HTMLInputElement;

          modeSel.addEventListener('change', () => {
            sheetMode = modeSel.value as 'multi-sheet' | 'single-sheet';
          });
          numChk.addEventListener('change', () => {
            autoDetectNumbers = numChk.checked;
          });
          listChk.addEventListener('change', () => {
            fallbackFromLists = listChk.checked;
            onUpdate();
          });
        },
        onUpdatePreview: (markdown, previewEl) => {
          if (!markdown.trim()) {
            previewEl.textContent = '';
            return;
          }
          const tables = extractMarkdownTables(markdown, { fallbackFromLists });
          previewEl.textContent = `${tables.length} 个表格`;
        },
        onExport: async (markdown) => {
          const res = convertMdToXlsx(markdown, {
            sheetMode,
            autoDetectNumbers,
            fallbackFromLists,
          });
          return {
            bytes: res.bytes,
            filename: 'export.xlsx',
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            summary: '已导出 .xlsx',
          };
        },
      });

      if (initialFiles && initialFiles[0]) {
        await workspace.setMarkdownFile(initialFiles[0]);
      }
    },
    async acceptFiles(files) {
      if (files[0]) await workspace?.setMarkdownFile(files[0]);
    },
  };
}
