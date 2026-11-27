import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type ParagraphChild,
} from 'docx';
import { marked, type Token, type Tokens } from 'marked';

export interface Md2DocxOptions {
  title?: string;
  fetchRemoteImages?: boolean;
}

export interface Md2DocxResult {
  bytes: Uint8Array;
  stats: {
    headings: number;
    paragraphs: number;
    tables: number;
    codeBlocks: number;
    images: number;
  };
  warnings: string[];
}

type SupportedRasterType = 'png' | 'jpg' | 'gif' | 'bmp';

interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  strike?: boolean;
  code?: boolean;
}

const HEADING_MAP = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

function decodeBase64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function detectImageTypeFromMimeOrBytes(
  mimeHint: string,
  bytes: Uint8Array,
): SupportedRasterType | null {
  const m = mimeHint.toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('gif')) return 'gif';
  if (m.includes('bmp')) return 'bmp';

  // Sniff magic bytes
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return 'gif';
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp';
  }
  return null;
}

function parseRasterDimensions(
  bytes: Uint8Array,
  type: SupportedRasterType,
): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (type === 'png' && bytes.length >= 24) {
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { width, height };
  }

  if (type === 'gif' && bytes.length >= 10) {
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    if (width > 0 && height > 0) return { width, height };
  }

  if (type === 'bmp' && bytes.length >= 26) {
    const width = Math.abs(view.getInt32(18, true));
    const height = Math.abs(view.getInt32(22, true));
    if (width > 0 && height > 0) return { width, height };
  }

  if (type === 'jpg' && bytes.length >= 4) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9) continue;
      if (offset + 2 > bytes.length) break;
      const segLen = view.getUint16(offset, false);
      if (marker >= 0xc0 && marker <= 0xc3 && offset + 7 < bytes.length) {
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        if (width > 0 && height > 0) return { width, height };
      }
      if (segLen < 2) break;
      offset += segLen;
    }
  }

  return { width: 420, height: 260 };
}

function fitWidth(width: number, height: number, maxWidth = 520): { width: number; height: number } {
  if (width <= maxWidth) return { width, height };
  const ratio = maxWidth / width;
  return {
    width: maxWidth,
    height: Math.max(1, Math.round(height * ratio)),
  };
}

async function resolveImageChild(
  tok: Tokens.Image,
  fetchRemoteImages: boolean,
  warnings: string[],
): Promise<{ child: ParagraphChild; embedded: boolean }> {
  const src = tok.href?.trim() ?? '';
  const alt = tok.text || 'image';

  try {
    let bytes: Uint8Array | null = null;
    let mime = '';

    const dataMatch = src.match(/^data:([^;]+);base64,(.+)$/i);
    if (dataMatch) {
      mime = dataMatch[1];
      bytes = decodeBase64ToUint8(dataMatch[2]);
    } else if (fetchRemoteImages && /^https?:\/\//i.test(src)) {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      mime = res.headers.get('Content-Type') ?? '';
      bytes = new Uint8Array(await res.arrayBuffer());
    }

    if (bytes) {
      const rasterType = detectImageTypeFromMimeOrBytes(mime, bytes);
      if (rasterType) {
        const dims = parseRasterDimensions(bytes, rasterType);
        const fitted = fitWidth(dims.width, dims.height);
        return {
          embedded: true,
          child: new ImageRun({
            type: rasterType,
            data: bytes,
            transformation: fitted,
          }),
        };
      }
    }
  } catch (err) {
    warnings.push(`图片 "${alt}" 无法嵌入 DOCX（已保留链接）：${err instanceof Error ? err.message : String(err)}`);
  }

  if (/^https?:\/\//i.test(src)) {
    return {
      embedded: false,
      child: new ExternalHyperlink({
        link: src,
        children: [
          new TextRun({
            text: `[图片: ${alt}]`,
            style: 'Hyperlink',
            color: '2563EB',
            underline: {},
          }),
        ],
      }),
    };
  }

  return {
    embedded: false,
    child: new TextRun({ text: `[图片: ${alt}${src ? ` (${src})` : ''}]`, italics: true, color: '64748B' }),
  };
}

