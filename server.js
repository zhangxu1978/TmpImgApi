import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from './src/config.js';
import { createCoordinator } from './src/coordinator.js';
import { setGlobalDispatcher, ProxyAgent } from 'undici';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- MIME types for static files ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
};

if (config.proxy) {
  try {
    setGlobalDispatcher(new ProxyAgent({ uri: config.proxy }));
    console.log(`[TmpImgApi] proxy enabled: ${config.proxy}`);
  } catch (err) {
    console.warn(`[TmpImgApi] proxy setup failed (${config.proxy}): ${err.message}`);
  }
}

// ---------- Zero-dependency multipart/form-data parser ----------

/**
 * Extract boundary from a Content-Type header value.
 * @param {string} contentType
 * @returns {string|null}
 */
function getBoundary(contentType) {
  if (!contentType) return null;
  const m = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!m) return null;
  return (m[1] || m[2]).trim();
}

/**
 * Parse a multipart/form-data body buffer.
 * @param {Buffer} buffer
 * @param {string} boundary
 * @returns {{fields: Object<string,string>, files: Object<string, {buffer: Buffer, fileName: string, contentType: string}>}}
 */
function parseMultipart(buffer, boundary) {
  const result = { fields: {}, files: {} };
  const boundaryBuf = Buffer.from('--' + boundary);
  const headerSep = Buffer.from('\r\n\r\n');

  let start = 0;
  while (start < buffer.length) {
    const idx = buffer.indexOf(boundaryBuf, start);
    if (idx === -1) break;
    const afterBoundary = idx + boundaryBuf.length;

    // Terminating boundary marker: --boundary--
    if (buffer[afterBoundary] === 0x2d /* - */ && buffer[afterBoundary + 1] === 0x2d) {
      break;
    }

    // Skip the CRLF that follows the boundary line
    let partStart = afterBoundary;
    if (buffer[partStart] === 0x0d && buffer[partStart + 1] === 0x0a) {
      partStart += 2;
    }

    const nextIdx = buffer.indexOf(boundaryBuf, partStart);
    let partEnd = nextIdx === -1 ? buffer.length : nextIdx;

    // Strip the trailing CRLF that sits just before the next boundary
    if (partEnd >= 2 && buffer[partEnd - 2] === 0x0d && buffer[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    }

    const partData = buffer.subarray(partStart, partEnd);
    parsePart(partData, headerSep, result);

    if (nextIdx === -1) break;
    start = nextIdx;
  }

  return result;
}

function parsePart(part, headerSep, result) {
  const sepIdx = part.indexOf(headerSep);
  if (sepIdx === -1) return;
  const headerBuf = part.subarray(0, sepIdx);
  const bodyBuf = part.subarray(sepIdx + headerSep.length);

  const headerStr = headerBuf.toString('utf-8');
  const headers = {};
  for (const line of headerStr.split('\r\n')) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    headers[key] = val;
  }

  const disposition = headers['content-disposition'] || '';
  const nameMatch = disposition.match(/name="([^"]*)"/);
  const filenameMatch = disposition.match(/filename="([^"]*)"/);
  const name = nameMatch ? nameMatch[1] : null;
  if (!name) return;

  if (filenameMatch) {
    result.files[name] = {
      buffer: Buffer.from(bodyBuf),
      fileName: filenameMatch[1] || 'image',
      contentType: headers['content-type'] || 'image/jpeg',
    };
  } else {
    result.fields[name] = bodyBuf.toString('utf-8');
  }
}

// ---------- HTTP helpers ----------

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function collectBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ---------- Server ----------

