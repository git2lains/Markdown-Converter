import Papa from 'papaparse';
import { decodeTextSmart, type TextEncodingOption } from '../utils/encoding';

export type CsvAlignment = 'left' | 'center' | 'right' | 'auto-number';

export interface Csv2MdOptions {
  encoding?: TextEncodingOption;
  delimiter?: '' | ',' | '\t' | ';' | '|';
  firstRowAsHeader?: boolean;
  alignment?: CsvAlignment;
  trimCells?: boolean;
}

export interface Csv2MdResult {
  markdown: string;
  rowCount: number;
  colCount: number;
  detectedEncoding: string;
  detectedDelimiter: string;
}

const NUMERIC_CELL_RE = /^-?[\d,]+(?:\.\d+)?%?$/;

function escapeMarkdownCell(value: string, trim: boolean): string {
  const normalized = trim ? value.trim() : value;
  return normalized.replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>');
}

function alignMarker(align: 'left' | 'center' | 'right'): string {
  switch (align) {
    case 'center':
      return ':---:';
    case 'right':
      return '---:';
    default:
      return ':---';
  }
}

function detectColumnAlignments(
  bodyRows: string[][],
  colCount: number,
  mode: CsvAlignment,
): string[] {
  if (mode !== 'auto-number') {
    const marker = alignMarker(mode);
    return Array.from({ length: colCount }, () => marker);
  }

  return Array.from({ length: colCount }, (_, colIdx) => {
    let nonEmpty = 0;
    let numeric = 0;
    for (const row of bodyRows) {
      const cell = (row[colIdx] ?? '').trim();
      if (!cell) continue;
      nonEmpty += 1;
      if (NUMERIC_CELL_RE.test(cell)) {
        numeric += 1;
      }
    }
    const isNumericCol = nonEmpty > 0 && numeric / nonEmpty >= 0.8;
    return alignMarker(isNumericCol ? 'right' : 'left');
  });
}

export function convertCsvToMd(
  input: ArrayBuffer | string,
  options: Csv2MdOptions = {},
): Csv2MdResult {
  const trimCells = options.trimCells ?? true;
  const firstRowAsHeader = options.firstRowAsHeader ?? true;
  const alignment = options.alignment ?? 'auto-number';

  let text: string;
  let detectedEncoding = 'utf-8';
  if (typeof input === 'string') {
    text = input.replace(/^\uFEFF/, '');
  } else {
    const decoded = decodeTextSmart(input, options.encoding ?? 'auto');
    text = decoded.text;
    detectedEncoding = decoded.detected;
  }

  if (!text.trim()) {
    return {
      markdown: '',
      rowCount: 0,
      colCount: 0,
      detectedEncoding,
      detectedDelimiter: options.delimiter || ',',
    };
  }

  const parsed = Papa.parse<string[]>(text, {
    delimiter: options.delimiter ?? '',
    skipEmptyLines: 'greedy',
  });

  const rows = parsed.data.filter((row) => row.some((cell) => String(cell ?? '').trim() !== ''));
  if (rows.length === 0) {
    return {
      markdown: '',
      rowCount: 0,
      colCount: 0,
      detectedEncoding,
      detectedDelimiter: parsed.meta.delimiter || ',',
    };
  }

  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const normalizedRows = rows.map((row) =>
    Array.from({ length: colCount }, (_, i) => escapeMarkdownCell(String(row[i] ?? ''), trimCells)),
  );

  const header = firstRowAsHeader
    ? normalizedRows[0]
    : Array.from({ length: colCount }, (_, i) => `Column ${i + 1}`);
  const body = firstRowAsHeader ? normalizedRows.slice(1) : normalizedRows;

  const separators = detectColumnAlignments(body, colCount, alignment);

  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${separators.join(' | ')} |`,
    ...body.map((row) => `| ${row.join(' | ')} |`),
  ];

  return {
    markdown: lines.join('\n'),
    rowCount: body.length,
    colCount,
    detectedEncoding,
    detectedDelimiter: parsed.meta.delimiter || ',',
  };
}
