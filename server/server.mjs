// StockBolo on Cloud Run: one container serves the built app and pages, every /api route
// (account, admin and config are bundled from api/ into server/api/ at build time) and the
// Vertex AI Gemini Live WebSocket proxy.
// Google credentials come from the service account attached to the Cloud Run service, via the
// metadata server, so there is no key file anywhere.
import http from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { brotliCompressSync, gzipSync, constants as Z } from 'node:zlib';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT || 8080);
const PROJECT = process.env.GCP_PROJECT || 'aifuels-labs';
const REGION = process.env.GCP_REGION || 'us-central1';
const LIVE_MODEL = process.env.LIVE_MODEL || 'gemini-live-2.5-flash-native-audio';
const BUDGET = Number(process.env.CREDIT_BUDGET || 100);
const SECRET = process.env.TICKET_SECRET || randomBytes(32).toString('hex'); // one instance signs and checks, so a random secret works
const DIST = path.resolve(process.env.DIST || 'dist');
const b64url = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Credit meter, priced at list rates (USD per 1M tokens). In memory: resets when the instance restarts.
const PRICE = { in: { TEXT: 0.5, AUDIO: 3, IMAGE: 3, VIDEO: 3 }, out: { TEXT: 2, AUDIO: 12 } };
const meter = { usd: 0, tokens: 0, turns: 0, since: new Date().toISOString(), updated: undefined };
function addUsage(u) {
  let usd = 0;
  for (const d of u?.promptTokensDetails || []) usd += (d.tokenCount || 0) * (PRICE.in[d.modality] ?? 0.5) / 1e6;
  for (const d of u?.candidatesTokensDetails || u?.responseTokensDetails || []) usd += (d.tokenCount || 0) * (PRICE.out[d.modality] ?? 2) / 1e6;
  if (!u?.promptTokensDetails && u?.promptTokenCount) usd += u.promptTokenCount * 0.5 / 1e6;
  if (usd <= 0) return;
  meter.usd += usd; meter.tokens += u.totalTokenCount || 0; meter.turns += 1; meter.updated = new Date().toISOString();
}

let cached = null;
async function accessToken() {
  if (cached && cached.exp - 300 > Date.now() / 1000) return cached.token;
  const r = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' } });
  const j = await r.json();
  if (!j.access_token) throw new Error('metadata token failed: ' + r.status);
  cached = { token: j.access_token, exp: Date.now() / 1000 + (j.expires_in || 3600) };
  return cached.token;
}

const ticket = () => { const exp = String(Math.floor(Date.now() / 1000) + 120); return `${exp}.${b64url(createHmac('sha256', SECRET).update(exp).digest())}`; };
const validTicket = (t) => {
  const [exp, sig] = String(t || '').split('.');
  return !!exp && !!sig && Number(exp) >= Date.now() / 1000 && b64url(createHmac('sha256', SECRET).update(exp).digest()) === sig;
};

const API = {
  '/api/account': () => import('./api/account.js'),
  '/api/admin': () => import('./api/admin.js'),
  '/api/config': () => import('./api/config.js'),
  '/api/places': () => import('./api/places.js'),
};
const PAGES = { '/admin': '/admin.html', '/demo': '/demo.html', '/posts': '/posts.html', '/privacy': '/privacy.html' };

const hits = new Map();
const limited = (ip) => { const now = Date.now(); const r = (hits.get(ip) || []).filter((t) => now - t < 60_000); r.push(now); hits.set(ip, r); return r.length > 10; };

