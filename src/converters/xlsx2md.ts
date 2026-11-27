import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { AssetMode, ExtractedAsset, WebDAVConfig } from '../types/index';

export interface XlsxSheetInfo {
  name: string;
  rowCount: number;
  colCount: number;
}

export interface XlsxInspectResult {
  sheets: XlsxSheetInfo[];
  embeddedMediaCount: number;
}

export interface Xlsx2MdOptions {
  selectedSheets?: string[];
  expandMerges?: boolean;
  skipEmptyRows?: boolean;
  assetMode?: AssetMode;
  webdavConfig?: WebDAVConfig;
  onProgress?: (message: string) => void;
}

export interface Xlsx2MdResult {
  markdown: string;
  sheetsConverted: string[];
  assets: ExtractedAsset[];
  warnings: string[];
}

interface AnchoredMedia {
  sheetName: string;
  row: number;
  col: number;
  mediaPath: string;
}

function extToMime(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
    emf: 'image/x-emf',
    wmf: 'image/x-wmf',
  };
  return map[ext] || 'application/octet-stream';
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function resolveZipTarget(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/^\/+/, '');
  if (target.startsWith('/')) {
    return cleanTarget;
  }
  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  for (const part of cleanTarget.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') baseParts.pop();
    else baseParts.push(part);
  }
  return baseParts.join('/');
}

function parseRelationships(xmlText: string): Map<string, string> {
  const map = new Map<string, string>();
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const rels = Array.from(doc.getElementsByTagName('Relationship'));
  for (const rel of rels) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    if (id && target) {
      map.set(id, target);
    }
  }
  return map;
}

function getElementsByLocalName(parent: Document | Element, localName: string): Element[] {
  const result: Element[] = [];
  const all = parent.getElementsByTagName('*');
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (el.localName === localName || el.tagName.endsWith(`:${localName}`) || el.tagName === localName) {
      result.push(el);
    }
  }
  return result;
}

interface ExtractedXlsxMediaMap {
  anchoredBySheet: Map<string, AnchoredMedia[]>;
  dispImgById: Map<string, string>;
  allMediaPaths: string[];
}

