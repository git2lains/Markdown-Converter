import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { convertCsvToMd } from '../src/converters/csv2md';
import { convertDocxToMd, normalizeDocxHtmlTables } from '../src/converters/docx2md';
import { convertMdToCsv } from '../src/converters/md2csv';
import { convertMdToDocx } from '../src/converters/md2docx';
import { convertMdToXlsx } from '../src/converters/md2xlsx';
import { convertXlsxToMd, inspectXlsxWorkbook } from '../src/converters/xlsx2md';
import type { WebDAVConfig } from '../src/types/index';

// Valid 1x1 transparent PNG
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG_1X1_DATA_URI = `data:image/png;base64,${PNG_1X1_BASE64}`;

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

const TEST_WEBDAV: WebDAVConfig = {
  enabled: true,
  serverUrl: 'https://dav.example.com/dav',
  publicBaseUrl: 'https://cdn.example.com/assets',
  username: 'lains',
  password: 'secret-app-password',
  uploadSubdir: 'docs/{date}',
  useProxy: true,
  rememberInBrowser: true,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DOCX <-> Markdown round-trip & WebDAV upload', () => {
  it('normalizes Mammoth table paragraphs and header rows into valid GFM tables', () => {
    const rawHtml =
      '<table><tbody><tr><td><p>Name</p></td><td><p>Score</p><p>Note</p></td></tr><tr><td><p>Alice</p></td><td><p>98</p></td></tr></tbody></table>';
    const normalized = normalizeDocxHtmlTables(rawHtml);
    expect(normalized).toContain('<thead>');
    expect(normalized).toContain('<th>Name</th>');
    expect(normalized).toContain('Score<br>Note');
  });

  it('converts Markdown with headings, tables, and embedded PNG to DOCX and back with WebDAV URL embedding', async () => {
    const sampleMd = [
      '# Quarterly Report',
      '',
      'Summary with **bold** and `inline_code`.',
      '',
      '| Quarter | Revenue |',
      '| :--- | ---: |',
      '| Q1 | 1200 |',
      '| Q2 | 1850 |',
      '',
      `![chart](${PNG_1X1_DATA_URI})`,
    ].join('\n');

    const docxRes = await convertMdToDocx(sampleMd, { title: 'Quarterly Report' });
    expect(docxRes.bytes.byteLength).toBeGreaterThan(1000);
    expect(docxRes.stats.headings).toBe(1);
    expect(docxRes.stats.tables).toBe(1);
    expect(docxRes.stats.images).toBe(1);

    const uploadRequests: { method: string; target: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        const method = headers.get('X-WebDAV-Method') || init?.method || 'GET';
        const target = headers.get('X-WebDAV-Target') || '';
        uploadRequests.push({ method, target });
        return new Response(null, { status: method === 'MKCOL' ? 201 : 201 });
      }),
    );

    const mdRes = await convertDocxToMd(toArrayBuffer(docxRes.bytes), 'report.docx', {
      assetMode: 'webdav',
      webdavConfig: TEST_WEBDAV,
    });

    expect(mdRes.markdown).toContain('# Quarterly Report');
    expect(mdRes.markdown).toContain('**bold**');
    expect(mdRes.markdown).toContain('`inline_code`');
    expect(mdRes.markdown).toMatch(/\|\s*\*{0,2}Quarter\*{0,2}\s*\|\s*\*{0,2}Revenue\*{0,2}\s*\|/);
    expect(mdRes.markdown).toMatch(/\|\s*Q1\s*\|\s*1200\s*\|/);
    expect(mdRes.assets).toHaveLength(1);
    expect(mdRes.assets[0].uploadedUrl).toMatch(/^https:\/\/cdn\.example\.com\/assets\/docs\/\d{4}-\d{2}-\d{2}\/.*image-001\.png$/);
    expect(mdRes.markdown).toContain(mdRes.assets[0].uploadedUrl!);
    expect(uploadRequests.some((r) => r.method === 'MKCOL')).toBe(true);
    expect(uploadRequests.some((r) => r.method === 'PUT')).toBe(true);
  });
});

