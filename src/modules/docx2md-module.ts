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
        accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        dropLabel: '拖入或点击选择 .docx 文件',
        multiple: true,
        renderOptionsHtml: () => `
          <div class="control-row">
            <label class="ctrl">
              <span>图片策略</span>
              <select class="select" data-opt="assetMode">
                <option value="webdav" ${assetMode === 'webdav' ? 'selected' : ''}>WebDAV 图床</option>
                <option value="placeholder" ${assetMode === 'placeholder' ? 'selected' : ''}>本地占位</option>
                <option value="base64" ${assetMode === 'base64' ? 'selected' : ''}>Base64</option>
                <option value="strip" ${assetMode === 'strip' ? 'selected' : ''}>忽略图片</option>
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
            throw new Error('请先在右上角配置 WebDAV，或切换图片策略为“本地占位”。');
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
            allParts.push(files.length > 1 ? `<!-- ${file.name} -->\n\n${res.markdown}` : res.markdown);
            allAssets.push(...res.assets);
            allWarnings.push(...res.warnings);
          }

          return {
            rawMarkdown: allParts.join('\n\n---\n\n'),
            sourceName: files.length === 1 ? files[0].name : `merged-${files.length}.docx`,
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
