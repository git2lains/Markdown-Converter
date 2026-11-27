import { marked, type Tokens } from 'marked';
import { convertMdToDocx } from '../converters/md2docx';
import type { ModuleController } from '../types/index';
import { createFromMdWorkspace } from './from-md-workspace';

const SAMPLE_MD = `# 项目周报汇总

由 LLM 整理的本周工作进度如下，包含**重点进展**与*风险项*。

## 核心指标

| 模块 | 进度 | 负责人 | 状态 |
| :--- | :---: | :--- | :--- |
| 前端按需加载 | 100% | lains | 已完成 |
| WebDAV 图床代理 | 100% | lains | 已完成 |

## 下周计划

- [x] 完成六大双向转换引擎验证
- [ ] 部署到 Cloudflare Pages
`;

export function createModule(): ModuleController {
  let workspace: ReturnType<typeof createFromMdWorkspace> | null = null;

  return {
    async mount(container, initialFiles) {
      let title = 'Markdown Export';
      let fetchRemoteImages = true;

      workspace = createFromMdWorkspace(container, {
        title: 'Markdown → DOCX',
        subtitle: '将 LLM 生成的 Markdown 转为排版清晰的 Word (.docx) 文档，支持标题、表格、代码块、任务列表及图片嵌入。',
        sampleMarkdown: SAMPLE_MD,
        exportLabel: '生成并下载 .docx',
        renderOptionsHtml: () => `
          <div class="options-bar" style="margin-top:0; padding-top:0; border-top:none;">
            <label class="field" style="flex:1; min-width:200px;">
              <span>文档标题属性</span>
              <input class="input" type="text" data-opt="title" value="Markdown Export" />
            </label>
            <label class="field-inline" style="margin-top:16px;">
              <input type="checkbox" data-opt="fetchRemoteImages" checked />
              <span>尝试抓取远程图片嵌入文档</span>
            </label>
          </div>
        `,
        onOptionsMounted: (optionsEl) => {
          const titleInput = optionsEl.querySelector('[data-opt="title"]') as HTMLInputElement;
          const fetchChk = optionsEl.querySelector('[data-opt="fetchRemoteImages"]') as HTMLInputElement;
          titleInput.addEventListener('input', () => {
            title = titleInput.value.trim() || 'Markdown Export';
          });
          fetchChk.addEventListener('change', () => {
            fetchRemoteImages = fetchChk.checked;
          });
        },
        onUpdatePreview: (markdown, previewEl) => {
          const tokens = marked.lexer(markdown, { gfm: true });
          const headings = tokens.filter((t) => t.type === 'heading').length;
          const tables = tokens.filter((t) => t.type === 'table').length;
          const lists = tokens.filter((t) => t.type === 'list').length;
          const codes = tokens.filter((t) => t.type === 'code').length;
          const firstHeading = tokens.find((t) => t.type === 'heading') as Tokens.Heading | undefined;
          previewEl.textContent = `解析结构预览：${headings} 个标题 · ${tables} 个表格 · ${lists} 个列表 · ${codes} 个代码块${
            firstHeading ? `（首标题：${firstHeading.text}）` : ''
          }`;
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
            summary: `生成成功：包含 ${res.stats.headings} 个标题、${res.stats.tables} 个表格、${res.stats.images} 张内嵌图片。`,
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
