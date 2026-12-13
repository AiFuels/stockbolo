// Scripted eval of the voice agent against a running StockBolo (real Gemini Live, real tools on the demo kitchen).
//   npm run eval:agent -- https://<preview>.run.app/ [--only=name,name] [--runs=1] [--par=4] [--phone]
// Typed turns go into the Live session as text; spoken turns are synthesised with macOS `say` (voice Lekha)
// and played into a fake microphone, so they go through the same audio path as a real cook.
// A case passes when every turn meets its checks and no reply uses a masculine first-person form.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { CASES } from './agent-eval-cases.mjs';

const args = process.argv.slice(2);
const BASE = args.find((a) => !a.startsWith('--')) || 'http://localhost:8080/';
const opt = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const only = opt('only', '') ? opt('only').split(',') : null;
const RUNS = Number(opt('runs', 1)), PAR = Number(opt('par', 4));
const OUT = opt('out', '');
const PHONE = args.includes('--phone'); // phone-sized screen with touch, tapping the mascot
// The server allows 10 new Live sessions a minute per address; stay under it.
const starts = [];
async function slot() {
  for (;;) {
    const now = Date.now(); while (starts.length && now - starts[0] > 61000) starts.shift();
    if (starts.length < 9) { starts.push(now); return; }
    await new Promise((r) => setTimeout(r, 61000 - (now - starts[0])));
  }
}
const cache = path.join(process.env.TMPDIR || '/tmp', 'stockbolo-eval-audio');
mkdirSync(cache, { recursive: true });

// --- checks shared by every reply ---
// Masculine first person (Hindi in Latin or Devanagari script, Marathi with "mi"/"मी"): "karta hoon", "karunga", "मी पाठवतो".
const MASC = [
  /\b\w+(?:ta|raha|gaya|sakta|chuka)\s+(?:hoon|hun|hu|hoo)\b/i,
  /\b\w+(?:unga|oonga)\b/i,
  /(?:ता|रहा|गया|सकता|चुका)\s*(?:हूँ|हूं|हू)/,
  /(?:ूँगा|ूंगा|ऊँगा|ऊंगा)/,
  /\bmi\b[^.?!]{0,40}\b\w+(?:to|lo)\b/i,
  /मी[^।.?!]{0,40}(?:तो|लो)(?=[\s,।.?!]|$)/,
];
const masculine = (t) => MASC.map((r) => t.match(r)?.[0]).find(Boolean);

function wav(text) {
  const f = path.join(cache, createHash('sha1').update(text).digest('hex').slice(0, 12));
  if (!existsSync(f + '.wav')) {
    execFileSync('say', ['-v', 'Lekha', '-r', '175', '-o', f + '.aiff', text]);
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@24000', f + '.aiff', f + '.wav']);
  }
  return readFileSync(f + '.wav');
}

