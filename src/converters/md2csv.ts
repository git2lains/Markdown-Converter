import Papa from 'papaparse';
import { extractMarkdownTables, type ExtractedMarkdownTable } from './md-tables';

export interface Md2CsvOptions {
  tableIndex?: number | 'all';
  delimiter?: ',' | '\t' | ';';
  withBom?: boolean;
  fallbackFromLists?: boolean;
}

export interface Md2CsvResult {
  csvContent: string;
  bytes: Uint8Array;
  tables: ExtractedMarkdownTable[];
}

export { extractMarkdownTables };

export function convertMdToCsv(
  markdown: string,
  options: Md2CsvOptions = {},
): Md2CsvResult {
  const delimiter = options.delimiter ?? ',';
  const withBom = options.withBom ?? true;
  const tables = extractMarkdownTables(markdown, {
    fallbackFromLists: options.fallbackFromLists ?? false,
  });

  if (tables.length === 0) {
    throw new Error('未在 Markdown 中检测到 GFM 表格（| col | ...）。');
  }

  const selection = options.tableIndex ?? 0;
  let csvBody: string;

  if (selection === 'all') {
    csvBody = tables
      .map((table) => {
        const matrix = [
          table.headers,
          ...table.rows.map((row) => row.map((cell) => cell.text)),
        ];
        const block = Papa.unparse(matrix, { delimiter });
        return tables.length > 1 ? `# ${table.title}\n${block}` : block;
      })
      .join('\n\n');
  } else {
    const idx = Math.max(0, Math.min(selection, tables.length - 1));
    const table = tables[idx];
    const matrix = [
      table.headers,
      ...table.rows.map((row) => row.map((cell) => cell.text)),
    ];
    csvBody = Papa.unparse(matrix, { delimiter });
  }

  const finalCsv = withBom ? `\uFEFF${csvBody}` : csvBody;
  const bytes = new TextEncoder().encode(finalCsv);

  return {
    csvContent: finalCsv,
    bytes,
    tables,
  };
}
