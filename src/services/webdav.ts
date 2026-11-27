import type { ExtractedAsset, WebDAVConfig } from '../types/index';

export interface WebDAVTestResult {
  ok: boolean;
  status: number;
  message: string;
}

export interface WebDAVUploadResult {
  publicUrl: string;
  uploadUrl: string;
  remoteFilename: string;
}

export function buildBasicAuthHeader(username: string, password: string): string | undefined {
  if (!username && !password) return undefined;
  const raw = `${username}:${password}`;
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `Basic ${btoa(binary)}`;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

export function sanitizeFilename(filename: string): string {
  const trimmed = filename.trim() || 'asset.bin';
  const cleaned = trimmed.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, '_');
  return cleaned || 'asset.bin';
}

function shortHash(bytes: Uint8Array): string {
  let hash = 2166136261;
  const step = Math.max(1, Math.floor(bytes.length / 256));
  for (let i = 0; i < bytes.length; i += step) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(6, '0').slice(0, 6);
}

export function makeUniqueAssetFilename(originalName: string, data: Uint8Array, now = new Date()): string {
  const safe = sanitizeFilename(originalName);
  const stamp = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  return `${stamp}-${shortHash(data)}-${safe}`;
}

export function resolveSubdirSegments(uploadSubdir: string, now = new Date()): string[] {
  const dateStr = now.toISOString().slice(0, 10);
  const expanded = (uploadSubdir || '').replace(/\{date\}/gi, dateStr);
  return expanded
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');
}

export function resolveRemotePaths(
  config: WebDAVConfig,
  filename: string,
  now = new Date(),
): {
  subdirSegments: string[];
  encodedSubdir: string;
  uploadUrl: string;
  publicUrl: string;
} {
  const baseServer = stripTrailingSlashes(config.serverUrl.trim());
  const basePublic = stripTrailingSlashes((config.publicBaseUrl || config.serverUrl).trim());
  const subdirSegments = resolveSubdirSegments(config.uploadSubdir, now);
  const encodedSegments = subdirSegments.map((seg) => encodeURIComponent(seg));
  const encodedSubdir = encodedSegments.join('/');
  const encodedFile = encodeURIComponent(filename);

  const suffix = encodedSubdir ? `/${encodedSubdir}/${encodedFile}` : `/${encodedFile}`;
  return {
    subdirSegments,
    encodedSubdir,
    uploadUrl: `${baseServer}${suffix}`,
    publicUrl: `${basePublic}${suffix}`,
  };
}

