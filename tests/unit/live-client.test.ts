// The Gemini Live client (src/live.ts) against a fake WebSocket, a fake /api/token and a fake clock:
// message ordering, the goAway swap, reconnect backoff, the idle cutoff and the ID token.
// Also the two audio worklets, run as plain code with a fake audio thread.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Agent, BACKOFF_MS, type Deps, HIDDEN_MS, IDLE_MS, type SocketLike, type Status, freshIdToken } from '../../src/live';
import { PLAYBACK_SOURCE } from '../../src/voice/playback-worklet';
import { CAPTURE_SOURCE } from '../../src/voice/capture-worklet';
import { seed } from '../../shared/seed';

// ---------- fakes ----------
class Clock {
  t = 0; private q: { at: number; fn: () => void; id: number }[] = []; private n = 0;
  setTimeout = (fn: () => void, ms: number) => { const id = ++this.n; this.q.push({ at: this.t + ms, fn, id }); return id; };
  clearTimeout = (id: unknown) => { this.q = this.q.filter((x) => x.id !== id); };
  now = () => this.t;
  async advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      this.q.sort((a, b) => a.at - b.at);
      const next = this.q[0];
      if (!next || next.at > end) break;
      this.q.shift(); this.t = next.at; next.fn();
      await flush();
    }
    this.t = end;
    await flush();
  }
}
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

class FakeWS implements SocketLike {
  static all: FakeWS[] = [];
  readyState = 0; binaryType = 'blob'; sent: Record<string, unknown>[] = []; closedWith?: number;
  onopen: SocketLike['onopen'] = null; onmessage: SocketLike['onmessage'] = null; onerror: SocketLike['onerror'] = null; onclose: SocketLike['onclose'] = null;
  constructor(public url: string) { FakeWS.all.push(this); }
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close(code = 1000) { if (this.readyState === 3) return; this.closedWith = code; this.readyState = 3; this.onclose?.({ code, reason: '' }); }
  // server side
  open() { this.readyState = 1; this.onopen?.({}); }
  recv(m: unknown, binary = true) { this.onmessage?.({ data: binary ? new TextEncoder().encode(JSON.stringify(m)).buffer : JSON.stringify(m) }); }
  ready() { this.open(); this.recv({ setupComplete: {} }); }
  drop(code: number, reason = '') { this.readyState = 3; this.onclose?.({ code, reason }); }
  get setup() { return (this.sent.find((m) => 'setup' in m) as { setup: Record<string, unknown> } | undefined)?.setup; }
  get audio() { return this.sent.filter((m) => 'realtimeInput' in m && (m.realtimeInput as { audio?: { data: string } }).audio).map((m) => (m.realtimeInput as { audio: { data: string } }).audio.data); }
}

function rig(opts: { idToken?: string; tokenStatus?: () => number; session?: 'full' | 'demo' } = {}) {
  FakeWS.all = [];
  const clock = new Clock();
  const calls: string[] = [];
  const statuses: [Status, string | undefined][] = [];
  const tokenReqs: RequestInit[] = [];
  const toolsRun: string[] = [];
  const deps: Partial<Deps> = {
    WebSocket: FakeWS,
    fetch: async (_url, init) => {
      tokenReqs.push(init);
      const status = opts.tokenStatus?.() ?? 200;
      return { ok: status === 200, status, json: async () => status === 200 ? { url: `ws://x/live?t=${tokenReqs.length}`, model: 'm', backend: 'Vertex AI', session: opts.session ?? 'full' } : { error: 'Too many sessions' } };
    },
    idToken: () => opts.idToken ?? '',
    cafe: () => seed().cafe!,
    state: () => seed(),
    tools: { get_stock: (a) => { toolsRun.push('get_stock'); return { ok: true, a }; }, reject_order: () => { toolsRun.push('reject_order'); return { ok: true }; } },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, now: clock.now,
  };
  const agent = new Agent({
    status: (s, d) => { statuses.push([s, d]); },
    inText: (t) => calls.push(`in:${t}`), outText: (t) => calls.push(`out:${t}`), audio: (b) => calls.push(`audio:${b}`),
    interrupted: () => calls.push('interrupted'), turnDone: () => calls.push('done'),
    toolEvent: (n, _a, r) => calls.push(`tool:${n}:${r.ok}`),
  }, deps);
  return { agent, clock, calls, statuses, tokenReqs, toolsRun, last: () => FakeWS.all[FakeWS.all.length - 1] as FakeWS };
}

async function connected(r: ReturnType<typeof rig>) {
  const p = r.agent.connect();
  await flush();
  r.last().ready();
  await p;
  return r.last();
}

const jwt = (exp: number) => `h.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.s`;

