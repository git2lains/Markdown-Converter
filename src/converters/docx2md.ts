import JSZip from 'jszip';
import mammoth from 'mammoth';
import TurndownService from 'turndown';
import { gfm } from '@truto/turndown-plugin-gfm';
import type { AssetMode, ExtractedAsset, WebDAVConfig } from '../types/index';

export interface Docx2MdOptions {
  assetMode?: AssetMode;
  webdavConfig?: WebDAVConfig;
  onProgress?: (message: string) => void;
}

export interface Docx2MdResult {
  markdown: string;
  assets: ExtractedAsset[];
  warnings: string[];
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/x-emf': 'emf',
  'image/x-wmf': 'wmf',
};

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function guessMimeFromFilename(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    csv: 'text/csv',
    txt: 'text/plain',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    zip: 'application/zip',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
  };
  return map[ext] || 'application/octet-stream';
}

/**
 * Normalizes Mammoth's HTML tables before Turndown conversion:
 * - Unwraps <p> tags inside <td>/<th> (joining multiple paragraphs with <br>)
 * - Promotes the first row to <thead><th> when a table lacks <thead>
 */
export function normalizeDocxHtmlTables(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${html}</body>`, 'text/html');
  const tables = Array.from(doc.body.querySelectorAll('table'));

  for (const table of tables) {
    const cells = Array.from(table.querySelectorAll('td, th'));
    for (const cell of cells) {
      const childParagraphs = Array.from(cell.children).filter(
        (el) => el.tagName.toLowerCase() === 'p',
      );
      if (childParagraphs.length > 0 && childParagraphs.length === cell.children.length) {
        const frag = doc.createDocumentFragment();
        childParagraphs.forEach((p, idx) => {
          if (idx > 0) {
            frag.appendChild(doc.createElement('br'));
          }
          while (p.firstChild) {
            frag.appendChild(p.firstChild);
          }
        });
        cell.innerHTML = '';
        cell.appendChild(frag);
      }
    }

    const hasThead = table.querySelector('thead') !== null;
    if (!hasThead) {
      const allRows = Array.from(table.querySelectorAll('tr'));
      if (allRows.length > 0) {
        const firstRow = allRows[0];
        const firstRowCells = Array.from(firstRow.children);
        for (const cell of firstRowCells) {
          if (cell.tagName.toLowerCase() === 'td') {
            const th = doc.createElement('th');
            while (cell.firstChild) {
              th.appendChild(cell.firstChild);
            }
            firstRow.replaceChild(th, cell);
          }
        }
        const thead = doc.createElement('thead');
        thead.appendChild(firstRow);

        const tbody = table.querySelector('tbody') ?? doc.createElement('tbody');
        for (let i = 1; i < allRows.length; i += 1) {
          tbody.appendChild(allRows[i]);
        }

        table.innerHTML = '';
        table.appendChild(thead);
        if (tbody.children.length > 0) {
          table.appendChild(tbody);
        }
      }
    }
  }

  return doc.body.innerHTML;
}

function createTurndownService(): TurndownService {
  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
    strongDelimiter: '**',
  });

  turndown.use(gfm);

  // Keep explicit <br> inside table cells so multi-paragraph cells don't break GFM rows
  turndown.addRule('tableCellBr', {
    filter(node) {
      return (
        node.nodeName === 'BR' &&
        Boolean(node.parentElement?.closest('td, th'))
      );
    },
    replacement() {
      return '<br>';
    },
  });

  return turndown;
}

const MONOSPACE_FONTS = new Set([
  'consolas',
  'courier new',
  'courier',
  'fira code',
  'jetbrains mono',
  'menlo',
  'monaco',
  'source code pro',
  'sf mono',
]);

function tagMonospaceCodeRuns(node: any): any {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node.children)) {
    node.children = node.children.map(tagMonospaceCodeRuns);
  }
  if (node.type === 'run' && typeof node.font === 'string') {
    if (MONOSPACE_FONTS.has(node.font.toLowerCase()) && !node.styleName) {
      return {
        ...node,
        styleId: 'InlineCode',
        styleName: 'InlineCode',
      };
    }
  }
  return node;
}

export async function convertDocxToMd(
  buffer: ArrayBuffer,
  sourceFilename = 'document.docx',
  options: Docx2MdOptions = {},
): Promise<Docx2MdResult> {
  const assetMode: AssetMode = options.assetMode ?? 'placeholder';
  const assets: ExtractedAsset[] = [];
  const warnings: string[] = [];
  const createdDirCache = new Set<string>();
  let imageCounter = 0;

  let webdavModule: typeof import('../services/webdav') | null = null;
  if (assetMode === 'webdav') {
    if (!options.webdavConfig || !options.webdavConfig.serverUrl.trim()) {
      throw new Error('已选择 WebDAV 上传模式，但尚未配置 WebDAV 服务器地址。');
    }
    webdavModule = await import('../services/webdav');
  }

  const mammothInput: Record<string, unknown> = {
    arrayBuffer: buffer,
  };
  if (typeof Buffer !== 'undefined') {
    mammothInput.buffer = Buffer.from(buffer);
  }

  options.onProgress?.(`正在解析 ${sourceFilename}...`);

  const result = await mammoth.convertToHtml(
    mammothInput as unknown as { arrayBuffer: ArrayBuffer },
    {
      styleMap: ["r[style-name='InlineCode'] => code"],
      transformDocument: tagMonospaceCodeRuns,
      convertImage: mammoth.images.imgElement(async (image) => {
        imageCounter += 1;
        const ext = MIME_TO_EXT[image.contentType.toLowerCase()] ?? 'bin';
        const filename = `image-${String(imageCounter).padStart(3, '0')}.${ext}`;
        const rawBuf = await image.readAsArrayBuffer();
        const bytes = new Uint8Array(rawBuf);

        const asset: ExtractedAsset = {
          id: `docx-img-${imageCounter}`,
          filename,
          mimeType: image.contentType || 'application/octet-stream',
          data: bytes,
          kind: 'image',
          placeholderPath: `assets/${filename}`,
        };

        if (assetMode === 'strip') {
          assets.push(asset);
          return { src: `__STRIP_IMAGE__:${filename}` };
        }

        if (assetMode === 'base64') {
          assets.push(asset);
          return { src: `data:${asset.mimeType};base64,${uint8ToBase64(bytes)}` };
        }

        if (assetMode === 'webdav' && webdavModule && options.webdavConfig) {
          options.onProgress?.(`正在上传图片 ${filename} 到 WebDAV...`);
          try {
            const uploaded = await webdavModule.uploadAssetToWebDAV(
              options.webdavConfig,
              asset,
              createdDirCache,
            );
            asset.uploadedUrl = uploaded.publicUrl;
            assets.push(asset);
            return { src: uploaded.publicUrl };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            asset.error = msg;
            assets.push(asset);
            warnings.push(`图片 ${filename} 上传 WebDAV 失败（已回退为本地占位路径）：${msg}`);
            return { src: `assets/${filename}` };
          }
        }

        assets.push(asset);
        return { src: `assets/${filename}` };
      }),
    },
  );

  for (const msg of result.messages) {
    if (msg.type === 'warning') {
      warnings.push(msg.message);
    }
  }

  // Extract embedded non-image attachments from word/embeddings/*
  const attachmentLines: string[] = [];
  try {
    const zip = await JSZip.loadAsync(buffer);
    const embeddingEntries = Object.values(zip.files).filter(
      (entry) => !entry.dir && entry.name.startsWith('word/embeddings/'),
    );

    let fileIdx = 0;
    for (const entry of embeddingEntries) {
      fileIdx += 1;
      const baseName = entry.name.split('/').pop() || `attachment-${fileIdx}.bin`;
      const bytes = await entry.async('uint8array');
      const asset: ExtractedAsset = {
        id: `docx-file-${fileIdx}`,
        filename: baseName,
        mimeType: guessMimeFromFilename(baseName),
        data: bytes,
        kind: 'file',
        placeholderPath: `assets/${baseName}`,
      };

      if (assetMode === 'strip') {
        assets.push(asset);
        attachmentLines.push(`- [附件: ${baseName}]`);
      } else if (assetMode === 'webdav' && webdavModule && options.webdavConfig) {
        options.onProgress?.(`正在上传嵌入附件 ${baseName} 到 WebDAV...`);
        try {
          const uploaded = await webdavModule.uploadAssetToWebDAV(
            options.webdavConfig,
            asset,
            createdDirCache,
          );
          asset.uploadedUrl = uploaded.publicUrl;
          assets.push(asset);
          attachmentLines.push(`- [${baseName}](${uploaded.publicUrl})`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          asset.error = msg;
          assets.push(asset);
          warnings.push(`附件 ${baseName} 上传 WebDAV 失败：${msg}`);
          attachmentLines.push(`- [${baseName}](assets/${baseName})`);
        }
      } else {
        assets.push(asset);
        attachmentLines.push(`- [${baseName}](assets/${baseName})`);
      }
    }
  } catch {
    // Non-fatal if zip inspection fails
  }

  const normalizedHtml = normalizeDocxHtmlTables(result.value);
  const turndown = createTurndownService();
  let markdown = turndown.turndown(normalizedHtml);

  // Convert stripped image markers to clean LLM-friendly alt text placeholders
  markdown = markdown.replace(/!\[([^\]]*)\]\(__STRIP_IMAGE__:([^)]+)\)/g, (_m, alt, name) => {
    const label = String(alt || '').trim();
    return label ? `[图片: ${label} (${name})]` : `[图片: ${name}]`;
  });

  if (attachmentLines.length > 0) {
    markdown = `${markdown.trim()}\n\n## 嵌入附件\n\n${attachmentLines.join('\n')}`;
  }

  return {
    markdown: markdown.trim(),
    assets,
    warnings,
  };
}