async function extractXlsxMediaMap(buffer: ArrayBuffer): Promise<ExtractedXlsxMediaMap> {
  const anchoredBySheet = new Map<string, AnchoredMedia[]>();
  const dispImgById = new Map<string, string>();
  const allMediaPaths: string[] = [];

  try {
    const zip = await JSZip.loadAsync(buffer);
    for (const path of Object.keys(zip.files)) {
      if (!zip.files[path].dir && path.startsWith('xl/media/')) {
        allMediaPaths.push(path);
      }
    }

    if (allMediaPaths.length === 0) {
      return { anchoredBySheet, dispImgById, allMediaPaths };
    }

    // 1. Parse workbook.xml + workbook.xml.rels to map sheet names -> worksheet XML paths
    const workbookXmlEntry = zip.file('xl/workbook.xml');
    const workbookRelsEntry = zip.file('xl/_rels/workbook.xml.rels');

    if (workbookXmlEntry && workbookRelsEntry) {
      const wbDoc = new DOMParser().parseFromString(
        await workbookXmlEntry.async('text'),
        'application/xml',
      );
      const wbRels = parseRelationships(await workbookRelsEntry.async('text'));
      const sheetEls = getElementsByLocalName(wbDoc, 'sheet');

      for (const sheetEl of sheetEls) {
        const sheetName = sheetEl.getAttribute('name') || '';
        const rId =
          sheetEl.getAttribute('r:id') ||
          sheetEl.getAttributeNS(
            'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
            'id',
          );
        if (!sheetName || !rId) continue;

        const sheetTarget = wbRels.get(rId);
        if (!sheetTarget) continue;
        const sheetPath = resolveZipTarget('xl', sheetTarget);
        const sheetDir = sheetPath.slice(0, sheetPath.lastIndexOf('/'));
        const sheetFile = sheetPath.slice(sheetPath.lastIndexOf('/') + 1);
        const sheetRelsPath = `${sheetDir}/_rels/${sheetFile}.rels`;
        const sheetRelsEntry = zip.file(sheetRelsPath);
        if (!sheetRelsEntry) continue;

        const sheetRels = parseRelationships(await sheetRelsEntry.async('text'));
        for (const [, target] of sheetRels.entries()) {
          if (!target.includes('drawing')) continue;
          const drawingPath = resolveZipTarget(sheetDir, target);
          const drawingEntry = zip.file(drawingPath);
          if (!drawingEntry) continue;

          const drawingDir = drawingPath.slice(0, drawingPath.lastIndexOf('/'));
          const drawingFile = drawingPath.slice(drawingPath.lastIndexOf('/') + 1);
          const drawingRelsEntry = zip.file(`${drawingDir}/_rels/${drawingFile}.rels`);
          if (!drawingRelsEntry) continue;

          const drawingRels = parseRelationships(await drawingRelsEntry.async('text'));
          const drawingDoc = new DOMParser().parseFromString(
            await drawingEntry.async('text'),
            'application/xml',
          );

          const anchors = [
            ...getElementsByLocalName(drawingDoc, 'twoCellAnchor'),
            ...getElementsByLocalName(drawingDoc, 'oneCellAnchor'),
          ];

          for (const anchor of anchors) {
            const fromEl = getElementsByLocalName(anchor, 'from')[0];
            const colText = fromEl ? getElementsByLocalName(fromEl, 'col')[0]?.textContent : '0';
            const rowText = fromEl ? getElementsByLocalName(fromEl, 'row')[0]?.textContent : '0';
            const blipEl = getElementsByLocalName(anchor, 'blip')[0];
            const embedId =
              blipEl?.getAttribute('r:embed') ||
              blipEl?.getAttributeNS(
                'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
                'embed',
              );

            if (!embedId) continue;
            const mediaTarget = drawingRels.get(embedId);
            if (!mediaTarget) continue;
            const mediaPath = resolveZipTarget(drawingDir, mediaTarget);
            if (!zip.file(mediaPath)) continue;

            const list = anchoredBySheet.get(sheetName) ?? [];
            list.push({
              sheetName,
              row: Math.max(0, Number.parseInt(rowText || '0', 10) || 0),
              col: Math.max(0, Number.parseInt(colText || '0', 10) || 0),
              mediaPath,
            });
            anchoredBySheet.set(sheetName, list);
          }
        }
      }
    }

    // 2. Parse WPS / Excel cellimages.xml for DISPIMG("ID_...", 1) formulas
    const cellImagesEntry = zip.file('xl/cellimages.xml');
    const cellImagesRelsEntry = zip.file('xl/_rels/cellimages.xml.rels');
    if (cellImagesEntry && cellImagesRelsEntry) {
      const ciRels = parseRelationships(await cellImagesRelsEntry.async('text'));
      const ciDoc = new DOMParser().parseFromString(
        await cellImagesEntry.async('text'),
        'application/xml',
      );
      const cellImages = getElementsByLocalName(ciDoc, 'cellImage');
      for (const ci of cellImages) {
        const cNvPr = getElementsByLocalName(ci, 'cNvPr')[0];
        const imgId = cNvPr?.getAttribute('name') || '';
        const blip = getElementsByLocalName(ci, 'blip')[0];
        const embedId =
          blip?.getAttribute('r:embed') ||
          blip?.getAttributeNS(
            'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
            'embed',
          );
        if (imgId && embedId) {
          const target = ciRels.get(embedId);
          if (target) {
            const mediaPath = resolveZipTarget('xl', target);
            if (zip.file(mediaPath)) {
              dispImgById.set(imgId, mediaPath);
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }

  return { anchoredBySheet, dispImgById, allMediaPaths };
}

export async function inspectXlsxWorkbook(buffer: ArrayBuffer): Promise<XlsxInspectResult> {
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheets: XlsxSheetInfo[] = wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const ref = ws?.['!ref'];
    if (!ref) return { name, rowCount: 0, colCount: 0 };
    const range = XLSX.utils.decode_range(ref);
    return {
      name,
      rowCount: range.e.r - range.s.r + 1,
      colCount: range.e.c - range.s.c + 1,
    };
  });

  let embeddedMediaCount = 0;
  try {
    const zip = await JSZip.loadAsync(buffer);
    embeddedMediaCount = Object.keys(zip.files).filter(
      (p) => !zip.files[p].dir && p.startsWith('xl/media/'),
    ).length;
  } catch {
    embeddedMediaCount = 0;
  }

  return { sheets, embeddedMediaCount };
}

function escapeMdCell(value: string): string {
  return value.trim().replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>');
}

export async function convertXlsxToMd(
  buffer: ArrayBuffer,
  options: Xlsx2MdOptions = {},
): Promise<Xlsx2MdResult> {
  const wb = XLSX.read(buffer, {
    type: 'array',
    cellFormula: true,
    cellNF: true,
    cellText: true,
  });

  const expandMerges = options.expandMerges ?? true;
  const skipEmptyRows = options.skipEmptyRows ?? true;
  const assetMode: AssetMode = options.assetMode ?? 'placeholder';
  const targetSheets = options.selectedSheets?.length
    ? wb.SheetNames.filter((n) => options.selectedSheets?.includes(n))
    : wb.SheetNames;

  const warnings: string[] = [];
  const assets: ExtractedAsset[] = [];
  const createdDirCache = new Set<string>();

  let webdavModule: typeof import('../services/webdav') | null = null;
  if (assetMode === 'webdav') {
    if (!options.webdavConfig || !options.webdavConfig.serverUrl.trim()) {
      throw new Error('已选择 WebDAV 上传模式，但尚未配置 WebDAV 服务器地址。');
    }
    webdavModule = await import('../services/webdav');
  }

  const mediaMap = await extractXlsxMediaMap(buffer);
  const zip = mediaMap.allMediaPaths.length > 0 ? await JSZip.loadAsync(buffer) : null;
  const resolvedMediaMarkdown = new Map<string, string>();
  const usedMediaPaths = new Set<string>();

  async function resolveMediaMarkdown(mediaPath: string): Promise<string> {
    usedMediaPaths.add(mediaPath);
    const cached = resolvedMediaMarkdown.get(mediaPath);
    if (cached !== undefined) return cached;

    const rawName = mediaPath.split('/').pop() || 'excel-image.png';
    const mimeType = extToMime(rawName);
    const entry = zip?.file(mediaPath);
    if (!entry) return `[图片: ${rawName}]`;

    const bytes = await entry.async('uint8array');
    const asset: ExtractedAsset = {
      id: `xlsx-media-${assets.length + 1}`,
      filename: rawName,
      mimeType,
      data: bytes,
      kind: 'image',
      placeholderPath: `assets/${rawName}`,
    };

    let mdRef: string;
    if (assetMode === 'strip') {
      mdRef = `[图片: ${rawName}]`;
    } else if (assetMode === 'base64') {
      mdRef = `![${rawName}](data:${mimeType};base64,${uint8ToBase64(bytes)})`;
    } else if (assetMode === 'webdav' && webdavModule && options.webdavConfig) {
      options.onProgress?.(`正在上传工作表图片 ${rawName} 到 WebDAV...`);
      try {
        const uploaded = await webdavModule.uploadAssetToWebDAV(
          options.webdavConfig,
          asset,
          createdDirCache,
        );
        asset.uploadedUrl = uploaded.publicUrl;
        mdRef = `![${rawName}](${uploaded.publicUrl})`;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        asset.error = msg;
        warnings.push(`图片 ${rawName} 上传 WebDAV 失败：${msg}`);
        mdRef = `![${rawName}](assets/${rawName})`;
      }
    } else {
      mdRef = `![${rawName}](assets/${rawName})`;
    }

    assets.push(asset);
    resolvedMediaMarkdown.set(mediaPath, mdRef);
    return mdRef;
  }

  const sections: string[] = [];
  const sheetsConverted: string[] = [];

  for (const sheetName of targetSheets) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;

    const ref = ws['!ref'];
    const anchoredList = mediaMap.anchoredBySheet.get(sheetName) ?? [];
    if (!ref && anchoredList.length === 0) {
      continue;
    }

    const range = ref ? XLSX.utils.decode_range(ref) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
    let maxRow = range.e.r;
    let maxCol = range.e.c;
    for (const item of anchoredList) {
      maxRow = Math.max(maxRow, item.row);
      maxCol = Math.max(maxCol, item.col);
    }

    const rowOffset = range.s.r;
    const colOffset = range.s.c;
    const totalRows = maxRow - rowOffset + 1;
    const totalCols = maxCol - colOffset + 1;
    const grid: string[][] = Array.from({ length: totalRows }, () =>
      Array.from({ length: totalCols }, () => ''),
    );

    for (let r = rowOffset; r <= maxRow; r += 1) {
      for (let c = colOffset; c <= maxCol; c += 1) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr] as XLSX.CellObject | undefined;
        if (!cell) continue;

        // Check WPS / Excel DISPIMG("ID_...", 1)
        const formulaOrVal = `${cell.f ?? ''} ${cell.v ?? ''}`;
        const dispMatch = formulaOrVal.match(/DISPIMG\(\s*"([^"]+)"/i);
        if (dispMatch && mediaMap.dispImgById.has(dispMatch[1])) {
          const mediaPath = mediaMap.dispImgById.get(dispMatch[1])!;
          grid[r - rowOffset][c - colOffset] = await resolveMediaMarkdown(mediaPath);
          continue;
        }

        const display = cell.w ?? (cell.v !== undefined && cell.v !== null ? String(cell.v) : '');
        grid[r - rowOffset][c - colOffset] = display;
      }
    }

    // Expand merged cells so header groups and grouped labels aren't lost
    if (expandMerges && Array.isArray(ws['!merges'])) {
      for (const merge of ws['!merges']) {
        const topVal = grid[merge.s.r - rowOffset]?.[merge.s.c - colOffset] ?? '';
        if (!topVal) continue;
        for (let r = merge.s.r; r <= merge.e.r; r += 1) {
          for (let c = merge.s.c; c <= merge.e.c; c += 1) {
            const rr = r - rowOffset;
            const cc = c - colOffset;
            if (grid[rr] && grid[rr][cc] === '') {
              grid[rr][cc] = topVal;
            }
          }
        }
      }
    }

    // Inject floating drawing images into their anchored (row, col) cells
    for (const item of anchoredList) {
      const rr = item.row - rowOffset;
      const cc = item.col - colOffset;
      if (rr >= 0 && rr < grid.length && cc >= 0 && cc < totalCols) {
        const imgMd = await resolveMediaMarkdown(item.mediaPath);
        grid[rr][cc] = grid[rr][cc] ? `${grid[rr][cc]}<br>${imgMd}` : imgMd;
      }
    }

    const filteredRows = skipEmptyRows
      ? grid.filter((row) => row.some((cell) => cell.trim() !== ''))
      : grid;

    if (filteredRows.length === 0) continue;

    // Trim trailing completely empty columns
    let effectiveCols = totalCols;
    while (
      effectiveCols > 1 &&
      filteredRows.every((row) => (row[effectiveCols - 1] ?? '').trim() === '')
    ) {
      effectiveCols -= 1;
    }

    const normalized = filteredRows.map((row) =>
      Array.from({ length: effectiveCols }, (_, i) => escapeMdCell(row[i] ?? '')),
    );

    const header = normalized[0];
    const body = normalized.slice(1);
    const sep = Array.from({ length: effectiveCols }, () => ':---');
    const tableLines = [
      `## ${sheetName}`,
      '',
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...body.map((r) => `| ${r.join(' | ')} |`),
    ];

    sections.push(tableLines.join('\n'));
    sheetsConverted.push(sheetName);
  }

  // Catch any unanchored media files present in xl/media/*
  const unmappedMedia = mediaMap.allMediaPaths.filter((p) => !usedMediaPaths.has(p));
  if (unmappedMedia.length > 0) {
    const extraRefs: string[] = [];
    for (const path of unmappedMedia) {
      extraRefs.push(`- ${await resolveMediaMarkdown(path)}`);
    }
    sections.push(`## 工作簿嵌入图片\n\n${extraRefs.join('\n')}`);
  }

  return {
    markdown: sections.join('\n\n'),
    sheetsConverted,
    assets,
    warnings,
  };
}
