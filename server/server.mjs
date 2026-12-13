// @ts-check
// StockBolo on Cloud Run: one container serves the built app and pages (static.mjs), every /api route
// (account, admin, config and places are bundled from api/ into server/api/ at build time) and the
// Vertex AI Gemini Live WebSocket proxy (live-proxy.mjs, rules in live-policy.mjs).
// Google credentials come from the service account attached to the Cloud Run service (or, locally,
// Application Default Credentials), so there is no key file anywhere.
import http from 'node:http';
import path from 'node:path';
import { GoogleAuth } from 'google-auth-library';
import { flushLogs, log, logError } from './log.mjs';
import { createLiveProxy } from './live-proxy.mjs';
import { DEMO_SESSIONS_PER_DAY, MAX_LIVE_SESSIONS } from './live-policy.mjs';
import { PROD, allowedOrigin, clientIp, isAdmin, mintTicket, rateLimiter, setSecurityHeaders, whoIs } from './security.mjs';
import { loadStatic } from './static.mjs';
import { flushUsage, initUsage, usageTotals } from './usage.mjs';

const PORT = Number(process.env.PORT || 8080);
const PROJECT = process.env.GCP_PROJECT || 'aifuels-labs';
const REGION = process.env.GCP_REGION || 'us-central1';
const LIVE_MODEL = process.env.LIVE_MODEL || 'gemini-live-2.5-flash-native-audio';
const BUDGET = Number(process.env.CREDIT_BUDGET || 100);
const DIST = path.resolve(process.env.DIST || 'dist');
const SHUTDOWN_MS = 8000;

// ---------- Config: production refuses to start half-configured ----------

const REQUIRED = ['TICKET_SECRET', 'GOOGLE_CLIENT_ID', 'PLACES_KEY'];
const missing = REQUIRED.filter((k) => !process.env[k]);
if (PROD && missing.length) {
  log('CRITICAL', `missing required config: ${missing.join(', ')}; refusing to start`);
  await flushLogs();
  process.exit(1);
}
if (missing.length) log('WARNING', `dev mode: ${missing.join(', ')} not set (tickets use a random secret; sign-in and supplier search are off)`);
// LIVE_UPSTREAM_URL points the proxy at a fake Gemini for tests; never in production.
const UPSTREAM = PROD ? undefined : process.env.LIVE_UPSTREAM_URL;

process.on('unhandledRejection', (e) => logError(e, 'unhandledRejection'));
process.on('uncaughtException', (e) => logError(e, 'uncaughtException'));

// ---------- Google access token for Vertex (metadata server on Cloud Run, ADC locally) ----------

const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
async function accessToken() {
  if (UPSTREAM) return '';
  const t = await auth.getAccessToken(); // cached and refreshed by the library
  if (!t) throw new Error('no access token');
  return t;
}

// ---------- API modules, loaded before listen so the first visitor does not pay for it ----------

/** @typedef {(req: http.IncomingMessage, res: http.ServerResponse) => unknown} Handler */
/** @type {Record<string, string>} */
const API_FILES = { '/api/account': './api/account.js', '/api/admin': './api/admin.js', '/api/config': './api/config.js', '/api/places': './api/places.js' };
/** @type {Record<string, Handler>} */
const API = {};
await Promise.all(Object.entries(API_FILES).map(async ([route, file]) => {
  try { API[route] = /** @type {{ default: Handler }} */ (await import(file)).default; } catch (e) {
    if (PROD) throw e;
    log('WARNING', `${route} unavailable: run npm run build:api`, { error: e instanceof Error ? e.message : String(e) });
  }
}));
await initUsage();

const files = loadStatic(DIST);
const live = createLiveProxy({ project: PROJECT, region: REGION, model: LIVE_MODEL, accessToken, upstreamUrl: UPSTREAM });

// ---------- Limits ----------

const burst = rateLimiter(10, 60_000); // /api/token, any caller
const demoDaily = rateLimiter(DEMO_SESSIONS_PER_DAY, 24 * 3600_000); // anonymous Live sessions per IP
const cspReports = rateLimiter(30, 60_000);

/** @param {http.ServerResponse} res @param {number} code @param {unknown} body */
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };

/** Read a small request body; null if it is larger than max. @param {http.IncomingMessage} req @param {number} max */
async function smallBody(req, max) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) return null; chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}

let shuttingDown = false;

// ---------- Routes ----------

/** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
async function route(req, res) {
  setSecurityHeaders(res);
  const url = new URL(req.url || '/', 'http://x');
  const p = url.pathname;

  if (p === '/health') {
    // Cloud Run's startup probe: a revision missing config never takes traffic.
    const ready = { config: missing.length === 0 || !PROD, api: Object.keys(API).length === Object.keys(API_FILES).length, static: files.count() > 0 };
    const ok = Object.values(ready).every(Boolean) && !shuttingDown;
    return json(res, ok ? 200 : 503, { ok, ...ready, liveSessions: live.activeSessions() });
  }

  if (p === '/api/token') {
    if (req.method !== 'POST' && req.method !== 'GET') return json(res, 405, { error: 'method not allowed' });
    const ip = clientIp(req);
    if (!allowedOrigin(req.headers.origin)) { log('WARNING', 'token refused: origin', { origin: req.headers.origin, ip }, req); return json(res, 403, { error: 'Origin not allowed' }); }
    if (burst.hit(ip)) return json(res, 429, { error: 'Too many sessions, wait a minute' });
    if (shuttingDown || live.activeSessions() >= MAX_LIVE_SESSIONS) return json(res, 503, { error: 'Voice is busy, try again in a minute' });
    const spent = (await usageTotals()).usd;
    if (spent >= BUDGET) { log('WARNING', 'token refused: budget', { spent, budget: BUDGET }, req); return json(res, 503, { error: 'Voice credit for this month is used up' }); }
    const who = await whoIs(req);
    if (!who && demoDaily.hit(ip)) return json(res, 429, { error: `The free demo allows ${DEMO_SESSIONS_PER_DAY} voice sessions a day. Sign in for more.` });
    const proto = req.headers['x-forwarded-proto'] === 'http' || (!req.headers['x-forwarded-proto'] && !PROD) ? 'ws' : 'wss';
    return json(res, 200, { url: `${proto}://${req.headers.host}/live?t=${mintTicket(who ? 'full' : 'demo')}`, model: LIVE_MODEL, backend: 'Vertex AI', session: who ? 'full' : 'demo' });
  }

  if (p === '/api/usage') {
    const who = await whoIs(req);
    if (!who || !isAdmin(who.email)) return json(res, who ? 403 : 401, { error: 'admin only' });
    const t = await usageTotals();
    return json(res, 200, { budget: BUDGET, spent: Math.round(t.usd * 10000) / 10000, left: Math.round((BUDGET - t.usd) * 100) / 100, tokens: t.tokens, turns: t.turns, month: t.month, since: t.since, updated: t.updated, store: t.store });
  }

  if (p === '/api/csp-report') {
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
    const body = await smallBody(req, 16 * 1024);
    if (body && !cspReports.hit(clientIp(req))) {
      /** @type {unknown} */ let report = body;
      try { report = JSON.parse(body); } catch { /* keep the raw text */ }
      log('WARNING', 'csp report', { report }, req);
    }
    res.writeHead(204); return res.end();
  }

  // The owner dashboard is the one page at /; old links (and invite links) keep working.
  if (p === '/owner' || p === '/owner.html') { res.writeHead(301, { location: `/${url.search}` }); return res.end(); }

  const api = API[p];
  if (api) return await api(req, res);
  if (p.startsWith('/api/')) {
    if (API_FILES[p]) return json(res, 503, { error: 'api not built' });
    return json(res, 404, { error: 'not found' });
  }
  return await files.serve(req, res, p);
}

const server = http.createServer(async (req, res) => {
  try {
    await route(req, res);
  } catch (e) {
    const bad = e instanceof URIError;
    if (!bad) logError(e, 'request', { path: req.url }, req);
    if (res.headersSent) { res.destroy(); return; }
    json(res, bad ? 400 : 500, { error: bad ? 'bad request' : 'server error' });
  }
});
server.on('upgrade', (req, socket, head) => {
  try { live.handleUpgrade(req, socket, head); } catch (e) { logError(e, 'upgrade', {}, req); socket.destroy(); }
});
server.on('clientError', (_e, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n'); else socket.destroy(); });

// ---------- Shutdown: Cloud Run sends SIGTERM and kills the instance 10 s later ----------

/** @param {string} signal */
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  const t0 = Date.now();
  const hard = setTimeout(() => process.exit(0), SHUTDOWN_MS);
  log('INFO', `${signal}: draining`, { liveSessions: live.activeSessions() });
  server.close(); // no new connections
  server.closeIdleConnections();
  await live.shutdown(SHUTDOWN_MS - 3000); // 1012 to every browser: reconnect elsewhere
  await flushUsage().catch((e) => logError(e, 'shutdown.usage'));
  log('INFO', 'shutdown done', { ms: Date.now() - t0 });
  await flushLogs();
  clearTimeout(hard);
  process.exit(0);
}
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT', () => { void shutdown('SIGINT'); });

server.on('error', (e) => {
  // Listening failed (port in use, no permission): nothing works, so fail fast and let Cloud Run restart us.
  logError(e, 'listen');
  flushLogs().then(() => process.exit(1));
});
server.listen(PORT, () => {
  log('INFO', `StockBolo on :${PORT}`, { region: REGION, model: LIVE_MODEL, files: files.count(), staticBytes: files.bytes(), prod: PROD });
  files.warm().catch((e) => logError(e, 'static.warm'));
});
