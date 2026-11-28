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
        for (const item of inputs) {
          const res = convertCsvToMd(item.buffer, {
            encoding,
            delimiter,
            alignment,
            firstRowAsHeader,
          });
          blocks.push(inputs.length > 1 ? `## ${item.name}\n\n${res.markdown}` : res.markdown);
        }
        return {
          rawMarkdown: blocks.join('\n\n'),
          sourceName: inputs.length === 1 ? inputs[0].name : `merged-${inputs.length}.csv`,
        };
      };

      workspace = createToMdWorkspace(container, {
        accept: '.csv,.tsv,.txt,text/csv,text/tab-separated-values',
        dropLabel: '拖入或点击选择 .csv / .tsv 文件',
        multiple: true,
        renderOptionsHtml: () => `
          <div class="control-row">
            <div class="toolbar-group">
              <label class="ctrl">
                <span>编码</span>
                <select class="select" data-opt="encoding">
                  <option value="auto" selected>自动</option>
                  <option value="utf-8">UTF-8</option>
                  <option value="gb18030">GB18030</option>
                  <option value="utf-16le">UTF-16</option>
                </select>
              </label>
              <label class="ctrl">
                <span>分隔符</span>
                <select class="select" data-opt="delimiter">
                  <option value="" selected>自动</option>
                  <option value=",">,</option>
                  <option value="\t">Tab</option>
                  <option value=";">;</option>
                  <option value="|">|</option>
                </select>
              </label>
              <label class="ctrl">
                <span>对齐</span>
                <select class="select" data-opt="alignment">
                  <option value="auto-number" selected>自动</option>
                  <option value="left">左</option>
                  <option value="center">中</option>
                  <option value="right">右</option>
                </select>
              </label>
              <label class="field-inline">
                <input type="checkbox" data-opt="firstRowAsHeader" checked />
                <span>首行表头</span>
              </label>
            </div>
            <button type="button" class="btn btn-sm" data-opt="toggle-paste">粘贴文本</button>
          </div>
          <div data-opt="paste-box" style="display:none; margin-top:8px;">
            <textarea class="textarea" style="min-height:100px;" data-opt="paste-csv" placeholder="粘贴 CSV 或 Excel 复制的制表符文本..."></textarea>
            <div style="margin-top:6px;">
              <button type="button" class="btn btn-sm btn-primary" data-opt="run-paste">转换</button>
            </div>
          </div>
        `,
        onOptionsMounted: (optionsEl) => {
          const encSel = optionsEl.querySelector('[data-opt="encoding"]') as HTMLSelectElement;
          const delSel = optionsEl.querySelector('[data-opt="delimiter"]') as HTMLSelectElement;
          const alignSel = optionsEl.querySelector('[data-opt="alignment"]') as HTMLSelectElement;
          const headerChk = optionsEl.querySelector('[data-opt="firstRowAsHeader"]') as HTMLInputElement;
          const pasteToggle = optionsEl.querySelector('[data-opt="toggle-paste"]') as HTMLButtonElement;
          const pasteBox = optionsEl.querySelector('[data-opt="paste-box"]') as HTMLElement;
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
          pasteToggle.addEventListener('click', () => {
            const visible = pasteBox.style.display !== 'none';
            pasteBox.style.display = visible ? 'none' : 'block';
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
          return convertBuffers(lastInputs);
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
