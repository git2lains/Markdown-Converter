import { convertMdToCsv, extractMarkdownTables } from '../converters/md2csv';
import type { ModuleController } from '../types/index';
import { createFromMdWorkspace } from './from-md-workspace';

const SAMPLE_MD = `## 季度数据

| 产品线 | Q1 | Q2 | 增长 |
| :--- | ---: | ---: | ---: |
| API 网关 | 120000 | 168000 | 40% |
| 知识库助手 | 85000 | 142500 | 67.6% |
`;

export function createModule(): ModuleController {
  let workspace: ReturnType<typeof createFromMdWorkspace> | null = null;

  return {
    async mount(container, initialFiles) {
      let tableIndex: number | 'all' = 0;
      let delimiter: ',' | '\t' | ';' = ',';
      let withBom = true;
      let fallbackFromLists = false;
      let tableSelEl: HTMLSelectElement | null = null;

      workspace = createFromMdWorkspace(container, {
        sampleMarkdown: SAMPLE_MD,
        exportLabel: '导出 .csv',
        renderOptionsHtml: () => `
          <select class="select" data-opt="tableIndex" style="display:none;"></select>
          <select class="select" data-opt="delimiter">
            <option value="," selected>逗号 (,)</option>
            <option value="\t">Tab</option>
            <option value=";">分号 (;)</option>
          </select>
          <label class="field-inline">
            <input type="checkbox" data-opt="withBom" checked />
            <span>BOM</span>
          </label>
          <label class="field-inline">
            <input type="checkbox" data-opt="fallbackFromLists" />
            <span>列表兜底</span>
          </label>
        `,
        onOptionsMounted: (optionsEl, onUpdate) => {
          tableSelEl = optionsEl.querySelector('[data-opt="tableIndex"]') as HTMLSelectElement;
          const delSel = optionsEl.querySelector('[data-opt="delimiter"]') as HTMLSelectElement;
          const bomChk = optionsEl.querySelector('[data-opt="withBom"]') as HTMLInputElement;
          const listChk = optionsEl.querySelector('[data-opt="fallbackFromLists"]') as HTMLInputElement;

          tableSelEl.addEventListener('change', () => {
            tableIndex = tableSelEl?.value === 'all' ? 'all' : Number(tableSelEl?.value ?? 0);
          });
          delSel.addEventListener('change', () => {
            delimiter = delSel.value as ',' | '\t' | ';';
          });
          bomChk.addEventListener('change', () => {
            withBom = bomChk.checked;
          });
          listChk.addEventListener('change', () => {
            fallbackFromLists = listChk.checked;
            onUpdate();
          });
        },
        onUpdatePreview: (markdown, previewEl) => {
          const tables = extractMarkdownTables(markdown, { fallbackFromLists });
          if (tableSelEl) {
            const prev = tableSelEl.value;
            tableSelEl.innerHTML = '';
            if (tables.length > 1) {
              tableSelEl.style.display = 'inline-block';
              tables.forEach((t, idx) => {
                const opt = document.createElement('option');
                opt.value = String(idx);
                opt.textContent = `#${idx + 1} ${t.title}`;
                tableSelEl!.appendChild(opt);
              });
              const allOpt = document.createElement('option');
              allOpt.value = 'all';
              allOpt.textContent = `全部 (${tables.length})`;
              tableSelEl.appendChild(allOpt);
              if (Array.from(tableSelEl.options).some((o) => o.value === prev)) {
                tableSelEl.value = prev;
              }
              tableIndex = tableSelEl.value === 'all' ? 'all' : Number(tableSelEl.value);
            } else {
              tableSelEl.style.display = 'none';
              tableIndex = 0;
            }
          }

          previewEl.textContent = markdown.trim() ? `${tables.length} 个表格` : '';
        },
        onExport: async (markdown) => {
          const res = convertMdToCsv(markdown, {
            tableIndex,
            delimiter,
            withBom,
            fallbackFromLists,
          });
          return {
            bytes: res.bytes,
            filename: delimiter === '\t' ? 'export.tsv' : 'export.csv',
            mimeType: 'text/csv;charset=utf-8',
            summary: '已导出 .csv',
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