async function runCase(browser, c) {
  const ctx = await browser.newContext(PHONE ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 820 } });
  const p = await ctx.newPage();
  const clips = new Map();
  c.turns.forEach((t, i) => { if (t.say) clips.set(`t${i}`, wav(t.say)); });
  await p.route('**/__eval/*.wav', (r) => r.fulfill({ body: clips.get(path.basename(new URL(r.request().url()).pathname, '.wav')), contentType: 'audio/wav' }));
  await p.addInitScript(() => {
    localStorage.clear();
    const ac = new AudioContext(); const dest = ac.createMediaStreamDestination();
    navigator.mediaDevices.getUserMedia = async () => dest.stream;
    window.__play = async (name) => { const buf = await ac.decodeAudioData(await (await fetch(`/__eval/${name}.wav`)).arrayBuffer()); const s = ac.createBufferSource(); s.buffer = buf; s.connect(dest); await ac.resume(); s.start(); return buf.duration; };
  });
  await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForFunction(() => window.stockbolo?.agent, null, { timeout: 30000 });
  // Seed the demo kitchen (a pending draft, a sent order, …) before the session starts.
  if (c.seed) await p.evaluate(c.seed);
  // Record every reply, transcript and tool call, turn by turn.
  await p.evaluate(() => {
    const a = window.stockbolo.agent, h = a.h;
    window.__ev = { out: '', inp: '', tools: [], done: 0, last: performance.now() };
    const bump = () => { window.__ev.last = performance.now(); };
    const wrap = (k, f) => { const o = h[k]; h[k] = (...x) => { f(...x); bump(); return o(...x); }; };
    wrap('outText', (t) => { window.__ev.out += t; });
    wrap('inText', (t) => { window.__ev.inp += t; });
    wrap('toolEvent', (n, args, r) => { window.__ev.tools.push({ n, args, ok: r?.ok !== false }); });
    wrap('turnDone', () => { window.__ev.done++; });
  });
  const spoken = c.turns.some((t) => t.say);
  await slot();
  if (spoken) {
    if (PHONE) await p.tap('#ptt'); else await p.click('#ptt');
  } else {
    await p.evaluate(async () => { const a = window.stockbolo.agent; a.mode = 'auto'; await a.connect(); });
  }
  await p.waitForFunction(() => window.stockbolo.agent.connected, null, { timeout: 20000 });
  await p.waitForTimeout(spoken ? 2500 : 800);
  const turns = [];
  for (const [i, t] of c.turns.entries()) {
    await p.evaluate(() => { Object.assign(window.__ev, { out: '', inp: '', tools: [], done: 0, last: performance.now() }); });
    if (t.say) await p.evaluate((n) => window.__play(n), `t${i}`);
    else await p.evaluate((x) => window.stockbolo.agent.note(x), t.type);
    // Wait for the reply to finish: a completed turn and then 3 s with nothing new (tool calls make several turns).
    const t0 = Date.now();
    while (Date.now() - t0 < 40000) {
      const s = await p.evaluate(() => ({ done: window.__ev.done, idle: performance.now() - window.__ev.last, out: window.__ev.out.length, tools: window.__ev.tools.length }));
      // After a tool call the spoken answer can take a few seconds more.
      if (s.done > 0 && s.idle > (s.tools && !s.out ? 9000 : 3000)) break;
      if (!s.connected && Date.now() - t0 > 2000 && !(await p.evaluate(() => window.stockbolo.agent.connected))) throw new Error('Live session closed');
      await p.waitForTimeout(400);
    }
    const ev = await p.evaluate(() => window.__ev);
    const names = ev.tools.map((x) => x.n);
    const fails = [];
    for (const n of t.expect || []) if (!names.includes(n)) fails.push(`expected ${n}`);
    for (const n of t.forbid || []) if (names.includes(n)) fails.push(`called ${n}`);
    if (t.noTools && names.length) fails.push(`tools: ${names.join(',')}`);
    if (t.replyNot && t.replyNot.test(ev.out)) fails.push(`reply matched ${t.replyNot}: "${ev.out.match(t.replyNot)[0]}"`);
    if (t.check) { const m = t.check(ev); if (m) fails.push(m); }
    if (!ev.out.trim() && !t.silentOk) fails.push('no reply');
    const masc = masculine(ev.out);
    turns.push({ said: t.type || t.say, heard: ev.inp.trim(), reply: ev.out.trim(), tools: ev.tools.map((x) => `${x.n}${x.ok ? '' : '✗'}`), fails, masc });
  }
  await ctx.close();
  return { name: c.name, kind: c.turns.some((t) => t.say) ? 'spoken' : 'typed', pass: turns.every((t) => !t.fails.length), gender: turns.every((t) => !t.masc), turns };
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const todo = [];
for (let r = 0; r < RUNS; r++) for (const c of CASES) if (!only || only.includes(c.name)) todo.push(c);
const results = [];
await Promise.all(Array.from({ length: PAR }, async () => {
  while (todo.length) {
    const c = todo.shift();
    try { results.push(await runCase(browser, c)); }
    catch (e) {
      // Network and rate-limit errors are not the agent's fault: try the case again (up to 3 times).
      if ((c.tries = (c.tries || 0) + 1) < 4 && /Too many|Timeout|ws error|net::|closed/i.test(String(e.message))) { await new Promise((r) => setTimeout(r, 5000)); todo.push(c); continue; } results.push({ name: c.name, kind: '?', pass: false, gender: true, turns: [], error: String(e.message || e).split('\n')[0] }); }
    const r = results.at(-1);
    console.log(`${r.pass && r.gender ? 'PASS' : 'FAIL'}  ${r.name}${r.error ? '  ' + r.error : ''}`);
    for (const t of r.turns) if (t.fails.length || t.masc) console.log(`      "${t.said}" → ${t.tools.join(',') || 'no tools'} | ${t.reply.slice(0, 140)}${t.fails.length ? `\n      ✗ ${t.fails.join('; ')}` : ''}${t.masc ? `\n      ✗ masculine: "${t.masc}"` : ''}`);
  }
}));
await browser.close();
const ok = results.filter((r) => r.pass && r.gender).length;
const gen = results.flatMap((r) => r.turns).filter((t) => t.reply);
console.log(`\n${ok}/${results.length} cases pass · tool/behaviour ${results.filter((r) => r.pass).length}/${results.length} · feminine in ${gen.filter((t) => !t.masc).length}/${gen.length} replies`);
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 1));