// ---------- tests ----------
test('signed in: /api/token gets the Google ID token as a bearer; signed out or expired: no header', async () => {
  const good = jwt(Math.floor(Date.now() / 1000) + 3600);
  const a = rig({ idToken: good });
  await connected(a);
  assert.equal((a.tokenReqs[0]!.headers as Record<string, string>).authorization, `Bearer ${good}`);
  const b = rig({ idToken: jwt(Math.floor(Date.now() / 1000) - 10) });
  await connected(b);
  assert.deepEqual(b.tokenReqs[0]!.headers, {});
  assert.equal(freshIdToken('garbage'), '');
});

test('setup: arraybuffer frames, registry declarations, the café from CafeContext', async () => {
  const r = rig();
  const ws = await connected(r);
  assert.equal(ws.binaryType, 'arraybuffer');
  const setup = ws.setup as { systemInstruction: { parts: { text: string }[] }; tools: { functionDeclarations: { name: string; parameters: unknown }[] }[] };
  const text = setup.systemInstruction.parts[0]!.text;
  assert.match(text, /assistant at Kesar Café, Koregaon Park, Pune\./);
  assert.match(text, /Patil only sells vegetables/);
  const draft = setup.tools[0]!.functionDeclarations.find((d) => d.name === 'draft_purchase_order');
  assert.match(JSON.stringify(draft?.parameters), /sharma, gupta or patil/);
  assert.deepEqual(r.statuses.at(-1), ['live', 'm · Vertex AI']);
});

test('binary frames are handled synchronously and in arrival order', async () => {
  const r = rig();
  const ws = await connected(r);
  ws.recv({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'A' } }] } } });
  ws.recv({ serverContent: { interrupted: true } });
  ws.recv({ serverContent: { outputTranscription: { text: 'hi' } } }, false);
  ws.recv({ serverContent: { turnComplete: true } });
  assert.deepEqual(r.calls, ['audio:A', 'interrupted', 'out:hi', 'done']); // no await needed
});

test('tools: voice tools run, screen-only and unknown tools are refused, one toolResponse', async () => {
  const r = rig();
  const ws = await connected(r);
  ws.recv({ toolCall: { functionCalls: [{ id: '1', name: 'get_stock', args: { item: 'paneer' } }, { id: '2', name: 'reject_order' }, { id: '3', name: 'rm_rf' }] } });
  await flush();
  assert.deepEqual(r.toolsRun, ['get_stock']);
  const resp = ws.sent.find((m) => 'toolResponse' in m) as { toolResponse: { functionResponses: { id: string; response: { ok: boolean } }[] } };
  assert.deepEqual(resp.toolResponse.functionResponses.map((f) => [f.id, f.response.ok]), [['1', true], ['2', false], ['3', false]]);
});

test('goAway: the next socket opens resumed before the old one closes; held mic audio goes to it', async () => {
  const r = rig();
  const old = await connected(r);
  old.recv({ sessionResumptionUpdate: { resumable: true, newHandle: 'H1' } });
  old.recv({ goAway: { timeLeft: '10s' } });
  await flush();
  const next = r.last();
  assert.notEqual(next, old);
  assert.equal(r.tokenReqs.length, 2);
  r.agent.audio('a1');                      // old still open: goes to the old session
  assert.deepEqual(old.audio, ['a1']);
  old.drop(1000);                           // Vertex closes before the new one is ready
  assert.equal(r.agent.connected, true, 'the swap is still in progress; no reconnect from the old close');
  next.open();
  assert.deepEqual((next.setup as { sessionResumption: unknown }).sessionResumption, { handle: 'H1' });
  for (let i = 0; i < 12; i++) r.agent.audio(`b${i}`); // held, at most 1 s (10 chunks)
  next.recv({ setupComplete: {} });
  await flush();
  assert.equal(r.agent.ws, next);
  assert.deepEqual(next.audio, ['b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10', 'b11']);
  r.agent.audio('c');
  assert.equal(next.audio.at(-1), 'c');
  assert.equal(r.tokenReqs.length, 2, 'one new session, no extra reconnect');
});

test('goAway while the old socket is still open closes it once the new one is ready', async () => {
  const r = rig();
  const old = await connected(r);
  old.recv({ sessionResumptionUpdate: { resumable: true, newHandle: 'H' } });
  old.recv({ goAway: {} });
  await flush();
  const next = r.last();
  next.ready();
  await flush();
  assert.equal(old.closedWith, 1000);
  assert.equal(r.agent.ws, next);
  assert.equal(r.statuses.filter(([s]) => s === 'connecting').length, 1, 'no visible reconnect during the swap');
});