const coordinator = createCoordinator();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/healthz') {
    return sendJson(res, 200, {
      status: 'ok',
      port: config.port,
      proxy: config.proxy || null,
      providers: coordinator.providers.map((p) => p.name),
    });
  }

  if (req.method === 'POST' && url.pathname === '/upload') {
    try {
      const contentType = req.headers['content-type'] || '';
      if (!/multipart\/form-data/i.test(contentType)) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }
      const boundary = getBoundary(contentType);
      if (!boundary) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }

      const body = await collectBody(req);
      const parsed = parseMultipart(body, boundary);

      const file = parsed.files.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }

      const outcome = await coordinator.upload({
        buffer: file.buffer,
        fileName: file.fileName,
        contentType: file.contentType,
      });

      if (outcome.ok) {
        return sendJson(res, 200, {
          url: outcome.result.url,
          provider: outcome.result.provider,
          expires_in: outcome.result.expiresIn,
        });
      }

      return sendJson(res, 502, {
        error: 'All providers failed',
        details: outcome.errors,
      });
    } catch (err) {
      console.error('[server] /upload error:', err);
      return sendJson(res, 500, { error: 'Internal server error', message: err.message });
    }
  }

  if (req.method === 'POST' && url.pathname === '/test') {
    try {
      const contentType = req.headers['content-type'] || '';
      if (!/multipart\/form-data/i.test(contentType)) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }
      const boundary = getBoundary(contentType);
      if (!boundary) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }

      const body = await collectBody(req);
      const parsed = parseMultipart(body, boundary);

      const file = parsed.files.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }

      const results = await coordinator.diagnose({
        buffer: file.buffer,
        fileName: file.fileName,
        contentType: file.contentType,
      });

      return sendJson(res, 200, {
        ok: true,
        providers: coordinator.providers.map(p => p.name),
        results,
      });
    } catch (err) {
      console.error('[server] /test error:', err);
      return sendJson(res, 500, { error: 'Internal server error', message: err.message });
    }
  }

  if (req.method === 'POST' && url.pathname === '/test-single') {
    try {
      const providerName = url.searchParams.get('provider');
      if (!providerName) {
        return sendJson(res, 400, { error: 'Missing provider query param' });
      }
      const contentType = req.headers['content-type'] || '';
      if (!/multipart\/form-data/i.test(contentType)) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }
      const boundary = getBoundary(contentType);
      if (!boundary) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }

      const body = await collectBody(req);
      const parsed = parseMultipart(body, boundary);

      const file = parsed.files.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        return sendJson(res, 400, { error: 'No file uploaded' });
      }

      const provider = coordinator.providers.find(
        (p) =>
          p.name === providerName ||
          p.name.toLowerCase() === String(providerName).toLowerCase()
      );
      if (!provider) {
        return sendJson(res, 400, { error: `Unknown provider: ${providerName}` });
      }

      const start = Date.now();
      let result;
      try {
        const r = await provider.upload({
          buffer: file.buffer,
          fileName: file.fileName,
          contentType: file.contentType,
        });
        if (r && r.url) {
          result = { provider: provider.name, ok: true, url: r.url, expiresIn: r.expiresIn ?? null, durationMs: Date.now() - start };
        } else {
          result = { provider: provider.name, ok: false, error: 'No URL returned', durationMs: Date.now() - start };
        }
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        result = { provider: provider.name, ok: false, error: msg, durationMs: Date.now() - start };
      }

      return sendJson(res, 200, { ok: true, result });
    } catch (err) {
      console.error('[server] /test-single error:', err);
      return sendJson(res, 500, { error: 'Internal server error', message: err.message });
    }
  }

  // ---------- Static file service for the UI ----------
  if (req.method === 'GET') {
    let reqPath = decodeURIComponent(url.pathname);
    if (reqPath === '/' || reqPath === '') reqPath = '/index.html';
    const filePath = path.resolve(PUBLIC_DIR, reqPath.replace(/^\//, ''));
    const resolved = path.normalize(filePath);
    if (!resolved.startsWith(PUBLIC_DIR)) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const ext = path.extname(resolved).toLowerCase();
        const ct = MIME[ext] || 'application/octet-stream';
        const content = fs.readFileSync(resolved);
        res.writeHead(200, {
          'Content-Type': ct,
          'Content-Length': Buffer.byteLength(content),
        });
        return res.end(content);
      }
    } catch (_) {
      /* fallthrough to 404 */
    }
  }

  return sendJson(res, 404, { error: 'Not found' });
});

const port = config.port;
server.listen(port, () => {
  console.log(`[TmpImgApi] listening on http://localhost:${port}`);
  console.log(`[TmpImgApi] providers: ${coordinator.providers.map((p) => p.name).join(', ')}`);
});
