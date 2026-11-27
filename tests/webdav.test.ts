import { describe, expect, it, vi } from 'vitest';
import {
  resolveRemotePaths,
  uploadAssetToWebDAV,
} from '../src/services/webdav';
import {
  handleWebDAVProxyRequest,
  validateTargetUrl,
} from '../src/services/webdav-proxy-core';
import type { WebDAVConfig } from '../src/types/index';
import { estimateTokens, formatForLLM } from '../src/utils/llm';

const SAMPLE_CFG: WebDAVConfig = {
  enabled: true,
  serverUrl: 'https://dav.jianguoyun.com/dav/notes/',
  publicBaseUrl: 'https://cdn.example.com/public',
  username: 'user@example.com',
  password: 'app-password',
  uploadSubdir: 'llm/{date}/图片',
  useProxy: true,
  rememberInBrowser: true,
};

describe('WebDAV proxy SSRF protection & forwarding', () => {
  it('blocks private/loopback/metadata/non-http URLs', () => {
    const blocked = [
      '',
      'ftp://example.com/file',
      'file:///etc/passwd',
      'http://localhost:8788/dav',
      'http://127.0.0.1/dav',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/dav',
      'http://172.16.0.1/dav',
      'http://192.168.1.1/dav',
      'http://[::1]/dav',
      'http://[fc00::1]/dav',
      'https://nas.local/dav',
    ];
    for (const url of blocked) {
      expect(() => validateTargetUrl(url)).toThrow();
    }
  });

  it('allows public HTTPS WebDAV endpoints', () => {
    const parsed = validateTargetUrl('https://dav.jianguoyun.com/dav/notes/file.png');
    expect(parsed.hostname).toBe('dav.jianguoyun.com');
  });

  it('strips WWW-Authenticate and forwards upstream status on 401', async () => {
    const fakeFetch = vi.fn(async () => {
      return new Response('Unauthorized', {
        status: 401,
        headers: {
          'WWW-Authenticate': 'Basic realm="WebDAV"',
          'Content-Type': 'text/plain',
        },
      });
    });

    const req = new Request('https://pages.dev/api/webdav', {
      method: 'POST',
      headers: {
        'X-WebDAV-Target': 'https://dav.jianguoyun.com/dav/test.png',
        'X-WebDAV-Method': 'PUT',
        'X-WebDAV-Authorization': 'Basic dXNlcjpwYXNz',
        'Content-Type': 'image/png',
      },
      body: new Uint8Array([1, 2, 3]),
    });

    const res = await handleWebDAVProxyRequest(req, fakeFetch as unknown as typeof fetch);
    expect(res.status).toBe(401);
    expect(res.headers.get('X-WebDAV-Upstream-Status')).toBe('401');
    expect(res.headers.get('WWW-Authenticate')).toBeNull();
  });
});

describe('WebDAV client path resolution & upload', () => {
  it('expands {date}, encodes non-ASCII segments, and maps publicBaseUrl', () => {
    const fixedDate = new Date('2026-11-27T10:00:00Z');
    const paths = resolveRemotePaths(SAMPLE_CFG, '测试 图.png', fixedDate);
    expect(paths.subdirSegments).toEqual(['llm', '2026-11-27', '图片']);
    expect(paths.uploadUrl).toBe(
      'https://dav.jianguoyun.com/dav/notes/llm/2026-11-27/%E5%9B%BE%E7%89%87/%E6%B5%8B%E8%AF%95%20%E5%9B%BE.png',
    );
    expect(paths.publicUrl).toBe(
      'https://cdn.example.com/public/llm/2026-11-27/%E5%9B%BE%E7%89%87/%E6%B5%8B%E8%AF%95%20%E5%9B%BE.png',
    );
  });

  it('creates remote directories once via MKCOL cache and uploads via PUT', async () => {
    const calls: string[] = [];
    const fakeFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      calls.push(`${h.get('X-WebDAV-Method')}:${h.get('X-WebDAV-Target')}`);
      return new Response(null, { status: 201 });
    });

    const cache = new Set<string>();
    const fixedDate = new Date('2026-11-27T10:00:00Z');

    const res1 = await uploadAssetToWebDAV(
      SAMPLE_CFG,
      { filename: 'a.png', mimeType: 'image/png', data: new Uint8Array([1, 2, 3]) },
      cache,
      fakeFetch as unknown as typeof fetch,
      fixedDate,
    );
    const res2 = await uploadAssetToWebDAV(
      SAMPLE_CFG,
      { filename: 'b.png', mimeType: 'image/png', data: new Uint8Array([4, 5, 6]) },
      cache,
      fakeFetch as unknown as typeof fetch,
      fixedDate,
    );

    expect(res1.publicUrl).toContain('https://cdn.example.com/public/llm/2026-11-27/%E5%9B%BE%E7%89%87/');
    expect(res2.publicUrl).toContain('https://cdn.example.com/public/llm/2026-11-27/%E5%9B%BE%E7%89%87/');
    // First upload issues 3 MKCOL + 1 PUT; second upload hits dir cache -> 0 MKCOL + 1 PUT
    expect(calls.filter((c) => c.startsWith('MKCOL:'))).toHaveLength(3);
    expect(calls.filter((c) => c.startsWith('PUT:'))).toHaveLength(2);
  });
});

describe('LLM formatting & token estimation', () => {
  it('wraps XML <document> tag, YAML frontmatter, and estimates tokens', () => {
    const formatted = formatForLLM(
      'Hello   \n\n\n\n世界',
      'demo.docx',
      { compactWhitespace: true, addFrontmatter: true, wrapXmlTag: true },
      new Date('2026-11-27T00:00:00Z'),
    );
    expect(formatted).toContain('<document name="demo.docx">');
    expect(formatted).toContain('source: "demo.docx"');
    expect(formatted).toContain('Hello\n\n世界');
    expect(formatted.endsWith('</document>')).toBe(true);

    const metrics = estimateTokens(formatted);
    expect(metrics.estimatedTokens).toBeGreaterThan(10);
    expect(metrics.lines).toBeGreaterThan(5);
  });
});
