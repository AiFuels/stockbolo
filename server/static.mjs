// @ts-check
// Static files from dist/. dist is read-only for the life of a revision, so it is indexed once at startup:
// files are held in memory with an ETag (dist is about 6 MB), and the brotli and gzip versions of text
// files are made once (in the background after listen, or on first use). A byte range is a zero-copy slice
// of the one buffer, so 40 Safari range requests on demo.mp4 cost almost nothing. Anything larger than
// IN_MEMORY_MAX is streamed from disk instead, range by range.
// Unknown paths: 404 for /assets/*, /api/* and anything with an extension; the app's index.html otherwise.
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip, constants as Z } from 'node:zlib';
import { logError } from './log.mjs';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

/** Files above this size stay on disk and are streamed. */
const IN_MEMORY_MAX = Number(process.env.STATIC_IN_MEMORY_MAX || 8 * 1024 * 1024);
const TYPES = /** @type {Record<string, string>} */ ({
  '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.webm': 'video/webm', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp', '.map': 'application/json',
});
const COMPRESSIBLE = /^\.(js|css|html|svg|json|txt|xml|map|webmanifest)$/;
/** Pages with clean URLs. */
const PAGES = /** @type {Record<string, string>} */ ({ '/admin': 'admin.html', '/demo': 'demo.html', '/posts': 'posts.html', '/privacy': 'privacy.html' });

/**
 * @typedef {{
 *   rel: string, abs: string, size: number, type: string, etag: string, cache: string, compressible: boolean,
 *   body?: Buffer, packed: Map<string, Promise<Buffer>>,
 * }} Entry
 */

/** @param {string} rel @param {string} ext */
function cacheFor(rel, ext) {
  if (rel.startsWith('assets/')) return 'public, max-age=31536000, immutable'; // hashed bundles never change
  if (/^\.(jpe?g|png|webp|m4a|mp4|webm|svg|ico|woff2)$/.test(ext)) return 'public, max-age=86400, stale-while-revalidate=604800';
  return 'no-cache'; // pages: always revalidated, cheaply, with the ETag
}

/**
 * Parse a single "bytes=" range. null: no usable Range (serve the whole file). 'bad': unsatisfiable (416).
 * @param {string | undefined} header @param {number} size
 * @returns {null | 'bad' | { start: number, end: number }}
 */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (!m[1] && !m[2])) return null; // absent, multi-range or another unit: ignore, per RFC 9110
  let start, end;
  if (!m[1]) { // suffix: the last N bytes
    const n = Number(m[2]);
    if (n === 0) return 'bad';
    start = Math.max(0, size - n); end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || start > end) return 'bad';
  return { start, end };
}

/**
 * Index dist once. Returns the request handler and a warm-up that pre-compresses every text file.
 * @param {string} dist absolute path
 */
