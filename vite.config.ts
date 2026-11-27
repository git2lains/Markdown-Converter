import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import {
  createOptionsResponse,
  handleWebDAVProxyRequest,
} from './src/services/webdav-proxy-core';

function readNodeBody(req: IncomingMessage): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const merged = Buffer.concat(chunks);
      resolve(merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength));
    });
    req.on('error', reject);
  });
}

async function sendWebResponse(res: ServerResponse, webRes: Response): Promise<void> {
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const buf = await webRes.arrayBuffer();
  res.end(Buffer.from(buf));
}

function webdavDevProxyPlugin(): Plugin {
  return {
    name: 'webdav-dev-proxy',
    configureServer(server) {
      server.middlewares.use('/api/webdav', async (req, res, next) => {
        if (req.method !== 'POST' && req.method !== 'OPTIONS') {
          next();
          return;
        }
        try {
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(', '));
          }
          const url = `http://${req.headers.host || 'localhost'}${req.url || '/api/webdav'}`;
          if (req.method === 'OPTIONS') {
            const webRes = createOptionsResponse(new Request(url, { method: 'OPTIONS', headers }));
            await sendWebResponse(res, webRes);
            return;
          }
          const bodyBuf = await readNodeBody(req);
          const webReq = new Request(url, {
            method: 'POST',
            headers,
            body: bodyBuf.byteLength > 0 ? bodyBuf : undefined,
          });
          const webRes = await handleWebDAVProxyRequest(webReq);
          await sendWebResponse(res, webRes);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Dev proxy error',
            }),
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [webdavDevProxyPlugin()],
  build: {
    modulePreload: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('/mammoth/')) return 'vendor-mammoth';
            if (id.includes('/turndown') || id.includes('turndown-plugin-gfm')) return 'vendor-turndown';
            if (id.includes('/papaparse/')) return 'vendor-papaparse';
            if (id.includes('/xlsx/')) return 'vendor-xlsx';
            if (id.includes('/docx/')) return 'vendor-docx';
            if (id.includes('/marked/')) return 'vendor-marked';
            if (id.includes('/jszip/')) return 'vendor-jszip';
          }
          return undefined;
        },
      },
    },
  },
});