const TYPES = { '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.webm': 'video/webm', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp' };
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') return res.end('ok');
  if (url.pathname === '/api/token') {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local').split(',')[0];
    if (limited(ip)) return json(res, 429, { error: 'Too many sessions, wait a minute' });
    const proto = req.headers['x-forwarded-proto'] === 'http' ? 'ws' : 'wss';
    return json(res, 200, { url: `${proto}://${req.headers.host}/live?t=${ticket()}`, model: LIVE_MODEL, backend: 'Vertex AI' });
  }
  if (url.pathname === '/api/usage' || url.pathname === '/usage') {
    return json(res, 200, { budget: BUDGET, spent: Math.round(meter.usd * 10000) / 10000, left: Math.round((BUDGET - meter.usd) * 100) / 100, tokens: meter.tokens, turns: meter.turns, since: meter.since, updated: meter.updated });
  }
  // The owner dashboard is now the one page at /; old links (and invite links) keep working.
  if (url.pathname === '/owner' || url.pathname === '/owner.html') { res.writeHead(301, { location: '/' + url.search + (url.hash || '') }); return res.end(); }
  const api = API[url.pathname];
  if (api) { try { return await (await api()).default(req, res); } catch (e) { console.error(url.pathname, e); return json(res, 500, { error: 'server error' }); } }
  // Pages with clean URLs, then static files; unknown paths fall back to index.html.
  const page = PAGES[url.pathname.replace(/\/$/, '')];
  if (page) url.pathname = page;
  let file = path.join(DIST, path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(DIST)) return json(res, 400, { error: 'bad path' });
  let body;
  try { body = await readFile(file.endsWith(path.sep) || url.pathname === '/' ? path.join(DIST, 'index.html') : file); }
  catch { file = path.join(DIST, 'index.html'); body = await readFile(file).catch(() => null); }
  if (!body) return json(res, 404, { error: 'not found' });
  const ext = path.extname(file) || '.html';
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (range && body.length) {   // video seeking (Safari needs byte ranges for mp4)
    const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    res.writeHead(206, { 'content-type': TYPES[ext] || 'application/octet-stream', 'content-range': `bytes ${start}-${end}/${body.length}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1 });
    return res.end(req.method === 'HEAD' ? undefined : body.subarray(start, end + 1));
  }
  // Hashed bundles are immutable; pictures change rarely; pages are always checked.
  const cache = url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable'
    : /\.(jpe?g|png|webp|m4a|mp4|svg)$/.test(file) ? 'public, max-age=86400, stale-while-revalidate=604800' : 'no-cache';
  const headers = { 'accept-ranges': 'bytes', 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': cache, vary: 'accept-encoding' };
  const enc = COMPRESSIBLE.test(ext) && body.length > 1024 ? (/\bbr\b/.test(String(req.headers['accept-encoding'])) ? 'br' : /\bgzip\b/.test(String(req.headers['accept-encoding'])) ? 'gzip' : '') : '';
  if (enc) { headers['content-encoding'] = enc; body = packed(file, body, enc); }
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
});

// Text files are compressed; hashed bundles once per process (the 3D bundle goes from ~600 KB to ~140 KB).
const COMPRESSIBLE = /^\.(js|css|html|svg|json|txt|xml)$/;
const packedCache = new Map();
function packed(file, body, enc) {
  const pack = () => enc === 'br' ? brotliCompressSync(body, { params: { [Z.BROTLI_PARAM_QUALITY]: 9 } }) : gzipSync(body, { level: 9 });
  // Only hashed bundles are cached: their content never changes under the same name.
  if (!file.includes(`${path.sep}assets${path.sep}`)) return pack();
  const key = enc + file;
  if (!packedCache.has(key)) packedCache.set(key, pack());
  return packedCache.get(key);
}
const safeCode = (c) => (c === 1000 || (c >= 3000 && c <= 4999) ? c : 1000);
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/live' || !validTicket(url.searchParams.get('t'))) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, async (client) => {
    const host = REGION === 'global' ? 'aiplatform.googleapis.com' : `${REGION}-aiplatform.googleapis.com`;
    const model = `projects/${PROJECT}/locations/${REGION}/publishers/google/models/${LIVE_MODEL}`;
    const queue = [];
    let up;
    client.on('message', (data, isBinary) => {
      let d = isBinary ? data : data.toString();
      if (typeof d === 'string' && d.startsWith('{"setup"')) { const m = JSON.parse(d); m.setup.model = model; d = JSON.stringify(m); } // the server picks the model
      if (up?.readyState === WebSocket.OPEN) up.send(d); else queue.push(d);
    });
    client.on('close', (c, r) => { try { up?.close(safeCode(c), r?.toString()); } catch {} });
    try {
      up = new WebSocket(`wss://${host}/ws/google.cloud.aiplatform.v1beta1.LlmBidiService/BidiGenerateContent`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
    } catch (e) { return client.close(1011, 'upstream auth failed'); }
    up.on('open', () => { for (const d of queue.splice(0)) up.send(d); });
    up.on('message', (data, isBinary) => {
      try { client.send(data, { binary: isBinary }); } catch {}
      const raw = data.toString();
      if (raw.includes('"usageMetadata"')) { try { addUsage(JSON.parse(raw).usageMetadata); } catch {} }
    });
    up.on('close', (c, r) => { try { client.close(safeCode(c), (r?.toString() || '').slice(0, 120)); } catch {} });
    up.on('error', (e) => { console.error('upstream', e.message); try { client.close(1011, 'upstream error'); } catch {} });
  });
});

server.listen(PORT, () => console.log(`StockBolo on :${PORT}, Vertex ${REGION}, model ${LIVE_MODEL}`));
