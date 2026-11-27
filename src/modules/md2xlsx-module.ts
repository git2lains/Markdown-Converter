import { extractMarkdownTables } from '../converters/md-tables';
import { convertMdToXlsx } from '../converters/md2xlsx';
import type { ModuleController } from '../types/index';
import { createFromMdWorkspace } from './from-md-workspace';

const SAMPLE_MD = `## 研发任务清单

| 编号 | 任务名称 | 预估工时 | 参考链接 |
| :--- | :--- | ---: | :--- |
| 001 | 核心引擎开发 | 12 | [GitLab](https://gitlab.com) |
| 002 | Cloudflare Pages 部署 | 4.5 | [Cloudflare](https://pages.cloudflare.com) |

## 风险评估

| 风险点 | 影响等级 | 应对措施 |
| :--- | :---: | :--- |
| 跨域请求限制 | 中 | 使用同源 Functions 代理 |
| 大文件卡顿 | 低 | 按需分块加载各转换模块 |
`;

export function createModule(): ModuleController {
  let workspace: ReturnType<typeof createFromMdWorkspace> | null = null;

  return {
    async mount(container, initialFiles) {
      let sheetMode: 'multi-sheet' | 'single-sheet' = 'multi-sheet';
      let autoDetectNumbers = true;
      let fallbackFromLists = false;

      workspace = createFromMdWorkspace(container, {
        title: 'Markdown → XLSX',
        subtitle: '将 Markdown 多表格导出为真正的多 Sheet Excel (.xlsx)，自动计算列宽、保留超链接与数值类型。',
        sampleMarkdown: SAMPLE_MD,
        exportLabel: '生成并下载 .xlsx',
        renderOptionsHtml: () => `
          <div class="options-bar" style="margin-top:0; padding-top:0; border-top:none;">
            <label class="field">
              <span>多表格工作表模式</span>
              <select class="select" data-opt="sheetMode">
                <option value="multi-sheet" selected>每个表格独立一个 Sheet（以标题命名）</option>
                <option value="single-sheet">全部合并到一个 Sheet</option>
              </select>
            </label>
            <label class="field-inline" style="margin-top:16px;">
              <input type="checkbox" data-opt="autoDetectNumbers" checked />
              <span>自动识别数值（保留 001 等前导零文本）</span>
            </label>
            <label class="field-inline" style="margin-top:16px;">
              <input type="checkbox" data-opt="fallbackFromLists" />
              <span>无表格时尝试提取列表</span>
            </label>
          </div>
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
          const tables = extractMarkdownTables(markdown, { fallbackFromLists });
          if (tables.length === 0) {
            previewEl.className = 'status-banner warn';
            previewEl.textContent = '未检测到 Markdown 表格。请在左侧输入 | col | 格式表格。';
          } else {
            previewEl.className = 'status-banner ok';
            previewEl.textContent = `已识别 ${tables.length} 个工作表来源：${tables
              .map((t) => `${t.title} (${t.rows.length}×${t.headers.length})`)
              .join('、')}`;
          }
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
            summary: `Excel 导出成功：共生成 ${res.sheetNames.length} 个 Sheet（${res.sheetNames.join(', ')}）。`,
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