test('1012 (server restart) reconnects within 2 s, resumed', async () => {
  const r = rig();
  const ws = await connected(r);
  ws.recv({ sessionResumptionUpdate: { resumable: true, newHandle: 'H' } });
  ws.drop(1012, 'service restart');
  await r.clock.advance(BACKOFF_MS[0]!);
  const next = r.last();
  assert.notEqual(next, ws);
  next.ready();
  await flush();
  assert.ok(r.clock.t < 2000);
  assert.equal(r.agent.connected, true);
  assert.deepEqual((next.setup as { sessionResumption: unknown }).sessionResumption, { handle: 'H' });
});

test('backoff: 250, 500, 1000, 2000, 4000 ms, then give up with an error', async () => {
  let fail = false;
  const r = rig({ tokenStatus: () => fail ? 503 : 200 });
  const ws = await connected(r);
  fail = true;
  ws.drop(1011, 'upstream error');
  for (const wait of BACKOFF_MS) {
    const before = r.tokenReqs.length;
    await r.clock.advance(wait - 1);
    assert.equal(r.tokenReqs.length, before, `no try before ${wait} ms`);
    await r.clock.advance(1);
    assert.equal(r.tokenReqs.length, before + 1, `a try after ${wait} ms`);
    assert.equal(r.statuses.at(-1)![0], wait === 4000 ? 'error' : 'connecting');
  }
  await r.clock.advance(60_000);
  assert.equal(r.tokenReqs.length - 1, BACKOFF_MS.length);
  assert.deepEqual(BACKOFF_MS, [250, 500, 1000, 2000, 4000]);
});

test('a demo session reconnects once at most (each one costs one of the few a day)', async () => {
  let fail = false;
  const r = rig({ session: 'demo', tokenStatus: () => fail ? 429 : 200 });
  const ws = await connected(r);
  fail = true;
  ws.drop(1012);
  await r.clock.advance(20_000);
  assert.equal(r.tokenReqs.length, 2);
  assert.equal(r.statuses.at(-1)![0], 'error');
});

test('the session time limit (4000) and policy closes do not reconnect', async () => {
  const r = rig();
  (await connected(r)).drop(4000, 'session time limit');
  await r.clock.advance(10_000);
  assert.equal(r.tokenReqs.length, 1);
  assert.equal(r.statuses.at(-1)![0], 'paused');
  const s = rig();
  (await connected(s)).drop(1008, 'tool x is not allowed');
  await s.clock.advance(10_000);
  assert.equal(s.tokenReqs.length, 1);
  assert.deepEqual(s.statuses.at(-1), ['error', 'tool x is not allowed']);
});

test('idle cutoff: 3 minutes with no speech or model turn pauses the session; activity pushes it back', async () => {
  const r = rig();
  const ws = await connected(r);
  await r.clock.advance(IDLE_MS - 10_000);
  ws.recv({ serverContent: { inputTranscription: { text: 'paneer' } } });
  await r.clock.advance(IDLE_MS - 1000);
  assert.equal(r.agent.connected, true);
  for (let i = 0; i < 1000; i++) r.agent.audio('ambient'); // streamed ambient audio is not activity
  await r.clock.advance(2000);
  assert.equal(r.agent.connected, false);
  assert.equal(ws.readyState, 3);
  assert.equal(r.statuses.at(-1)![0], 'paused');
  await r.clock.advance(60_000);
  assert.equal(r.tokenReqs.length, 1, 'a paused session does not reconnect by itself');
});

test('hidden tab: the session pauses 30 s after the tab is hidden, not if it comes back', async () => {
  const r = rig();
  await connected(r);
  r.agent.hidden(true);
  await r.clock.advance(HIDDEN_MS - 1000);
  r.agent.hidden(false);
  await r.clock.advance(5000);
  assert.equal(r.agent.connected, true);
  r.agent.hidden(true);
  await r.clock.advance(HIDDEN_MS);
  assert.equal(r.agent.connected, false);
  assert.equal(r.statuses.at(-1)![0], 'paused');
});

test('close() during connect never adopts the socket; same-mode setMode is free', async () => {
  const r = rig();
  const p = r.agent.connect();
  await flush();
  r.agent.close();
  r.last().ready();
  await p;
  assert.equal(r.agent.connected, false);
  const s = rig();
  await connected(s);
  await s.agent.setMode('auto');
  assert.equal(s.tokenReqs.length, 1);
});

// ---------- worklets ----------
type Proc = { port: { onmessage: ((e: { data: unknown }) => void) | null; posted: unknown[] }; process(i: Float32Array[][], o: Float32Array[][]): boolean } & Record<string, unknown>;
function loadWorklet(source: string, rate: number): () => Proc {
  let Cls: new () => Proc = class {} as never;
  class Base { port = { onmessage: null, posted: [] as unknown[], postMessage(m: unknown) { this.posted.push(m); } }; }
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', source)(Base, (_n: string, c: new () => Proc) => { Cls = c; }, rate);
  return () => new Cls();
}

