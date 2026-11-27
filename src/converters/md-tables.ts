import { marked, type Token, type Tokens } from 'marked';

export interface ParsedMarkdownCell {
  text: string;
  linkUrl?: string;
  linkTitle?: string;
}

export interface ExtractedMarkdownTable {
  index: number;
  title: string;
  headers: string[];
  rows: ParsedMarkdownCell[][];
}

function tokensToPlainText(tokens?: Token[]): string {
  if (!tokens || tokens.length === 0) return '';
  let out = '';
  for (const tok of tokens) {
    switch (tok.type) {
      case 'text':
      case 'codespan':
        out += tok.text;
        break;
      case 'escape':
        out += tok.text;
        break;
      case 'strong':
      case 'em':
      case 'del':
      case 'link':
        out += tokensToPlainText((tok as Tokens.Strong | Tokens.Em | Tokens.Del | Tokens.Link).tokens);
        break;
      case 'image':
        out += (tok as Tokens.Image).text || '';
        break;
      case 'br':
        out += '\n';
        break;
      default:
        out += 'raw' in tok && typeof tok.raw === 'string' ? tok.raw : '';
    }
  }
  return out;
}

function parseCellTokens(cell: Tokens.TableCell): ParsedMarkdownCell {
  const tokens = cell.tokens ?? [];
  // Detect single standalone link [label](url) inside a cell so md2xlsx can make it clickable
  const meaningful = tokens.filter(
    (t) => !(t.type === 'text' && t.text.trim() === ''),
  );
  if (meaningful.length === 1 && meaningful[0].type === 'link') {
    const linkTok = meaningful[0] as Tokens.Link;
    return {
      text: tokensToPlainText(linkTok.tokens).trim() || linkTok.href,
      linkUrl: linkTok.href,
      linkTitle: linkTok.title ?? undefined,
    };
  }
  const text = tokensToPlainText(tokens).replace(/<br\s*\/?>/gi, '\n').trim();
  return { text };
}

/**
 * Extracts all GFM pipe tables from Markdown, associating each with the nearest preceding heading.
 */
export function extractMarkdownTables(
  markdown: string,
  options: { fallbackFromLists?: boolean } = {},
): ExtractedMarkdownTable[] {
  const tokens = marked.lexer(markdown, { gfm: true });
  const tables: ExtractedMarkdownTable[] = [];
  let currentHeading = '';

  for (const tok of tokens) {
    if (tok.type === 'heading') {
      currentHeading = tokensToPlainText((tok as Tokens.Heading).tokens).trim();
    } else if (tok.type === 'table') {
      const t = tok as Tokens.Table;
      const headers = t.header.map((h) => parseCellTokens(h).text);
      const rows = t.rows.map((row) => row.map((cell) => parseCellTokens(cell)));
      tables.push({
        index: tables.length,
        title: currentHeading || `Table ${tables.length + 1}`,
        headers,
        rows,
      });
    }
  }

  if (tables.length === 0 && options.fallbackFromLists) {
    const kvRows: ParsedMarkdownCell[][] = [];
    for (const tok of tokens) {
      if (tok.type === 'list') {
        const list = tok as Tokens.List;
        for (const item of list.items) {
          const text = tokensToPlainText(item.tokens).trim();
          const sepMatch = text.match(/^([^:：]+)[:：]\s*(.+)$/);
          if (sepMatch) {
            kvRows.push([{ text: sepMatch[1].trim() }, { text: sepMatch[2].trim() }]);
          } else if (text) {
            kvRows.push([{ text }, { text: '' }]);
          }
        }
      }
    }
    if (kvRows.length > 0) {
      const hasSecondCol = kvRows.some((r) => r[1].text !== '');
      tables.push({
        index: 0,
        title: currentHeading || 'Extracted List',
        headers: hasSecondCol ? ['Key', 'Value'] : ['Item'],
        rows: hasSecondCol ? kvRows : kvRows.map((r) => [r[0]]),
      });
    }
  }

  return tables;
}