export async function sendWebDAVRequest(
  config: WebDAVConfig,
  params: {
    targetUrl: string;
    method: 'PUT' | 'MKCOL' | 'PROPFIND' | 'OPTIONS' | 'HEAD';
    depth?: '0' | '1';
    contentType?: string;
    body?: Uint8Array;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const authHeader = buildBasicAuthHeader(config.username, config.password);

  if (config.useProxy) {
    const proxyHeaders: Record<string, string> = {
      'X-WebDAV-Target': params.targetUrl,
      'X-WebDAV-Method': params.method,
    };
    if (authHeader) {
      proxyHeaders['X-WebDAV-Authorization'] = authHeader;
    }
    if (params.depth) {
      proxyHeaders['X-WebDAV-Depth'] = params.depth;
    }
    if (params.contentType) {
      proxyHeaders['Content-Type'] = params.contentType;
    }
    const bodyCopy = params.body ? new Uint8Array(params.body).buffer : undefined;
    return fetchImpl('/api/webdav', {
      method: 'POST',
      headers: proxyHeaders,
      body: bodyCopy,
    });
  }

  const directHeaders: Record<string, string> = {};
  if (authHeader) {
    directHeaders['Authorization'] = authHeader;
  }
  if (params.depth) {
    directHeaders['Depth'] = params.depth;
  }
  if (params.contentType) {
    directHeaders['Content-Type'] = params.contentType;
  }
  const bodyCopy = params.body ? new Uint8Array(params.body).buffer : undefined;
  return fetchImpl(params.targetUrl, {
    method: params.method,
    headers: directHeaders,
    body: bodyCopy,
  });
}

export async function testWebDAVConnection(
  config: WebDAVConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<WebDAVTestResult> {
  const baseUrl = stripTrailingSlashes(config.serverUrl.trim());
  if (!baseUrl) {
    return { ok: false, status: 0, message: '请先填写 WebDAV 服务器地址。' };
  }

  try {
    let res = await sendWebDAVRequest(
      config,
      {
        targetUrl: `${baseUrl}/`,
        method: 'PROPFIND',
        depth: '0',
      },
      fetchImpl,
    );

    if (res.status === 405 || res.status === 501) {
      res = await sendWebDAVRequest(
        config,
        {
          targetUrl: `${baseUrl}/`,
          method: 'OPTIONS',
        },
        fetchImpl,
      );
    }

    if ((res.status >= 200 && res.status < 300) || res.status === 207) {
      return {
        ok: true,
        status: res.status,
        message: `连接成功（HTTP ${res.status}），WebDAV 服务可用。`,
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: res.status,
        message: `认证失败（HTTP ${res.status}），请检查用户名或应用专用密码。`,
      };
    }

    let detail = '';
    try {
      const text = await res.text();
      if (text) detail = ` - ${text.slice(0, 120)}`;
    } catch {
      // ignore body read error
    }
    return {
      ok: false,
      status: res.status,
      message: `服务器返回 HTTP ${res.status}${detail}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: `请求失败：${err instanceof Error ? err.message : String(err)}。如遇 CORS 错误，请开启“通过 Cloudflare Pages 同源代理转发”。`,
    };
  }
}

export async function ensureRemoteDirectory(
  config: WebDAVConfig,
  subdirSegments: string[],
  createdCache: Set<string>,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (subdirSegments.length === 0) return;
  const baseServer = stripTrailingSlashes(config.serverUrl.trim());
  let currentPath = '';

  for (const segment of subdirSegments) {
    currentPath += `/${encodeURIComponent(segment)}`;
    const dirUrl = `${baseServer}${currentPath}/`;
    if (createdCache.has(dirUrl)) {
      continue;
    }

    const res = await sendWebDAVRequest(
      config,
      {
        targetUrl: dirUrl,
        method: 'MKCOL',
      },
      fetchImpl,
    );

    // 200/201/204 created, 301/302/405 already exists, 409 parent missing (shouldn't happen sequentially)
    if (
      res.status === 200 ||
      res.status === 201 ||
      res.status === 204 ||
      res.status === 301 ||
      res.status === 302 ||
      res.status === 405
    ) {
      createdCache.add(dirUrl);
    } else if (res.status === 401 || res.status === 403) {
      throw new Error(`创建目录失败（HTTP ${res.status}）：权限不足或认证失败`);
    } else {
      throw new Error(`创建目录 ${currentPath} 失败（HTTP ${res.status}）`);
    }
  }
}

export async function uploadAssetToWebDAV(
  config: WebDAVConfig,
  asset: Pick<ExtractedAsset, 'filename' | 'mimeType' | 'data'>,
  createdCache: Set<string> = new Set(),
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<WebDAVUploadResult> {
  if (!config.serverUrl.trim()) {
    throw new Error('WebDAV 服务器地址未配置');
  }

  const uniqueName = makeUniqueAssetFilename(asset.filename, asset.data, now);
  const paths = resolveRemotePaths(config, uniqueName, now);

  await ensureRemoteDirectory(config, paths.subdirSegments, createdCache, fetchImpl);

  const res = await sendWebDAVRequest(
    config,
    {
      targetUrl: paths.uploadUrl,
      method: 'PUT',
      contentType: asset.mimeType || 'application/octet-stream',
      body: asset.data,
    },
    fetchImpl,
  );

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`上传 ${asset.filename} 失败（HTTP ${res.status}）`);
  }

  return {
    publicUrl: paths.publicUrl,
    uploadUrl: paths.uploadUrl,
    remoteFilename: uniqueName,
  };
}
