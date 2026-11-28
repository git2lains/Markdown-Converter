import { marked } from 'marked';
import { convertMdToDocx } from '../converters/md2docx';
import type { ModuleController } from '../types/index';
import { createFromMdWorkspace } from './from-md-workspace';

const SAMPLE_MD = `# 项目周报

| 模块 | 进度 | 状态 |
| :--- | :---: | :--- |
| 前端按需加载 | 100% | 已完成 |
| WebDAV 图床 | 100% | 已完成 |

- [x] 完成转换引擎
- [ ] 部署上线
`;

export function createModule(): ModuleController {
  let workspace: ReturnType<typeof createFromMdWorkspace> | null = null;

  return {
    async mount(container, initialFiles) {
      let title = 'document';
      let fetchRemoteImages = true;

      workspace = createFromMdWorkspace(container, {
        sampleMarkdown: SAMPLE_MD,
        exportLabel: '导出 .docx',
        renderOptionsHtml: () => `
          <input class="input" type="text" data-opt="title" value="document" placeholder="文件名" style="width:120px;" />
          <label class="field-inline">
            <input type="checkbox" data-opt="fetchRemoteImages" checked />
            <span>远程图片</span>
          </label>
        `,
        onOptionsMounted: (optionsEl) => {
          const titleInput = optionsEl.querySelector('[data-opt="title"]') as HTMLInputElement;
          const fetchChk = optionsEl.querySelector('[data-opt="fetchRemoteImages"]') as HTMLInputElement;
          titleInput.addEventListener('input', () => {
            title = titleInput.value.trim() || 'document';
          });
          fetchChk.addEventListener('change', () => {
            fetchRemoteImages = fetchChk.checked;
          });
        },
        onUpdatePreview: (markdown, previewEl) => {
          if (!markdown.trim()) {
            previewEl.textContent = '';
            return;
          }
          const tokens = marked.lexer(markdown, { gfm: true });
          const headings = tokens.filter((t) => t.type === 'heading').length;
          const tables = tokens.filter((t) => t.type === 'table').length;
          previewEl.textContent = `${headings} 标题 · ${tables} 表格`;
        },
        onExport: async (markdown) => {
          const res = await convertMdToDocx(markdown, {
            title,
            fetchRemoteImages,
          });
          return {
            bytes: res.bytes,
            filename: `${title.replace(/[\\/:*?"<>|]/g, '_') || 'document'}.docx`,
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            summary: '已导出 .docx',
            warnings: res.warnings,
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
