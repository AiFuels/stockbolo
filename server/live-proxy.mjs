// @ts-check
// The Gemini Live WebSocket proxy: browser <-> /live <-> Vertex AI BidiGenerateContent.
// Every frame from the browser is checked: valid JSON, setup first and only once, setup rebuilt under
// live-policy.mjs. Sessions are capped in length and number, kept alive with pings, closed when the
// browser cannot keep up, and logged once at the end with duration, close codes, tokens and cost.
import { randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { log, logError } from './log.mjs';
import { allowedOrigin, clientIp, redeemTicket } from './security.mjs';
import { addUsage } from './usage.mjs';
import {
  sanitizeSetup, PolicyError, MAX_PAYLOAD, MAX_QUEUE_FRAMES, MAX_QUEUE_BYTES, MAX_CLIENT_BUFFER, PING_MS,
  FULL_SESSION_S, DEMO_SESSION_S, MAX_LIVE_SESSIONS,
} from './live-policy.mjs';

/**
 * A close code the ws library will send as-is (1000-1014 except 1004-1006, and 3000-4999).
 * 1005 (no code) reads as a normal close; 1006 and anything else invalid as an upstream error.
 * @param {number} c
 */
export function passCode(c) {
  if ((c >= 1000 && c <= 1014 && c !== 1004 && c !== 1005 && c !== 1006) || (c >= 3000 && c <= 4999)) return c;
  return c === 1005 ? 1000 : 1011;
}

/** A close reason must fit in 123 bytes of UTF-8. @param {unknown} r */
const reason = (r) => {
  const b = Buffer.from(String(r ?? ''), 'utf8');
  return b.length <= 120 ? b.toString('utf8') : b.subarray(0, 120).toString('utf8').replace(/�+$/, '');
};

/** @typedef {import('node:http').IncomingMessage} Req */
/**
 * @typedef {{
 *   id: string, kind: 'full' | 'demo', ip: string, start: number, client: WebSocket, up?: WebSocket,
 *   alive: boolean, tokens: number, usd: number, frames: number, clientClose?: number, upClose?: number, why?: string,
 * }} Session
 */

/**
 * @param {{
 *   project: string, region: string, model: string,
 *   accessToken: () => Promise<string>,
 *   upstreamUrl?: string,
 * }} opts
 */
export function createLiveProxy(opts) {
  const host = opts.region === 'global' ? 'aiplatform.googleapis.com' : `${opts.region}-aiplatform.googleapis.com`;
  const upstreamUrl = opts.upstreamUrl || `wss://${host}/ws/google.cloud.aiplatform.v1beta1.LlmBidiService/BidiGenerateContent`;
  const modelName = `projects/${opts.project}/locations/${opts.region}/publishers/google/models/${opts.model}`;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  /** @type {Map<WebSocket, Session>} */
  const sessions = new Map();

  const ping = setInterval(() => {
    for (const s of sessions.values()) {
      if (!s.alive) { s.why = 'no pong'; s.client.terminate(); continue; }
      s.alive = false;
      try { s.client.ping(); } catch (e) { logError(e, 'live.ping'); }
    }
  }, PING_MS);
  ping.unref();

  /**
   * Refuse an upgrade with a plain HTTP status.
   * @param {import('node:stream').Duplex} socket @param {number} code @param {string} text
   */
  const refuse = (socket, code, text) => { socket.end(`HTTP/1.1 ${code} ${text}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`); };

  /**
   * @param {Req} req
   * @param {import('node:stream').Duplex} socket
   * @param {Buffer} head
   */
  function handleUpgrade(req, socket, head) {
    socket.on('error', (e) => log('INFO', 'upgrade socket error', { error: e.message }, req));
    let url;
    try { url = new URL(req.url || '/', 'http://x'); } catch { return refuse(socket, 400, 'Bad Request'); }
    if (url.pathname !== '/live') return refuse(socket, 404, 'Not Found');
    const origin = req.headers.origin;
    if (!allowedOrigin(origin)) { log('WARNING', 'live refused: origin', { origin, ip: clientIp(req) }, req); return refuse(socket, 403, 'Forbidden'); }
    if (sessions.size >= MAX_LIVE_SESSIONS) { log('WARNING', 'live refused: instance full', { active: sessions.size }, req); return refuse(socket, 503, 'Service Unavailable'); }
    const kind = redeemTicket(url.searchParams.get('t'));
    if (!kind) { log('WARNING', 'live refused: ticket', { ip: clientIp(req) }, req); return refuse(socket, 401, 'Unauthorized'); }
    wss.handleUpgrade(req, socket, head, (client) => { connect(client, kind, req).catch((e) => logError(e, 'live.connect', {}, req)); });
  }

  /**
   * @param {WebSocket} client @param {'full' | 'demo'} kind @param {Req} req
   */
  async function connect(client, kind, req) {
    /** @type {Session} */
    const s = { id: randomBytes(6).toString('hex'), kind, ip: clientIp(req), start: Date.now(), client, alive: true, tokens: 0, usd: 0, frames: 0 };
    sessions.set(client, s);
    /** @type {(string | Buffer)[]} */
    const queue = [];
    let queued = 0;
    let setupSeen = false;
    let closed = false;

    /** Close the browser side (the upstream follows in the close handler). @param {number} code @param {string} why */
    const end = (code, why) => {
      if (!s.why) s.why = why;
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) client.close(code, reason(why));
    };

    const limitS = kind === 'full' ? FULL_SESSION_S : DEMO_SESSION_S;
    const limit = setTimeout(() => end(4000, 'session time limit'), limitS * 1000);

    client.on('pong', () => { s.alive = true; });
    client.on('error', (e) => {
      // A bad frame (reserved bits, too large, invalid UTF-8) lands here; ws then closes the socket.
      log('WARNING', 'live client error', { session: s.id, error: e.message });
      s.why ||= `client error: ${e.message}`;
      s.up?.terminate();
    });

    client.on('message', (data) => {
      s.frames++;
      const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
      /** @type {any} */
      let m;
      try { m = JSON.parse(buf.toString('utf8')); } catch { return end(1007, 'frames must be JSON'); }
      if (!m || typeof m !== 'object' || Array.isArray(m)) return end(1007, 'frames must be JSON objects');
      /** @type {string | Buffer} */
      let out = buf;
      if ('setup' in m) {
        if (setupSeen) return end(1008, 'setup already sent');
        setupSeen = true;
        try { out = JSON.stringify({ setup: sanitizeSetup(m.setup, modelName) }); } catch (e) {
          return end(1008, e instanceof PolicyError ? e.message : 'invalid setup');
        }
      } else if (!setupSeen) return end(1008, 'setup must come first');
      if (s.up?.readyState === WebSocket.OPEN) { s.up.send(out, { binary: false }); return; }
      queued += out.length;
      queue.push(out);
      if (queue.length > MAX_QUEUE_FRAMES || queued > MAX_QUEUE_BYTES) end(1008, 'too much data before the session opened');
    });

    client.on('close', (code) => {
      closed = true;
      s.clientClose = code;
      clearTimeout(limit);
      sessions.delete(client);
      if (s.up && s.up.readyState !== WebSocket.CLOSED) {
        if (s.up.readyState === WebSocket.OPEN) s.up.close(1000, 'client left'); else s.up.terminate();
      }
      log('INFO', 'live session', {
        session: s.id, kind: s.kind, ip: s.ip, durationMs: Date.now() - s.start, clientClose: s.clientClose,
        upClose: s.upClose, why: s.why, frames: s.frames, tokens: s.tokens, usd: Math.round(s.usd * 1e6) / 1e6,
      });
    });

    let token;
    try { token = await opts.accessToken(); } catch (e) {
      logError(e, 'live.auth', { session: s.id });
      return end(1011, 'upstream auth failed');
    }
    if (closed) return; // the browser left while we were fetching the token: never dial Vertex

    const up = new WebSocket(upstreamUrl, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
    s.up = up;
    up.on('open', () => { for (const d of queue.splice(0)) up.send(d, { binary: false }); queued = 0; });
    up.on('message', (data, isBinary) => {
      const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (client.readyState === WebSocket.OPEN) {
        if (client.bufferedAmount > MAX_CLIENT_BUFFER) return end(1013, 'client too slow');
        client.send(buf, { binary: isBinary });
      }
      // Only frames that mention usageMetadata are parsed; audio chunks are never turned into strings.
      if (buf.indexOf('usageMetadata') !== -1) {
        try {
          const { usd, tokens } = addUsage(JSON.parse(buf.toString('utf8')).usageMetadata);
          s.usd += usd; s.tokens += tokens;
        } catch (e) { logError(e, 'live.usage', { session: s.id }); }
      }
    });
    up.on('close', (code, r) => {
      s.upClose = code;
      s.why ||= `upstream closed: ${String(r || '') || code}`;
      if (client.readyState === WebSocket.OPEN) client.close(passCode(code), reason(r));
    });
    up.on('error', (e) => {
      logError(e, 'live.upstream', { session: s.id });
      end(1011, 'upstream error');
    });
  }

  return {
    handleUpgrade,
    activeSessions: () => sessions.size,
    /**
     * Close every session with 1012 (service restart) so browsers reconnect to another instance.
     * Resolves when all are closed, or after waitMs.
     * @param {number} waitMs
     */
    shutdown(waitMs) {
      clearInterval(ping);
      for (const s of sessions.values()) { s.why = 'service restart'; s.client.close(1012, 'service restart'); }
      return new Promise((ok) => {
        const t0 = Date.now();
        const tick = setInterval(() => {
          if (sessions.size === 0 || Date.now() - t0 > waitMs) {
            clearInterval(tick);
            for (const s of sessions.values()) { s.client.terminate(); s.up?.terminate(); }
            ok(undefined);
          }
        }, 25);
      });
    },
  };
}