test('playback worklet: an 80 ms main-thread stall at reply start causes no underrun', () => {
  const p = loadWorklet(PLAYBACK_SOURCE, 48000)();
  const out = new Float32Array(128);
  const chunk = () => { const a = new Int16Array(960); for (let i = 0; i < a.length; i++) a[i] = Math.round(Math.sin(i / 5) * 8000); return a.buffer; }; // 40 ms at 24 kHz
  // Gemini delivers a 2 s reply in 40 ms chunks at real-time pace, but the first arrive 80 ms late in a burst.
  const arrivals: number[] = []; for (let k = 0; k < 50; k++) arrivals.push(k < 3 ? 0.08 : k * 0.04);
  let t = 0, next = 0;
  for (let block = 0; block < Math.ceil(2.4 * 48000 / 128); block++) {
    while (next < arrivals.length && (arrivals[next] as number) <= t) { p.port.onmessage!({ data: chunk() }); next++; }
    if (next === arrivals.length) p.port.onmessage!({ data: { end: true } });
    p.process([], [[out]]);
    t += 128 / 48000;
  }
  assert.equal(p.underruns, 0);
  const posted = p.port.posted as { playing?: boolean }[];
  assert.deepEqual(posted.map((m) => m.playing), [true, false]);
});

test('playback worklet: a real gap fades out (no click), counts one underrun and resumes', () => {
  const p = loadWorklet(PLAYBACK_SOURCE, 48000)();
  const out = new Float32Array(128);
  const loud = () => { const a = new Int16Array(4800).fill(16000); return a.buffer; }; // 200 ms of DC at 0.49
  p.port.onmessage!({ data: loud() });
  let lastNonZero = 0, maxStep = 0, prev = 0;
  for (let b = 0; b < 200; b++) {
    p.process([], [[out]]);
    for (const v of out) { maxStep = Math.max(maxStep, Math.abs(v - prev)); prev = v; if (v) lastNonZero = v; }
  }
  assert.equal(p.underruns, 1);
  assert.ok(Math.abs(lastNonZero) < 0.05, `faded to near zero, last sample ${lastNonZero}`);
  assert.ok(maxStep < 0.05, `no jump bigger than a fade step: ${maxStep}`);
  p.port.onmessage!({ data: loud() });
  p.process([], [[out]]);
  p.process([], [[out]]);
  assert.ok((out[127] as number) > 0.1, 'plays again once audio arrives');
  p.port.onmessage!({ data: { flush: true } });
  for (let b = 0; b < 4; b++) p.process([], [[out]]);
  assert.equal(out[127], 0);
});

test('playback worklet: a barge-in while a reply is still prebuffering drops it, even if new audio arrives first', () => {
  const p = loadWorklet(PLAYBACK_SOURCE, 48000)();
  const out = new Float32Array(128);
  p.port.onmessage!({ data: new Int16Array(1200).fill(16000).buffer }); // 50 ms of the old reply: under the prebuffer
  p.process([], [[out]]);
  p.port.onmessage!({ data: { flush: true } });
  p.port.onmessage!({ data: new Int16Array(4800).fill(-16000).buffer }); // the next reply, before the worklet runs again
  let positive = 0;
  for (let b = 0; b < 4; b++) { p.process([], [[out]]); for (const v of out) if (v > 0) positive++; }
  assert.equal(positive, 0, 'none of the old reply plays');
  assert.ok((out[127] as number) < -0.1, 'the new reply plays');
});

test('capture worklet: 16 kHz PCM in 100 ms chunks, speech band kept, 12 kHz clatter filtered out', () => {
  const level = (freq: number, rate: number) => {
    const p = loadWorklet(CAPTURE_SOURCE, rate)();
    const block = new Float32Array(128); let n = 0;
    for (let b = 0; b < Math.ceil(rate * 0.5 / 128); b++) {
      for (let i = 0; i < 128; i++, n++) block[i] = 0.5 * Math.sin((2 * Math.PI * freq * n) / rate);
      p.process([[block]], []);
    }
    const chunks = p.port.posted as { pcm: ArrayBuffer; peak: number }[];
    assert.ok(chunks.length >= 4, `${chunks.length} chunks`);
    for (const c of chunks) assert.equal(new Int16Array(c.pcm).length, 1600);
    return Math.max(...chunks.slice(1).map((c) => c.peak));
  };
  for (const rate of [48000, 44100]) {
    assert.ok(level(1000, rate) > 0.45, `1 kHz passes at ${rate}`);
    assert.ok(level(12000, rate) < 0.02, `12 kHz is filtered at ${rate}: ${level(12000, rate)}`);
  }
});
