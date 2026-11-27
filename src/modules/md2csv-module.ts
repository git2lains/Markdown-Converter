import { convertMdToCsv, extractMarkdownTables } from '../converters/md2csv';
import type { ModuleController } from '../types/index';
import { createFromMdWorkspace } from './from-md-workspace';

const SAMPLE_MD = `## 产品季度销售对比

| 产品线 | Q1 销售额 | Q2 销售额 | 同比增长 |
| :--- | ---: | ---: | ---: |
| API 网关 | 120000 | 168000 | 40% |
| 知识库助手 | 85000 | 142500 | 67.6% |
| 文档转换器 | 43000 | 79000 | 83.7% |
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
        title: 'Markdown → CSV',
        subtitle: '自动提取 Markdown 中的 GFM 表格（或键值列表）并导出为 Excel 友好的 UTF-8 BOM CSV 文件。',
        sampleMarkdown: SAMPLE_MD,
        exportLabel: '导出并下载 .csv',
        renderOptionsHtml: () => `
          <div class="options-bar" style="margin-top:0; padding-top:0; border-top:none;">
            <label class="field">
              <span>选择导出表格</span>
              <select class="select" data-opt="tableIndex">
                <option value="0">第 1 个表格</option>
              </select>
            </label>
            <label class="field">
              <span>分隔符</span>
              <select class="select" data-opt="delimiter">
                <option value="," selected>逗号 (,)</option>
                <option value="\t">制表符 (TSV)</option>
                <option value=";">分号 (;)</option>
              </select>
            </label>
            <label class="field-inline" style="margin-top:16px;">
              <input type="checkbox" data-opt="withBom" checked />
              <span>添加 UTF-8 BOM（Excel 不乱码）</span>
            </label>
            <label class="field-inline" style="margin-top:16px;">
              <input type="checkbox" data-opt="fallbackFromLists" />
              <span>无表格时尝试提取列表</span>
            </label>
          </div>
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
            if (tables.length === 0) {
              const opt = document.createElement('option');
              opt.value = '0';
              opt.textContent = '未检测到表格';
              tableSelEl.appendChild(opt);
            } else {
              tables.forEach((t, idx) => {
                const opt = document.createElement('option');
                opt.value = String(idx);
                opt.textContent = `#${idx + 1}: ${t.title} (${t.rows.length} 行 × ${t.headers.length} 列)`;
                tableSelEl!.appendChild(opt);
              });
              if (tables.length > 1) {
                const allOpt = document.createElement('option');
                allOpt.value = 'all';
                allOpt.textContent = `全部合并导出 (${tables.length} 个表格)`;
                tableSelEl.appendChild(allOpt);
              }
              if (Array.from(tableSelEl.options).some((o) => o.value === prev)) {
                tableSelEl.value = prev;
              }
              tableIndex = tableSelEl.value === 'all' ? 'all' : Number(tableSelEl.value);
            }
          }

          if (tables.length === 0) {
            previewEl.className = 'status-banner warn';
            previewEl.textContent = '未检测到 Markdown 表格（| col1 | col2 |）。可勾选“无表格时尝试提取列表”。';
          } else {
            previewEl.className = 'status-banner ok';
            previewEl.textContent = `已识别 ${tables.length} 个表格：${tables
              .map((t) => `${t.title}(${t.rows.length}行)`)
              .join('、')}`;
          }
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
            summary: `CSV 导出完成，共提取 ${res.tables.length} 个表格。`,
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
