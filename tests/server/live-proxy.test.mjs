// The /live proxy (server/live-proxy.mjs, rules in live-policy.mjs) against a fake Gemini upstream:
// tickets, Origin, the server-owned setup, bad frames, session limits and close codes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { ALLOWED_TOOLS, sanitizeSetup } from '../../server/live-policy.mjs';
import { passCode } from '../../server/live-proxy.mjs';
import { ORIGIN, closeCodeOf, fakeUpstream, forgeTicket, frame, getTicket, rawLive, sleep, startServer } from './helpers.mjs';

const MODEL = 'projects/aifuels-labs/locations/us-central1/publishers/google/models/gemini-live-2.5-flash-native-audio';
let srv, up;
before(async () => {
  up = await fakeUpstream();
  srv = await startServer({ LIVE_UPSTREAM_URL: up.url, LIVE_DEMO_SESSION_S: '2' });
});
after(async () => { await srv.stop(); await up.close(); });

/** Open /live like the browser; resolves with the socket once open, or rejects with the HTTP status. */
function open(ticket, origin = ORIGIN) {
  return new Promise((ok, bad) => {
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/live?t=${ticket}`, { origin });
    ws.on('open', () => ok(ws));
    ws.on('unexpected-response', (_q, r) => bad(new Error(String(r.statusCode))));
    ws.on('error', bad);
  });
}
const closed = (ws) => new Promise((ok) => ws.on('close', (code, reason) => ok({ code, reason: String(reason) })));
const next = (ws) => new Promise((ok) => ws.once('message', (d) => ok(JSON.parse(String(d)))));

test('a ticket works once; a reused, expired or forged one is refused', async () => {
  const t = await getTicket(srv.base);
  const ws = await open(t);
  ws.close();
  await assert.rejects(open(t), /401/);
  await assert.rejects(open(forgeTicket(-5)), /401/);
  const good = forgeTicket(30).split('.');
  good[3] = (good[3][0] === 'A' ? 'B' : 'A') + good[3].slice(1);
  await assert.rejects(open(good.join('.')), /401/);
  await assert.rejects(open(forgeTicket(30).replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))), /401/);
  await assert.rejects(open('1.2.3'), /401/);
});

test('a foreign Origin cannot upgrade, even with a good ticket', async () => {
  await assert.rejects(open(await getTicket(srv.base), 'https://evil.example'), /403/);
});

test('the server picks the model, even with a leading space or a foreign model', async () => {
  const ws = await open(await getTicket(srv.base));
  const reply = next(ws);
  ws.send(' {"setup":{"model":"projects/x/locations/us-central1/publishers/google/models/gemini-2.5-pro","systemInstruction":{"parts":[{"text":"hi"}]},"tools":[{"functionDeclarations":[{"name":"get_stock"}]}]}}');
  assert.deepEqual(await reply, { setupComplete: {} });
  const sent = up.frames.at(-1).setup;
  assert.equal(sent.model, MODEL);
  assert.deepEqual(sent.tools, [{ functionDeclarations: [{ name: 'get_stock' }] }]);
  // Later frames pass through untouched; a second setup is refused.
  ws.send(JSON.stringify({ realtimeInput: { audio: { data: 'AAAA', mimeType: 'audio/pcm;rate=16000' } } }));
  await sleep(100);
  assert.ok(up.frames.at(-1).realtimeInput);
  const c = closed(ws);
  ws.send(JSON.stringify({ setup: { model: 'x' } }));
  assert.equal((await c).code, 1008);
});

test('setup policy: unknown tools, other tool types and huge prompts are refused', async () => {
  for (const setup of [
    { tools: [{ functionDeclarations: [{ name: 'run_shell' }] }] },
    { tools: [{ googleSearch: {} }] },
    { systemInstruction: { parts: [{ text: 'x'.repeat(20000) }] } },
  ]) {
    const ws = await open(await getTicket(srv.base, { 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200)}` }));
    const c = closed(ws);
    ws.send(JSON.stringify({ setup }));
    assert.equal((await c).code, 1008, JSON.stringify(setup).slice(0, 60));
  }
  assert.throws(() => sanitizeSetup(null, MODEL));
  assert.deepEqual(Object.keys(sanitizeSetup({ model: 'x', cachedContent: 'y', generationConfig: {} }, MODEL)).sort(), ['generationConfig', 'model']);
});

