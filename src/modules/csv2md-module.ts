import { convertCsvToMd, type CsvAlignment } from '../converters/csv2md';
import type { ModuleController } from '../types/index';
import type { TextEncodingOption } from '../utils/encoding';
import { createToMdWorkspace } from './to-md-workspace';

export function createModule(): ModuleController {
  let workspace: ReturnType<typeof createToMdWorkspace> | null = null;
  let lastInputs: { name: string; buffer: ArrayBuffer | string }[] = [];

  return {
    async mount(container, initialFiles) {
      let encoding: TextEncodingOption = 'auto';
      let delimiter: '' | ',' | '\t' | ';' | '|' = '';
      let alignment: CsvAlignment = 'auto-number';
      let firstRowAsHeader = true;

      const convertBuffers = (inputs: { name: string; buffer: ArrayBuffer | string }[]) => {
        const blocks: string[] = [];
        const infoParts: string[] = [];
        for (const item of inputs) {
          const res = convertCsvToMd(item.buffer, {
            encoding,
            delimiter,
            alignment,
            firstRowAsHeader,
          });
          if (inputs.length > 1) {
            blocks.push(`## ${item.name}\n\n${res.markdown}`);
          } else {
            blocks.push(res.markdown);
          }
          infoParts.push(`${item.name} (${res.rowCount} 行 × ${res.colCount} 列, ${res.detectedEncoding})`);
        }
        return {
          rawMarkdown: blocks.join('\n\n'),
          sourceName: inputs.length === 1 ? inputs[0].name : `merged-${inputs.length}-tables.csv`,
          warnings: infoParts.length > 0 ? [`已解析：${infoParts.join('；')}`] : [],
        };
      };

      workspace = createToMdWorkspace(container, {
        title: 'CSV / TSV → Markdown',
        subtitle: '自动识别 UTF-8 / GB18030(GBK) 编码与分隔符，将 CSV 转为标准 GFM 对齐表格。',
        accept: '.csv,.tsv,.txt,text/csv,text/tab-separated-values',
        dropLabel: '拖拽 .csv / .tsv 文件到此处，或点击选择文件（支持多文件合并）',
        dropHint: '支持直接从 Excel 复制后在下方快速粘贴制表符数据',
        multiple: true,
        renderOptionsHtml: () => `
          <div class="options-bar">
            <label class="field">
              <span>文件编码</span>
              <select class="select" data-opt="encoding">
                <option value="auto" selected>自动检测（UTF-8 / GB18030）</option>
                <option value="utf-8">UTF-8</option>
                <option value="gb18030">GB18030 / GBK</option>
                <option value="utf-16le">UTF-16 LE</option>
              </select>
            </label>
            <label class="field">
              <span>分隔符</span>
              <select class="select" data-opt="delimiter">
                <option value="" selected>自动检测</option>
                <option value=",">逗号 (,)</option>
                <option value="\t">制表符 (Tab)</option>
                <option value=";">分号 (;)</option>
                <option value="|">竖线 (|)</option>
              </select>
            </label>
            <label class="field">
              <span>列对齐方式</span>
              <select class="select" data-opt="alignment">
                <option value="auto-number" selected>自动（数字右对齐）</option>
                <option value="left">全部左对齐</option>
                <option value="center">全部居中</option>
                <option value="right">全部右对齐</option>
              </select>
            </label>
            <label class="field-inline" style="margin-top:16px;">
              <input type="checkbox" data-opt="firstRowAsHeader" checked />
              <span>首行作为表头</span>
            </label>
          </div>

          <div style="margin-top:12px;">
            <details>
              <summary style="cursor:pointer; font-size:0.84rem; color:var(--text-muted);">或者直接粘贴 CSV / Excel 制表符文本</summary>
              <div style="margin-top:8px; display:flex; flex-direction:column; gap:8px;">
                <textarea class="textarea" style="min-height:110px;" data-opt="paste-csv" placeholder="姓名,部门,季度评分&#10;张三,研发部,95&#10;李四,产品部,92"></textarea>
                <div>
                  <button type="button" class="btn btn-sm btn-primary" data-opt="run-paste">转换粘贴的文本</button>
                </div>
              </div>
            </details>
          </div>
        `,
        onOptionsMounted: (optionsEl) => {
          const encSel = optionsEl.querySelector('[data-opt="encoding"]') as HTMLSelectElement;
          const delSel = optionsEl.querySelector('[data-opt="delimiter"]') as HTMLSelectElement;
          const alignSel = optionsEl.querySelector('[data-opt="alignment"]') as HTMLSelectElement;
          const headerChk = optionsEl.querySelector('[data-opt="firstRowAsHeader"]') as HTMLInputElement;
          const pasteArea = optionsEl.querySelector('[data-opt="paste-csv"]') as HTMLTextAreaElement;
          const pasteBtn = optionsEl.querySelector('[data-opt="run-paste"]') as HTMLButtonElement;

          const triggerReconvert = () => {
            if (lastInputs.length === 0) return;
            const res = convertBuffers(lastInputs);
            const editor = container.querySelector('[data-role="output-editor"]') as HTMLTextAreaElement;
            if (editor) {
              editor.value = res.rawMarkdown;
              editor.dispatchEvent(new Event('input'));
            }
          };

          encSel.addEventListener('change', () => {
            encoding = encSel.value as TextEncodingOption;
            triggerReconvert();
          });
          delSel.addEventListener('change', () => {
            delimiter = delSel.value as '' | ',' | '\t' | ';' | '|';
            triggerReconvert();
          });
          alignSel.addEventListener('change', () => {
            alignment = alignSel.value as CsvAlignment;
            triggerReconvert();
          });
          headerChk.addEventListener('change', () => {
            firstRowAsHeader = headerChk.checked;
            triggerReconvert();
          });
          pasteBtn.addEventListener('click', async () => {
            const raw = pasteArea.value;
            if (!raw.trim()) return;
            const file = new File([raw], 'pasted-table.csv', { type: 'text/csv' });
            await workspace?.handleFiles([file]);
          });
        },
        onConvertFiles: async (files) => {
          lastInputs = await Promise.all(
            files.map(async (f) => ({ name: f.name, buffer: await f.arrayBuffer() })),
          );
          const out = convertBuffers(lastInputs);
          return {
            rawMarkdown: out.rawMarkdown,
            sourceName: out.sourceName,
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
  };
}
