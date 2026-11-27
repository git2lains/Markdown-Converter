export type TextEncodingOption = 'auto' | 'utf-8' | 'gb18030' | 'utf-16le';

export interface DecodedTextResult {
  text: string;
  detected: string;
}

/**
 * Decodes raw file bytes into text, automatically recognizing UTF-8/UTF-16 BOMs
 * and falling back to GB18030 for legacy Windows Excel CSV exports.
 */
export function decodeTextSmart(
  buffer: ArrayBuffer,
  encoding: TextEncodingOption = 'auto',
): DecodedTextResult {
  const bytes = new Uint8Array(buffer);

  if (encoding !== 'auto') {
    const decoder = new TextDecoder(encoding);
    return {
      text: decoder.decode(bytes).replace(/^\uFEFF/, ''),
      detected: encoding,
    };
  }

  // UTF-16 LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, ''),
      detected: 'utf-16le',
    };
  }

  // UTF-16 BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be').decode(bytes).replace(/^\uFEFF/, ''),
      detected: 'utf-16be',
    };
  }

  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, ''),
      detected: 'utf-8-bom',
    };
  }

  // Try strict UTF-8 first
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, detected: 'utf-8' };
  } catch {
    // Fallback to GB18030 (superset of GBK/GB2312)
    try {
      const text = new TextDecoder('gb18030').decode(bytes);
      return { text, detected: 'gb18030' };
    } catch {
      return {
        text: new TextDecoder('utf-8').decode(bytes),
        detected: 'utf-8-lossy',
      };
    }
  }
}
