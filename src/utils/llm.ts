import type { LLMFormatOptions } from '../types/index';

export interface TextMetrics {
  chars: number;
  lines: number;
  bytes: number;
  estimatedTokens: number;
}

/**
 * Estimates approximate LLM token count using separate heuristics for CJK characters,
 * ASCII words, and punctuation/whitespace.
 */
export function estimateTokens(text: string): TextMetrics {
  if (!text) {
    return { chars: 0, lines: 0, bytes: 0, estimatedTokens: 0 };
  }

  const cjkMatches = text.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;

  const withoutCjk = text.replace(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g, ' ');
  const asciiWords = withoutCjk.match(/[A-Za-z0-9_]+/g);
  const wordCount = asciiWords ? asciiWords.length : 0;

  const punctuationMatches = withoutCjk.match(/[^\sA-Za-z0-9_]/g);
  const punctCount = punctuationMatches ? punctuationMatches.length : 0;

  const estimatedTokens = Math.max(
    1,
    Math.ceil(cjkCount * 0.85 + wordCount * 1.3 + punctCount * 0.5),
  );

  return {
    chars: text.length,
    lines: text.split(/\r?\n/).length,
    bytes: new TextEncoder().encode(text).byteLength,
    estimatedTokens,
  };
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function formatForLLM(
  markdown: string,
  sourceName: string,
  opts: LLMFormatOptions,
  now = new Date(),
): string {
  let content = markdown.replace(/\r\n/g, '\n');

  if (opts.compactWhitespace) {
    content = content
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  if (opts.addFrontmatter) {
    const safeName = sourceName.replace(/"/g, '\\"');
    const frontmatter = [
      '---',
      `source: "${safeName}"`,
      `converted_at: "${now.toISOString()}"`,
      '---',
    ].join('\n');
    content = `${frontmatter}\n\n${content}`;
  }

  if (opts.wrapXmlTag) {
    content = `<document name="${escapeXmlAttr(sourceName)}">\n${content}\n</document>`;
  }

  return content;
}