describe('CSV <-> Markdown round-trip & GB18030 detection', () => {
  it('auto-detects GB18030 CSV bytes and round-trips through md2csv with UTF-8 BOM', () => {
    // GB18030 bytes for: "姓名,城市\n张三,北京\n"
    const gbBytes = new Uint8Array([
      0xd0, 0xd5, 0xc3, 0xfb, 0x2c, 0xb3, 0xc7, 0xca, 0xd0, 0x0a,
      0xd5, 0xc5, 0xc8, 0xfd, 0x2c, 0xb1, 0xb1, 0xbe, 0xa9, 0x0a,
    ]);

    const mdRes = convertCsvToMd(toArrayBuffer(gbBytes), { encoding: 'auto' });
    expect(mdRes.detectedEncoding).toBe('gb18030');
    expect(mdRes.markdown).toContain('| 姓名 | 城市 |');
    expect(mdRes.markdown).toContain('| 张三 | 北京 |');

    const csvOut = convertMdToCsv(mdRes.markdown, { withBom: true });
    expect(csvOut.csvContent.startsWith('\uFEFF')).toBe(true);
    expect(csvOut.csvContent).toContain('姓名,城市');
    expect(csvOut.csvContent).toContain('张三,北京');
  });

  it('escapes pipes, quoted commas, and newlines cleanly', () => {
    const rawCsv = 'Name,Note,Amount\n"Alice, A.","Line1\nLine2 | pipe",100\n';
    const mdRes = convertCsvToMd(rawCsv, { alignment: 'auto-number' });
    expect(mdRes.markdown).toContain('| :--- | :--- | ---: |');
    expect(mdRes.markdown).toContain('Alice, A.');
    expect(mdRes.markdown).toContain('Line1<br>Line2 \\| pipe');
  });
});

describe('XLSX <-> Markdown round-trip & embedded media extraction', () => {
  it('converts multi-table Markdown to multi-sheet XLSX and back with embedded image WebDAV upload', async () => {
    const md = [
      '## Tasks',
      '',
      '| Code | Name | Hours | Link |',
      '| :--- | :--- | ---: | :--- |',
      '| 001 | Build Engine | 12.5 | [GitLab](https://gitlab.com) |',
      '',
      '## Risks',
      '',
      '| Item | Level |',
      '| :--- | :--- |',
      '| CORS | Low |',
    ].join('\n');

    const xlsxRes = convertMdToXlsx(md, { sheetMode: 'multi-sheet', autoDetectNumbers: true });
    expect(xlsxRes.sheetNames).toEqual(['Tasks', 'Risks']);

    // Verify Excel cell types & hyperlink
    const wb = XLSX.read(xlsxRes.bytes, { type: 'array' });
    const tasksSheet = wb.Sheets['Tasks'];
    expect(tasksSheet['A2'].v).toBe('001'); // leading-zero preserved as string
    expect(tasksSheet['C2'].v).toBe(12.5); // numeric preserved as number
    expect(tasksSheet['D2'].l?.Target).toBe('https://gitlab.com');

    // Inject an embedded image into the generated XLSX zip archive to verify xlsx2md media extraction
    const zip = await JSZip.loadAsync(xlsxRes.bytes);
    const pngBytes = Uint8Array.from(atob(PNG_1X1_BASE64), (c) => c.charCodeAt(0));
    zip.file('xl/media/image1.png', pngBytes);
    const modifiedXlsx = await zip.generateAsync({ type: 'arraybuffer' });

    const inspected = await inspectXlsxWorkbook(modifiedXlsx);
    expect(inspected.sheets).toHaveLength(2);
    expect(inspected.embeddedMediaCount).toBe(1);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 201 })),
    );

    const roundTrip = await convertXlsxToMd(modifiedXlsx, {
      assetMode: 'webdav',
      webdavConfig: TEST_WEBDAV,
    });

    expect(roundTrip.sheetsConverted).toEqual(['Tasks', 'Risks']);
    expect(roundTrip.markdown).toContain('## Tasks');
    expect(roundTrip.markdown).toContain('## Risks');
    expect(roundTrip.markdown).toContain('| 001 | Build Engine | 12.5 | GitLab |');
    expect(roundTrip.assets).toHaveLength(1);
    expect(roundTrip.assets[0].uploadedUrl).toMatch(/^https:\/\/cdn\.example\.com\/assets\/docs\/\d{4}-\d{2}-\d{2}\/.*image1\.png$/);
    expect(roundTrip.markdown).toContain(roundTrip.assets[0].uploadedUrl!);
  });
});