async function convertInlineTokens(
  tokens: Token[] | undefined,
  style: InlineStyle,
  fetchRemoteImages: boolean,
  warnings: string[],
  stats: Md2DocxResult['stats'],
): Promise<ParagraphChild[]> {
  if (!tokens || tokens.length === 0) return [];
  const children: ParagraphChild[] = [];

  for (const tok of tokens) {
    switch (tok.type) {
      case 'text': {
        const textTok = tok as Tokens.Text;
        if (textTok.tokens && textTok.tokens.length > 0) {
          children.push(
            ...(await convertInlineTokens(textTok.tokens, style, fetchRemoteImages, warnings, stats)),
          );
        } else {
          const parts = textTok.text.split('\n');
          parts.forEach((part, idx) => {
            if (idx > 0) children.push(new TextRun({ break: 1 }));
            if (part) {
              children.push(
                new TextRun({
                  text: part,
                  bold: style.bold,
                  italics: style.italics,
                  strike: style.strike,
                }),
              );
            }
          });
        }
        break;
      }
      case 'escape':
        children.push(
          new TextRun({
            text: (tok as Tokens.Escape).text,
            bold: style.bold,
            italics: style.italics,
            strike: style.strike,
          }),
        );
        break;
      case 'strong':
        children.push(
          ...(await convertInlineTokens(
            (tok as Tokens.Strong).tokens,
            { ...style, bold: true },
            fetchRemoteImages,
            warnings,
            stats,
          )),
        );
        break;
      case 'em':
        children.push(
          ...(await convertInlineTokens(
            (tok as Tokens.Em).tokens,
            { ...style, italics: true },
            fetchRemoteImages,
            warnings,
            stats,
          )),
        );
        break;
      case 'del':
        children.push(
          ...(await convertInlineTokens(
            (tok as Tokens.Del).tokens,
            { ...style, strike: true },
            fetchRemoteImages,
            warnings,
            stats,
          )),
        );
        break;
      case 'codespan':
        children.push(
          new TextRun({
            text: (tok as Tokens.Codespan).text,
            font: 'Consolas',
            bold: style.bold,
            italics: style.italics,
            shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
          }),
        );
        break;
      case 'br':
        children.push(new TextRun({ break: 1 }));
        break;
      case 'link': {
        const linkTok = tok as Tokens.Link;
        const inner = await convertInlineTokens(
          linkTok.tokens,
          style,
          fetchRemoteImages,
          warnings,
          stats,
        );
        const styledInner = inner.map((c) =>
          c instanceof TextRun
            ? new TextRun({ text: linkTok.text || linkTok.href, color: '2563EB', underline: {} })
            : c,
        );
        if (/^https?:\/\/|^mailto:/i.test(linkTok.href)) {
          children.push(
            new ExternalHyperlink({
              link: linkTok.href,
              children: styledInner.length > 0 ? styledInner : [new TextRun({ text: linkTok.href, color: '2563EB', underline: {} })],
            }),
          );
        } else {
          children.push(...inner);
        }
        break;
      }
      case 'image': {
        const resolved = await resolveImageChild(tok as Tokens.Image, fetchRemoteImages, warnings);
        if (resolved.embedded) stats.images += 1;
        children.push(resolved.child);
        break;
      }
      case 'html': {
        const htmlRaw = (tok as Tokens.HTML).raw;
        if (/^<br\s*\/?>$/i.test(htmlRaw.trim())) {
          children.push(new TextRun({ break: 1 }));
        } else {
          children.push(new TextRun({ text: htmlRaw }));
        }
        break;
      }
      default: {
        const raw = 'raw' in tok && typeof tok.raw === 'string' ? tok.raw : '';
        if (raw) children.push(new TextRun({ text: raw }));
      }
    }
  }

  return children;
}