export function loadStatic(dist) {
  /** @type {Map<string, Entry>} */
  const files = new Map();
  const walk = (/** @type {string} */ dir) => {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, d.name);
      if (d.isDirectory()) { walk(abs); continue; }
      if (!d.isFile()) continue;
      const rel = path.relative(dist, abs).split(path.sep).join('/');
      const ext = path.extname(rel).toLowerCase();
      const st = statSync(abs);
      const small = st.size <= IN_MEMORY_MAX;
      const body = small ? readFileSync(abs) : undefined;
      const etag = body
        ? `"${createHash('sha1').update(body).digest('base64url').slice(0, 22)}"`
        : `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
      files.set(rel, {
        rel, abs, size: st.size, type: TYPES[ext] || 'application/octet-stream', etag, cache: cacheFor(rel, ext),
        compressible: !!body && COMPRESSIBLE.test(ext) && st.size > 1024, body, packed: new Map(),
      });
    }
  };
  try { walk(dist); } catch (e) { logError(e, 'static.load', { dist }); }

  /** @param {Entry} f @param {'br' | 'gzip'} enc */
  const packed = (f, enc) => {
    let p = f.packed.get(enc);
    if (!p) {
      const body = /** @type {Buffer} */ (f.body);
      p = enc === 'br' ? brotli(body, { params: { [Z.BROTLI_PARAM_QUALITY]: 9, [Z.BROTLI_PARAM_SIZE_HINT]: body.length } }) : gz(body, { level: 9 });
      f.packed.set(enc, p);
    }
    return p;
  };

  /** Compress every text file in the background (zlib runs on the thread pool). */
  async function warm() {
    for (const f of files.values()) if (f.compressible) { await packed(f, 'br'); await packed(f, 'gzip'); }
  }

  /**
   * Serve a GET or HEAD for a static path. Throws URIError on a malformed path (the caller answers 400).
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} pathname raw (still percent-encoded) URL path
   */
  async function serve(req, res, pathname) {
    const text = (/** @type {number} */ code, /** @type {string} */ msg, /** @type {Record<string, string>} */ extra = {}) => {
      res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra });
      res.end(req.method === 'HEAD' ? undefined : msg);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'method not allowed', { allow: 'GET, HEAD' });
    const decoded = decodeURIComponent(pathname); // URIError on a bad escape, by design
    if (decoded.includes('\0')) return text(400, 'bad path');
    const clean = decoded.replace(/\/+$/, '') || '/';
    let rel = PAGES[clean] || path.posix.normalize(decoded).replace(/^\/+/, '');
    if (rel === '' || rel === '.' || rel.endsWith('/')) rel += 'index.html';
    if (rel.startsWith('..')) return text(400, 'bad path');
    let f = files.get(rel);
    if (!f) {
      // Missing hashed chunks and APIs must fail loudly (a 200 HTML page breaks a lazy import after a deploy).
      if (rel.startsWith('assets/') || rel.startsWith('api/') || rel === 'api' || path.posix.extname(rel)) return text(404, 'not found');
      f = files.get('index.html'); // the one-page app handles its own routes
      if (!f) return text(404, 'not found');
    }

    const ae = String(req.headers['accept-encoding'] || '');
    const enc = f.compressible ? (/\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : '') : '';
    const etag = enc ? f.etag.replace(/"$/, `-${enc === 'br' ? 'br' : 'gz'}"`) : f.etag;
    /** @type {Record<string, string | number>} */
    const headers = { 'content-type': f.type, 'cache-control': f.cache, etag, 'accept-ranges': 'bytes' };
    if (f.compressible) headers.vary = 'accept-encoding';

    const inm = req.headers['if-none-match'];
    if (inm?.split(',').some((t) => { const v = t.trim().replace(/^W\//, ''); return v === etag || v === '*'; })) {
      res.writeHead(304, headers);
      return res.end();
    }

    const range = req.headers.range && !enc ? parseRange(req.headers.range, f.size) : null;
    if (range === 'bad') return text(416, 'range not satisfiable', { 'content-range': `bytes */${f.size}` });
    const head = req.method === 'HEAD';

    if (!f.body) { // very large files: stream only the bytes asked for
      const { start, end } = range || { start: 0, end: f.size - 1 };
      res.writeHead(range ? 206 : 200, { ...headers, 'content-length': end - start + 1, ...(range ? { 'content-range': `bytes ${start}-${end}/${f.size}` } : {}) });
      if (head) return res.end();
      const stream = createReadStream(f.abs, { start, end, highWaterMark: 16 * 1024 });
      stream.on('error', (e) => { logError(e, 'static.stream', { file: f.rel }, req); res.destroy(e); });
      res.on('close', () => stream.destroy());
      stream.pipe(res);
      return;
    }
    if (range) {
      res.writeHead(206, { ...headers, 'content-length': range.end - range.start + 1, 'content-range': `bytes ${range.start}-${range.end}/${f.size}` });
      return res.end(head ? undefined : f.body.subarray(range.start, range.end + 1));
    }
    let body = f.body;
    if (enc) { body = await packed(f, enc); headers['content-encoding'] = enc; }
    headers['content-length'] = body.length;
    res.writeHead(200, headers);
    res.end(head ? undefined : body);
  }

  return { serve, warm, count: () => files.size, bytes: () => [...files.values()].reduce((n, f) => n + (f.body?.length || 0), 0) };
}
