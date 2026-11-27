export const ALLOWED_WEBDAV_METHODS = new Set(['PUT', 'MKCOL', 'PROPFIND', 'OPTIONS', 'HEAD']);
export const MAX_WEBDAV_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

function isPrivateIPv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d+$/.test(p))) {
    return false;
  }
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIPv6(hostname: string): boolean {
  let raw = hostname.toLowerCase();
  if (raw.startsWith('[') && raw.endsWith(']')) {
    raw = raw.slice(1, -1);
  }
  if (!raw.includes(':')) {
    return false;
  }
  const zoneIndex = raw.indexOf('%');
  if (zoneIndex !== -1) {
    raw = raw.slice(0, zoneIndex);
  }
  if (raw === '::' || raw === '::1') {
    return true;
  }
  if (raw.startsWith('::ffff:')) {
    const mapped = raw.slice(7);
    if (mapped.includes('.')) {
      return isPrivateIPv4(mapped);
    }
    const hexParts = mapped.split(':').filter(Boolean);
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateIPv4(ipv4);
      }
    }
  }
  const firstSegment = raw.split(':')[0] || '0';
  const firstWord = parseInt(firstSegment, 16);
  if (!Number.isNaN(firstWord)) {
    // fc00::/7 unique local addresses (fc00 - fdff)
    if ((firstWord & 0xfe00) === 0xfc00) return true;
    // fe80::/10 link-local addresses (fe80 - febf)
    if ((firstWord & 0xffc0) === 0xfe80) return true;
    // ff00::/8 multicast
    if ((firstWord & 0xff00) === 0xff00) return true;
  }
  return false;
}

/**
 * Validates and normalizes an upstream WebDAV target URL, blocking SSRF targets
 * such as non-HTTP(S) schemes, localhost, internal suffixes, and private/reserved IPs.
 */
export function validateTargetUrl(rawUrl: string): URL {
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error('Missing X-WebDAV-Target header');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid WebDAV target URL');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// WebDAV URLs are allowed');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    throw new Error('Target host is not permitted');
  }

  if (isPrivateIPv4(host) || isPrivateIPv6(host)) {
    throw new Error('Private or reserved IP targets are not permitted');
  }

  return parsed;
}

function corsHeaders(origin?: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, X-WebDAV-Target, X-WebDAV-Method, X-WebDAV-Authorization, X-WebDAV-Depth',
    'Access-Control-Expose-Headers': 'X-WebDAV-Upstream-Status, Content-Type',
  };
}

export function createOptionsResponse(request: Request): Response {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(request.headers.get('Origin')),
  });
}

function jsonError(status: number, message: string, origin?: string | null): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin),
    },
  });
}

/**
 * Stateless WebDAV forwarding handler shared between Cloudflare Pages Functions
 * and the local Vite dev server middleware.
 */
export async function handleWebDAVProxyRequest(
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const origin = request.headers.get('Origin');

  let targetUrl: URL;
  try {
    targetUrl = validateTargetUrl(request.headers.get('X-WebDAV-Target') ?? '');
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : 'Invalid target URL', origin);
  }

  const method = (request.headers.get('X-WebDAV-Method') ?? '').trim().toUpperCase();
  if (!ALLOWED_WEBDAV_METHODS.has(method)) {
    return jsonError(400, `Unsupported WebDAV method: ${method || '(empty)'}`, origin);
  }

  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBDAV_UPLOAD_BYTES) {
      return jsonError(413, 'Payload exceeds 50 MB proxy limit', origin);
    }
  }

  const upstreamHeaders = new Headers();
  const auth = request.headers.get('X-WebDAV-Authorization');
  if (auth) {
    upstreamHeaders.set('Authorization', auth);
  }
  const depth = request.headers.get('X-WebDAV-Depth');
  if (depth === '0' || depth === '1') {
    upstreamHeaders.set('Depth', depth);
  }
  const contentType = request.headers.get('Content-Type');
  if (contentType && method === 'PUT') {
    upstreamHeaders.set('Content-Type', contentType);
  }

  let body: BodyInit | undefined;
  if (method === 'PUT' && request.body) {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_WEBDAV_UPLOAD_BYTES) {
      return jsonError(413, 'Payload exceeds 50 MB proxy limit', origin);
    }
    body = buf;
  }

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetchImpl(targetUrl.toString(), {
      method,
      headers: upstreamHeaders,
      body,
      redirect: 'follow',
    });
  } catch (err) {
    return jsonError(
      502,
      `Upstream WebDAV request failed: ${err instanceof Error ? err.message : 'network error'}`,
      origin,
    );
  }

  const responseHeaders = new Headers(corsHeaders(origin));
  responseHeaders.set('X-WebDAV-Upstream-Status', String(upstreamResponse.status));
  const upstreamCt = upstreamResponse.headers.get('Content-Type');
  if (upstreamCt) {
    responseHeaders.set('Content-Type', upstreamCt);
  }
  // Explicitly strip WWW-Authenticate so 401 never triggers browser native Basic Auth dialogs.

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  });
}
