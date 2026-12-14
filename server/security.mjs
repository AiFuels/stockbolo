// @ts-check
// Who may use the server, and how much: response security headers, the Origin allowlist,
// the client IP, rate limits, single-use Live tickets and Google ID-token checks.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { log } from './log.mjs';

export const PROD = process.env.NODE_ENV === 'production';

// ---------- Response headers ----------

// The full policy runs in Report-Only mode first: violations are logged at /api/csp-report, nothing breaks.
// Once the reports are clean, move it to Content-Security-Policy.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  // The hashes are index.html's font-loading onload="this.media='all'" and its inline head script (the
  // last venue's still picture); keep them in step if either changes.
  "script-src 'self' blob: 'unsafe-hashes' 'sha256-MhtPZXr7+LpJUY5qtMutB+qWfQtMaPccfe7QXtCcEYc=' 'sha256-I/xmGaHG9GSC2OhwiTWxoR6CfI6NxT20/bEnwim45C0=' https://accounts.google.com/gsi/client https://maps.googleapis.com https://maps.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.googleusercontent.com https://*.gstatic.com https://*.googleapis.com https://*.ggpht.com https://tile.openstreetmap.org",
  "connect-src 'self' wss: https://*.googleapis.com https://accounts.google.com",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  'frame-src https://accounts.google.com',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  'report-uri /api/csp-report',
].join('; ');

/** Headers on every response. Enforced now: HSTS, nosniff, referrer, no framing, permissions. */
export const SECURITY_HEADERS = {
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'",
  'content-security-policy-report-only': CSP_REPORT_ONLY,
  'permissions-policy': 'microphone=(self), geolocation=(self), camera=(), payment=(), usb=()',
};

/** @param {import('node:http').ServerResponse} res */
export function setSecurityHeaders(res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
}

// ---------- Origin ----------

const SERVICE_HOST = process.env.SERVICE_HOST || 'stockbolo-yj47hrav5a-uc.a.run.app';
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// stockbolo.com, www, the service's own run.app URL and its tagged preview revisions (<tag>---<host>).
const ORIGIN_RE = new RegExp(`^https://((www\\.)?stockbolo\\.com|([a-z0-9-]+---)?${escapeRe(SERVICE_HOST)})$`);
const LOCAL_RE = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * Browsers always send Origin on a POST fetch and on a WebSocket upgrade, so a missing one is refused too.
 * @param {string | undefined} origin
 */
export function allowedOrigin(origin) {
  if (!origin) return false;
  return ORIGIN_RE.test(origin) || EXTRA_ORIGINS.includes(origin) || (!PROD && LOCAL_RE.test(origin));
}

// ---------- Client IP and rate limits ----------

/**
 * Google's front end appends the address it saw to X-Forwarded-For, so the LAST entry is the real
 * client; anything before it was written by the client and can be anything.
 * @param {import('node:http').IncomingMessage} req
 */
export function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '');
  const last = xff.split(',').map((s) => s.trim()).filter(Boolean).pop();
  return last || req.socket.remoteAddress || 'local';
}

/**
 * A sliding-window counter per key. Old keys are pruned on a timer, so the map cannot grow without bound.
 * @param {number} limit
 * @param {number} windowMs
 */
export function rateLimiter(limit, windowMs) {
  /** @type {Map<string, number[]>} */
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, ts] of hits) if (!ts.length || now - ts[ts.length - 1] >= windowMs) hits.delete(k);
  }, Math.min(windowMs, 60_000));
  timer.unref();
  return {
    /** Count one hit; true when the key is over the limit. @param {string} key */
    hit(key) {
      const now = Date.now();
      const r = (hits.get(key) || []).filter((t) => now - t < windowMs);
      r.push(now);
      hits.set(key, r);
      return r.length > limit;
    },
    /** @param {string} key */
    count(key) { const now = Date.now(); return (hits.get(key) || []).filter((t) => now - t < windowMs).length; },
    size: () => hits.size,
    stop: () => clearInterval(timer),
  };
}

// ---------- Live tickets ----------

const TICKET_TTL_S = Number(process.env.TICKET_TTL_S || 30);
/** @typedef {'full' | 'demo'} SessionKind */

let secret = process.env.TICKET_SECRET || '';
if (!secret) {
  // Production refuses to start without it (see server.mjs). In dev a random one is fine.
  secret = randomBytes(32).toString('hex');
}
const b64url = (/** @type {Buffer} */ b) => b.toString('base64url');
const sign = (/** @type {string} */ payload) => createHmac('sha256', secret).update(payload).digest();

/** @type {Map<string, number>} nonce -> expiry (seconds); a nonce is kept until its ticket would have expired anyway */
const usedNonces = new Map();
setInterval(() => { const now = Date.now() / 1000; for (const [n, exp] of usedNonces) if (exp < now) usedNonces.delete(n); }, 30_000).unref();

/**
 * A short-lived, single-use ticket for one /live connection: exp.nonce.kind.hmac.
 * @param {SessionKind} kind
 */
export function mintTicket(kind) {
  const payload = `${Math.floor(Date.now() / 1000) + TICKET_TTL_S}.${b64url(randomBytes(16))}.${kind === 'full' ? 'f' : 'd'}`;
  return `${payload}.${b64url(sign(payload))}`;
}

/**
 * Check a ticket and use it up. Returns the session kind, or null if it is forged, expired or reused.
 * @param {string | null | undefined} t
 * @returns {SessionKind | null}
 */
export function redeemTicket(t) {
  const parts = String(t || '').split('.');
  if (parts.length !== 4) return null;
  const [exp, nonce, kind, sig] = parts;
  const want = sign(`${exp}.${nonce}.${kind}`);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || b64url(got) !== sig || !timingSafeEqual(got, want)) return null;
  if (!(Number(exp) >= Date.now() / 1000)) return null;
  if (usedNonces.has(nonce)) return null;
  usedNonces.set(nonce, Number(exp));
  return kind === 'f' ? 'full' : 'demo';
}

// ---------- Google sign-in ----------

const oauth = new OAuth2Client();

/**
 * The signed-in user behind a Bearer Google ID token, or null.
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<{ email: string } | null>}
 */
export async function whoIs(req) {
  const h = String(req.headers.authorization || '');
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!tok || !process.env.GOOGLE_CLIENT_ID) return null;
  try {
    const t = await oauth.verifyIdToken({ idToken: tok, audience: process.env.GOOGLE_CLIENT_ID });
    const p = t.getPayload();
    return p?.email && p.email_verified ? { email: p.email.toLowerCase() } : null;
  } catch (e) {
    log('INFO', 'id token rejected', { reason: e instanceof Error ? e.message : String(e) }, req);
    return null;
  }
}

/** @param {string} email */
export const isAdmin = (email) =>
  (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).includes(email);
