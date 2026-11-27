import * as XLSX from 'xlsx';
import { extractMarkdownTables, type ExtractedMarkdownTable } from './md-tables';

export interface Md2XlsxOptions {
  sheetMode?: 'multi-sheet' | 'single-sheet';
  autoDetectNumbers?: boolean;
  fallbackFromLists?: boolean;
}

export interface Md2XlsxResult {
  bytes: Uint8Array;
  sheetNames: string[];
  tableCount: number;
  tables: ExtractedMarkdownTable[];
}

const STRICT_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

function sanitizeSheetName(raw: string, usedNames: Set<string>, fallbackIdx: number): string {
  // Excel forbids : \ / ? * [ ] and limits sheet names to 31 chars
  let base = raw.replace(/[:\\/?*\[\]]/g, '_').trim() || `Sheet${fallbackIdx + 1}`;
  base = base.slice(0, 31);
  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate)) {
    const tag = `_${suffix}`;
    candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
    suffix += 1;
  }
  usedNames.add(candidate);
  return candidate;
}

function displayWidth(str: string): number {
  let w = 0;
  for (const ch of str) {
    w += ch.charCodeAt(0) > 0x7f ? 2 : 1;
  }
  return w;
}

function toTypedValue(text: string, autoDetectNumbers: boolean): string | number {
  if (!autoDetectNumbers) return text;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 15) return text;
  if (STRICT_NUMBER_RE.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) {
      return num;
    }
  }
  return text;
}

function buildWorksheetFromMatrix(
  headers: string[],
  rows: { text: string; linkUrl?: string }[][],
  autoDetectNumbers: boolean,
): XLSX.WorkSheet {
  const aoa: (string | number)[][] = [
    headers,
    ...rows.map((row) =>
      row.map((cell) => (cell.linkUrl ? cell.text : toTypedValue(cell.text, autoDetectNumbers))),
    ),
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Attach Excel clickable hyperlinks
  rows.forEach((row, rIdx) => {
    row.forEach((cell, cIdx) => {
      if (cell.linkUrl) {
        const addr = XLSX.utils.encode_cell({ r: rIdx + 1, c: cIdx });
        if (ws[addr]) {
          ws[addr].l = { Target: cell.linkUrl };
        }
      }
    });
  });

  // Auto-calculate column widths accounting for CJK characters
  const colWidths = headers.map((h, cIdx) => {
    let maxW = displayWidth(h);
    for (const row of rows) {
      const cellText = row[cIdx]?.text ?? '';
      for (const line of cellText.split('\n')) {
        maxW = Math.max(maxW, displayWidth(line));
      }
    }
    return { wch: Math.min(50, Math.max(10, maxW + 3)) };
  });
  ws['!cols'] = colWidths;

  return ws;
}

export function convertMdToXlsx(
  markdown: string,
  options: Md2XlsxOptions = {},
): Md2XlsxResult {
  const sheetMode = options.sheetMode ?? 'multi-sheet';
  const autoDetectNumbers = options.autoDetectNumbers ?? true;
  const tables = extractMarkdownTables(markdown, {
    fallbackFromLists: options.fallbackFromLists ?? false,
  });

  if (tables.length === 0) {
    throw new Error('未在 Markdown 中检测到 GFM 表格（| col | ...）。');
  }

  const wb = XLSX.utils.book_new();
  const sheetNames: string[] = [];
  const usedNames = new Set<string>();

  if (sheetMode === 'multi-sheet' || tables.length === 1) {
    tables.forEach((table, idx) => {
      const sheetName = sanitizeSheetName(table.title, usedNames, idx);
      const ws = buildWorksheetFromMatrix(table.headers, table.rows, autoDetectNumbers);
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
      sheetNames.push(sheetName);
    });
  } else {
    const combinedAoa: (string | number)[][] = [];
    const linkCoords: { r: number; c: number; url: string }[] = [];
    let maxCols = 1;

    tables.forEach((table, tIdx) => {
      if (tIdx > 0) combinedAoa.push([]);
      combinedAoa.push([table.title]);
      combinedAoa.push(table.headers);
      maxCols = Math.max(maxCols, table.headers.length);

      for (const row of table.rows) {
        const rIdx = combinedAoa.length;
        maxCols = Math.max(maxCols, row.length);
        combinedAoa.push(
          row.map((cell, cIdx) => {
            if (cell.linkUrl) {
              linkCoords.push({ r: rIdx, c: cIdx, url: cell.linkUrl });
              return cell.text;
            }
            return toTypedValue(cell.text, autoDetectNumbers);
          }),
        );
      }
    });

    const ws = XLSX.utils.aoa_to_sheet(combinedAoa);
    for (const link of linkCoords) {
      const addr = XLSX.utils.encode_cell({ r: link.r, c: link.c });
      if (ws[addr]) {
        ws[addr].l = { Target: link.url };
      }
    }
    ws['!cols'] = Array.from({ length: maxCols }, (_, cIdx) => {
      let maxW = 10;
      for (const row of combinedAoa) {
        const val = row[cIdx];
        if (val !== undefined) {
          maxW = Math.max(maxW, displayWidth(String(val)));
        }
      }
      return { wch: Math.min(50, maxW + 3) };
    });

    const sheetName = 'Combined';
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    sheetNames.push(sheetName);
  }

  const outArray = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return {
    bytes: new Uint8Array(outArray),
    sheetNames,
    tableCount: tables.length,
    tables,
  };
}
