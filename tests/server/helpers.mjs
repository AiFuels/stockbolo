// Shared by the server tests: start server/server.mjs on a free port against a small fake dist,
// optionally next to a fake Gemini Live upstream. No credentials and no network are needed.
import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';

const root = new URL('../../', import.meta.url).pathname;
export const ORIGIN = 'https://stockbolo.com';
export const SECRET = `test-secret-${randomBytes(8).toString('hex')}`;

export function fakeDist() {
  const dir = mkdtempSync(path.join(tmpdir(), 'sb-dist-'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'index.html'), `<!doctype html><title>StockBolo</title>${'x'.repeat(4000)}`);
  writeFileSync(path.join(dir, 'admin.html'), '<!doctype html><title>Admin</title>');
  writeFileSync(path.join(dir, 'assets', 'main-abc123.js'), 'console.log(1);'.repeat(500));
  writeFileSync(path.join(dir, 'demo.mp4'), randomBytes(3 * 1024 * 1024));
  return dir;
}

const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, () => { const p = /** @type {net.AddressInfo} */ (s.address()).port; s.close(() => ok(p)); }); });

/** A fake Vertex Live endpoint: records every frame and answers setup with setupComplete. */
export async function fakeUpstream() {
  const port = await freePort();
  const wss = new WebSocketServer({ port });
  const frames = [];
  const sockets = [];
  wss.on('connection', (ws) => {
    sockets.push(ws);
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      frames.push(m);
      if (m.setup) ws.send(JSON.stringify({ setupComplete: {} }));
    });
  });
  return { url: `ws://127.0.0.1:${port}`, frames, sockets, close: () => new Promise((ok) => wss.close(() => ok())) };
}

/** Start the server; resolves once it is listening. */
export async function startServer(env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server/server.mjs'], {
    cwd: root,
    env: { PATH: process.env.PATH, PORT: String(port), DIST: fakeDist(), TICKET_SECRET: SECRET, USAGE_STORE: 'memory', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  await new Promise((ok, bad) => {
    const t = setTimeout(() => bad(new Error(`server did not start:\n${out}`)), 15000);
    const check = () => { if (out.includes('StockBolo on :')) { clearTimeout(t); ok(); } };
    child.stdout.on('data', check);
    child.on('exit', (c) => { clearTimeout(t); bad(new Error(`server exited ${c}:\n${out}`)); });
  });
  const base = `http://127.0.0.1:${port}`;
  return {
    port, base, child, logs: () => out,
    alive: async () => (await fetch(`${base}/health`)).status === 200,
    stop: () => new Promise((ok) => { if (child.exitCode !== null) return ok(); child.once('exit', ok); child.kill('SIGTERM'); }),
  };
}

/** A ticket signed with the test secret (lets a test forge expired ones). */
export function forgeTicket(expSecondsFromNow, kind = 'd') {
  const payload = `${Math.floor(Date.now() / 1000) + expSecondsFromNow}.${randomBytes(16).toString('base64url')}.${kind}`;
  return `${payload}.${createHmac('sha256', SECRET).update(payload).digest('base64url')}`;
}

/** Ask the server for a ticket the way the browser does. */
export async function getTicket(base, headers = {}) {
  const r = await fetch(`${base}/api/token`, { method: 'POST', headers: { origin: ORIGIN, ...headers } });
  const j = await r.json();
  if (!r.ok) throw new Error(`token ${r.status} ${j.error}`);
  return new URL(j.url).searchParams.get('t');
}

/** Raw HTTP request on a socket, for paths fetch() refuses to send. Resolves with the status line. */
export function rawRequest(port, text) {
  return new Promise((ok, bad) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(text));
    let buf = '';
    s.on('data', (d) => { buf += d; if (buf.includes('\r\n')) { ok(buf.split('\r\n')[0]); s.destroy(); } });
    s.on('error', bad);
    s.on('close', () => ok(buf.split('\r\n')[0]));
  });
}

/** Open /live with a raw socket so a test can write malformed frames. Resolves once upgraded. */
export function rawLive(port, ticket, origin = ORIGIN) {
  return new Promise((ok, bad) => {
    const s = net.connect(port, '127.0.0.1', () => {
      s.write(`GET /live?t=${ticket} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nOrigin: ${origin}\r\n` +
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
    s.once('data', (d) => (String(d).startsWith('HTTP/1.1 101') ? ok(s) : bad(new Error(String(d).split('\r\n')[0]))));
    s.on('error', bad);
  });
}

/** A masked client frame. rsv: extra bits in the first byte (0x20 = RSV2). */
export function frame(payload, { opcode = 1, rsv = 0 } = {}) {
  const data = Buffer.from(payload);
  const mask = randomBytes(4);
  const len = data.length;
  const head = len < 126 ? Buffer.from([0x80 | rsv | opcode, 0x80 | len])
    : len < 65536 ? Buffer.from([0x80 | rsv | opcode, 0x80 | 126, len >> 8, len & 255])
      : Buffer.concat([Buffer.from([0x80 | rsv | opcode, 0x80 | 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(len)); return b; })()]);
  const masked = Buffer.from(data.map((b, i) => b ^ mask[i % 4]));
  return Buffer.concat([head, mask, masked]);
}

/** Resolves with the close code once the server closes the raw socket (or the socket ends). */
export function closeCodeOf(sock) {
  return new Promise((ok) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      // find a close frame (opcode 8) from the server (unmasked)
      for (let i = 0; i + 1 < buf.length; i++) if ((buf[i] & 0x0f) === 8 && (buf[i] & 0x80)) { const len = buf[i + 1] & 0x7f; if (len >= 2 && buf.length >= i + 4) return ok(buf.readUInt16BE(i + 2)); }
    });
    sock.on('close', () => ok(null));
  });
}

export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