function mapAlignment(align: 'center' | 'left' | 'right' | null): (typeof AlignmentType)[keyof typeof AlignmentType] {
  switch (align) {
    case 'center':
      return AlignmentType.CENTER;
    case 'right':
      return AlignmentType.RIGHT;
    default:
      return AlignmentType.LEFT;
  }
}

async function convertBlockTokens(
  tokens: Token[],
  fetchRemoteImages: boolean,
  warnings: string[],
  stats: Md2DocxResult['stats'],
  quoteDepth = 0,
): Promise<(Paragraph | Table)[]> {
  const blocks: (Paragraph | Table)[] = [];

  for (const tok of tokens) {
    switch (tok.type) {
      case 'space':
        break;

      case 'heading': {
        const h = tok as Tokens.Heading;
        stats.headings += 1;
        const level = HEADING_MAP[Math.min(Math.max(h.depth, 1), 6) - 1];
        const children = await convertInlineTokens(h.tokens, {}, fetchRemoteImages, warnings, stats);
        blocks.push(
          new Paragraph({
            heading: level,
            spacing: { before: 240, after: 120 },
            children,
          }),
        );
        break;
      }

      case 'paragraph': {
        const p = tok as Tokens.Paragraph;
        stats.paragraphs += 1;
        const children = await convertInlineTokens(p.tokens, {}, fetchRemoteImages, warnings, stats);
        const opts: IParagraphOptions = {
          spacing: { after: 140, line: 276 },
          children,
        };
        if (quoteDepth > 0) {
          blocks.push(
            new Paragraph({
              ...opts,
              indent: { left: 360 * quoteDepth },
              border: {
                left: { color: '94A3B8', size: 18, space: 10, style: BorderStyle.SINGLE },
              },
            }),
          );
        } else {
          blocks.push(new Paragraph(opts));
        }
        break;
      }

      case 'code': {
        const c = tok as Tokens.Code;
        stats.codeBlocks += 1;
        const codeLines = c.text.replace(/\r\n/g, '\n').split('\n');
        const runs: ParagraphChild[] = [];
        codeLines.forEach((line, idx) => {
          if (idx > 0) runs.push(new TextRun({ break: 1 }));
          runs.push(
            new TextRun({
              text: line || ' ',
              font: 'Consolas',
              size: 19,
            }),
          );
        });
        blocks.push(
          new Paragraph({
            spacing: { before: 120, after: 160, line: 240 },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
            border: {
              top: { color: 'CBD5E1', size: 6, space: 6, style: BorderStyle.SINGLE },
              bottom: { color: 'CBD5E1', size: 6, space: 6, style: BorderStyle.SINGLE },
              left: { color: 'CBD5E1', size: 6, space: 8, style: BorderStyle.SINGLE },
              right: { color: 'CBD5E1', size: 6, space: 8, style: BorderStyle.SINGLE },
            },
            children: runs,
          }),
        );
        break;
      }

      case 'blockquote': {
        const bq = tok as Tokens.Blockquote;
        blocks.push(
          ...(await convertBlockTokens(
            bq.tokens,
            fetchRemoteImages,
            warnings,
            stats,
            quoteDepth + 1,
          )),
        );
        break;
      }

      case 'list': {
        const list = tok as Tokens.List;
        const startNum = typeof list.start === 'number' ? list.start : 1;

        const renderList = async (l: Tokens.List, depth: number, baseIndex: number) => {
          for (let idx = 0; idx < l.items.length; idx += 1) {
            const item = l.items[idx];
            const prefixText = item.task
              ? item.checked
                ? '☑ '
                : '☐ '
              : l.ordered
                ? `${baseIndex + idx}. `
                : '• ';

            const inlineParts: Token[] = [];
            const nestedLists: Tokens.List[] = [];
            for (const sub of item.tokens) {
              if (sub.type === 'list') {
                nestedLists.push(sub as Tokens.List);
              } else if (sub.type === 'text' && (sub as Tokens.Text).tokens) {
                inlineParts.push(...((sub as Tokens.Text).tokens ?? []));
              } else if (sub.type === 'paragraph') {
                inlineParts.push(...(sub as Tokens.Paragraph).tokens);
              } else {
                inlineParts.push(sub);
              }
            }

            const children = await convertInlineTokens(
              inlineParts,
              {},
              fetchRemoteImages,
              warnings,
              stats,
            );
            blocks.push(
              new Paragraph({
                indent: { left: 360 * (depth + 1), hanging: 200 },
                spacing: { after: 80, line: 260 },
                children: [new TextRun({ text: prefixText, bold: l.ordered }), ...children],
              }),
            );

            for (const nested of nestedLists) {
              await renderList(
                nested,
                depth + 1,
                typeof nested.start === 'number' ? nested.start : 1,
              );
            }
          }
        };

        await renderList(list, 0, startNum);
        break;
      }

      case 'table': {
        const t = tok as Tokens.Table;
        stats.tables += 1;
        const cellBorder = {
          top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
          bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
          left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
          right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        };

        const headerCells = await Promise.all(
          t.header.map(async (cell, colIdx) => {
            const children = await convertInlineTokens(
              cell.tokens,
              { bold: true },
              fetchRemoteImages,
              warnings,
              stats,
            );
            return new TableCell({
              shading: { type: ShadingType.CLEAR, fill: 'EFF6FF' },
              borders: cellBorder,
              children: [
                new Paragraph({
                  alignment: mapAlignment(t.align[colIdx] ?? null),
                  spacing: { before: 60, after: 60 },
                  children,
                }),
              ],
            });
          }),
        );

        const bodyRows = await Promise.all(
          t.rows.map(async (row) => {
            const cells = await Promise.all(
              row.map(async (cell, colIdx) => {
                const children = await convertInlineTokens(
                  cell.tokens,
                  {},
                  fetchRemoteImages,
                  warnings,
                  stats,
                );
                return new TableCell({
                  borders: cellBorder,
                  children: [
                    new Paragraph({
                      alignment: mapAlignment(t.align[colIdx] ?? null),
                      spacing: { before: 60, after: 60 },
                      children,
                    }),
                  ],
                });
              }),
            );
            return new TableRow({ children: cells });
          }),
        );

        blocks.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [new TableRow({ tableHeader: true, children: headerCells }), ...bodyRows],
          }),
        );
        blocks.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
        break;
      }

      case 'hr':
        blocks.push(
          new Paragraph({
            spacing: { before: 140, after: 140 },
            border: {
              bottom: { color: 'CBD5E1', size: 8, space: 1, style: BorderStyle.SINGLE },
            },
            children: [],
          }),
        );
        break;

      default: {
        const raw = 'raw' in tok && typeof tok.raw === 'string' ? tok.raw.trim() : '';
        if (raw) {
          blocks.push(
            new Paragraph({
              spacing: { after: 120 },
              children: [new TextRun({ text: raw })],
            }),
          );
        }
      }
    }
  }

  return blocks;
}

export async function convertMdToDocx(
  markdown: string,
  options: Md2DocxOptions = {},
): Promise<Md2DocxResult> {
  const fetchRemoteImages = options.fetchRemoteImages ?? true;
  const warnings: string[] = [];
  const stats = {
    headings: 0,
    paragraphs: 0,
    tables: 0,
    codeBlocks: 0,
    images: 0,
  };

  const tokens = marked.lexer(markdown, { gfm: true });
  const children = await convertBlockTokens(tokens, fetchRemoteImages, warnings, stats);

  const doc = new Document({
    title: options.title || 'Converted Markdown Document',
    styles: {
      default: {
        document: {
          run: {
            font: 'Microsoft YaHei',
            size: 21, // 10.5pt
            color: '1E293B',
          },
        },
      },
    },
    sections: [
      {
        children:
          children.length > 0
            ? children
            : [new Paragraph({ children: [new TextRun({ text: '' })] })],
      },
    ],
  });

  const bytes = await Packer.pack(doc, 'uint8array');
  return { bytes, stats, warnings };
}
