import { convertDocxToMd } from '../converters/docx2md';
import { getWebDAVConfig, isWebDAVReady, onWebDAVConfigChange } from '../services/webdav-store';
import type { AssetMode, ExtractedAsset, ModuleController } from '../types/index';
import { createToMdWorkspace } from './to-md-workspace';

export function createModule(): ModuleController {
  let workspace: ReturnType<typeof createToMdWorkspace> | null = null;
  let unsubscribe: (() => void) | null = null;

  return {
    async mount(container, initialFiles) {
      let assetMode: AssetMode = isWebDAVReady() ? 'webdav' : 'placeholder';

      workspace = createToMdWorkspace(container, {
        title: 'DOCX → Markdown',
        subtitle: '浏览器端解析 Word (.docx) 标题、列表、表格及嵌入图片/附件，转换为干净的 LLM 上下文。',
        accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        dropLabel: '拖拽 .docx 文件到此处，或点击选择文件（支持多文件合并）',
        dropHint: '支持复杂表格规范化、嵌入图片及 word/embeddings 附件提取',
        multiple: true,
        renderOptionsHtml: () => `
          <div class="options-bar">
            <label class="field">
              <span>图片与嵌入附件处理策略</span>
              <select class="select" data-opt="assetMode">
                <option value="webdav" ${assetMode === 'webdav' ? 'selected' : ''}>WebDAV 上传并嵌入 URL（推荐）</option>
                <option value="placeholder" ${assetMode === 'placeholder' ? 'selected' : ''}>本地占位符（assets/xxx + 资源下载）</option>
                <option value="base64" ${assetMode === 'base64' ? 'selected' : ''}>Base64 内联（仅建议极小文档，会大幅增加 Token）</option>
                <option value="strip" ${assetMode === 'strip' ? 'selected' : ''}>仅保留文字描述 [图片: xxx]（极简省 Token）</option>
              </select>
            </label>
          </div>
        `,
        onOptionsMounted: (optionsEl) => {
          const select = optionsEl.querySelector('[data-opt="assetMode"]') as HTMLSelectElement;
          select.addEventListener('change', () => {
            assetMode = select.value as AssetMode;
          });
          unsubscribe = onWebDAVConfigChange((cfg) => {
            if (isWebDAVReady(cfg) && select.value === 'placeholder') {
              select.value = 'webdav';
              assetMode = 'webdav';
            }
          });
        },
        onConvertFiles: async (files, { setStatus }) => {
          const webdavCfg = getWebDAVConfig();
          if (assetMode === 'webdav' && !isWebDAVReady(webdavCfg)) {
            throw new Error('当前选择了“WebDAV 上传”，但尚未配置或启用 WebDAV。请先点击右上角配置，或切换为“本地占位符”。');
          }

          const allParts: string[] = [];
          const allAssets: ExtractedAsset[] = [];
          const allWarnings: string[] = [];

          for (let i = 0; i < files.length; i += 1) {
            const file = files[i];
            const buffer = await file.arrayBuffer();
            const res = await convertDocxToMd(buffer, file.name, {
              assetMode,
              webdavConfig: webdavCfg,
              onProgress: (msg) => setStatus(`[${i + 1}/${files.length}] ${msg}`, 'info'),
            });
            if (files.length > 1) {
              allParts.push(`<!-- source: ${file.name} -->\n\n${res.markdown}`);
            } else {
              allParts.push(res.markdown);
            }
            allAssets.push(...res.assets);
            allWarnings.push(...res.warnings);
          }

          return {
            rawMarkdown: allParts.join('\n\n---\n\n'),
            sourceName: files.length === 1 ? files[0].name : `merged-${files.length}-docs.docx`,
            assets: allAssets,
            warnings: allWarnings,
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