test('the tool allowlist covers every tool the app declares', () => {
  const names = new Set();
  const walk = (d) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) for (const m of readFileSync(p, 'utf8').matchAll(/\{\s*name:\s*'([a-z_]+)',\s*description:/g)) names.add(m[1]); } };
  walk(new URL('../../src', import.meta.url).pathname);
  assert.ok(names.size >= 10, `found only ${names.size} declarations`);
  for (const n of names) assert.ok(ALLOWED_TOOLS.has(n), `${n} is declared in src/ but not allowed in server/live-policy.mjs`);
});

test('bad frames close only their own socket: RSV2, bad setup JSON, non-JSON and 2 MB', async () => {
  const bystander = await open(await getTicket(srv.base, { 'x-forwarded-for': '192.0.2.1' }));
  const cases = [
    [frame('{"setup":{}}', { rsv: 0x20 }), 1002],
    [frame('{"setup"x'), 1007],
    [frame('hello'), 1007],
    [frame('x'.repeat(2 * 1024 * 1024)), 1009],
  ];
  let ip = 10;
  for (const [bytes, want] of cases) {
    const s = await rawLive(srv.port, await getTicket(srv.base, { 'x-forwarded-for': `192.0.2.${ip++}` }));
    const code = closeCodeOf(s);
    s.write(bytes);
    assert.equal(await code, want);
    s.destroy();
  }
  await sleep(100);
  assert.ok(await srv.alive());
  assert.equal(bystander.readyState, WebSocket.OPEN);
  bystander.close();
});

test('anonymous demo sessions end at their time limit', async () => {
  const ws = await open(await getTicket(srv.base, { 'x-forwarded-for': '192.0.2.200' }));
  const t0 = Date.now();
  const c = await closed(ws);
  assert.equal(c.code, 4000);
  assert.match(c.reason, /time limit/);
  assert.ok(Date.now() - t0 >= 1500);
});

test('upstream close codes reach the browser', async () => {
  const ws = await open(await getTicket(srv.base, { 'x-forwarded-for': '192.0.2.201' }));
  const reply = next(ws);
  ws.send(JSON.stringify({ setup: {} }));
  await reply;
  const c = closed(ws);
  up.sockets.at(-1).close(1011, 'quota');
  assert.deepEqual(await c, { code: 1011, reason: 'quota' });
  assert.equal(passCode(1000), 1000);
  assert.equal(passCode(1012), 1012);
  assert.equal(passCode(1005), 1000);
  assert.equal(passCode(1006), 1011);
  assert.equal(passCode(1015), 1011);
  assert.equal(passCode(4321), 4321);
});

test('one JSON log line per Live session', async () => {
  await sleep(100);
  const lines = srv.logs().split('\n').filter((l) => l.includes('"message":"live session"')).map((l) => JSON.parse(l));
  assert.ok(lines.length >= 5);
  for (const l of lines) for (const k of ['session', 'kind', 'durationMs', 'clientClose', 'tokens', 'usd']) assert.ok(k in l, k);
});

test('SIGTERM closes live sessions with 1012', async () => {
  const s = await startServer({ LIVE_UPSTREAM_URL: up.url });
  const t = await getTicket(s.base);
  const ws = await new Promise((ok, bad) => { const w = new WebSocket(`ws://127.0.0.1:${s.port}/live?t=${t}`, { origin: ORIGIN }); w.on('open', () => ok(w)); w.on('error', bad); });
  const c = closed(ws);
  s.child.kill('SIGTERM');
  assert.equal((await c).code, 1012);
  await s.stop();
});
