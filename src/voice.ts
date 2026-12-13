// The voice dock floating over the café: mascot mic, captions, typing, kitchen noise.
// Same Gemini Live loop as before (always listening, echo gate, barge-in, iPhone audio unlock).
import { Mic, Speaker, KitchenNoise } from './audio';
import { Agent } from './live';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Hooks the page fills in: toasts, and what to do after the agent uses a tool. */
export const voiceHooks = {
  toast: (_msg: string, _kind?: string) => {},
  tool: (_name: string, _args: any, _result: any) => {},
};
const toast = (m: string, k = '') => voiceHooks.toast(m, k);

const mic = new Mic();
let speaker: Speaker | undefined;
export const noise = new KitchenNoise();

// ---------------- transcript ----------------
const tEl = $('transcript');
let cur: { who: 'cook' | 'agent'; el: HTMLElement } | null = null;
function say(who: 'cook' | 'agent', text: string) {
  tEl.querySelector('.empty')?.remove();
  if (!cur || cur.who !== who) {
    const el = document.createElement('div');
    el.className = `msg ${who}`;
    el.innerHTML = `<span class="who">${who === 'cook' ? 'Cook' : 'StockBolo'}</span><p></p>`;
    tEl.appendChild(el);
    cur = { who, el };
  }
  const p = cur.el.querySelector('p')!;
  p.textContent = (p.textContent + text).replace(/\s+/g, ' ').replace(/^\s/, '');
  tEl.scrollTop = tEl.scrollHeight;
}
function sysNote(text: string, kind = '') {
  tEl.querySelector('.empty')?.remove();
  const el = document.createElement('div'); el.className = `sys ${kind}`; el.textContent = text; tEl.appendChild(el);
  cur = null; tEl.scrollTop = tEl.scrollHeight;
}

// ---------------- status + latency ----------------
let releasedAt = 0, waitingFirstAudio = false;
let agentStarted = () => {};
function setStatus(s: string, detail?: string) {
  if (s === 'live') agentStarted();
  const el = $('status'); el.className = `pill ${s}`;
  el.querySelector('span')!.textContent = s === 'live' ? `Live · ${shortModel(detail)}` : s === 'connecting' ? (detail || 'Connecting…') : s === 'error' ? 'Error' : 'Offline';
  el.title = detail || '';
  if (s === 'error') { toast(detail || 'Connection error', 'bad'); setPtt('idle'); }
  if (s === 'live') applyMode();
  if (s !== 'live') mic.live = false;
  if (s === 'offline') setPtt('idle');
  $('endBtn').hidden = !(s === 'live' || s === 'connecting');
}
const shortModel = (m?: string) => (m || '').replace(/^models\//, '').replace(/-preview(-\d\d-\d{4})?/, '').replace('gemini-live-', 'Gemini Live ').replace('-flash-native-audio', ' Flash').replace(/^gemini-(\d[\d.]*)-live/, 'Gemini $1 Live').replace(/^gemini-/, 'Gemini ');
function setLatency(ms: number) { console.debug('first word after', ms, 'ms'); }

// ---------------- agent ----------------
export const agent = new Agent({
  status: setStatus,
  inText: (t) => say('cook', t),
  outText: (t) => say('agent', t),
  audio: (b) => {
    if (waitingFirstAudio) { waitingFirstAudio = false; const ms = Math.round(performance.now() - releasedAt); if (ms > 0 && ms < 8000) setLatency(ms); }
    speaker?.play(b);
  },
  interrupted: () => { speaker?.stop(); if (mode === 'auto') sysNote('Interrupted', 'cut'); },
  turnDone: () => { cur = null; if (mode === 'auto') waitingFirstAudio = true; },
  toolEvent: (name, args, result) => {
    if (name === 'place_order' && !result?.ok) toast(result?.error || 'Order blocked: needs the owner\'s approval', 'bad');
    voiceHooks.tool(name, args, result);
  },
});

// ---------------- talk modes: push-to-talk or always on ----------------
const ptt = $('ptt'); const pttLabel = $('pttLabel'); const hint = $('hint');
let talking = false, muted = false, gatedUntil = 0;
const BARGE_IN = 0.3;
const SILENCE = btoa(String.fromCharCode(...new Uint8Array(3200))); // 100 ms of 16 kHz silence keeps the voice detector's clock running
let mode = 'auto' as 'ptt' | 'auto'; // always on: push-to-talk removed
type PttState = 'idle' | 'connecting' | 'ready' | 'talking' | 'auto' | 'muted';
function setPtt(st: 'idle' | 'connecting' | 'ready' | 'talking') {
  const s2: PttState = st === 'ready' && mode === 'auto' ? (muted ? 'muted' : 'auto') : st;
  ptt.dataset.state = s2;
  pttLabel.textContent = { idle: 'Tap to start', connecting: 'Connecting…', ready: 'Listening', talking: 'Listening…', auto: 'Listening', muted: 'Muted' }[s2];
  hint.textContent = { idle: '', connecting: 'Opening Gemini Live…', ready: 'Just talk', talking: 'Just talk', auto: 'Listening · just talk', muted: 'Muted · tap the mascot to listen' }[s2];
}
function applyMode() {
  mic.live = agent.connected && mode === 'auto' && !muted;
  if (mic.live) waitingFirstAudio = true;
  setPtt(agent.connected ? 'ready' : 'idle');
}
let starting: Promise<void> | null = null;
function startSession() { return starting || (starting = openSession().finally(() => { starting = null; })); }
// Mobile browsers only start audio from a real tap; resume both audio contexts on every tap.
function unlockAudio() {
  if (speaker?.ctx.state === 'suspended') speaker.ctx.resume().catch(() => {});
  if (mic.ctx && mic.ctx.state === 'suspended') mic.ctx.resume().catch(() => {});
}
for (const ev of ['touchend', 'click', 'keydown']) document.addEventListener(ev, unlockAudio, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) unlockAudio(); });
async function openSession() {
  setPtt('connecting');
  try {
    speaker = speaker || new Speaker();
    speaker.ctx.resume();
    // Voice first; if the mic is refused, typing still works in the same session.
    await mic.init().catch((e) => { if (String(e?.name) === 'NotAllowedError') toast('Microphone blocked: you can still type', 'bad'); });
    // Always-on echo gate: while the agent's own voice is coming out of the speaker, only clearly
    // louder, close-up speech gets through (a barge-in); quieter sound is its own echo or the kitchen.
    mic.onChunk = (b, peak) => {
      if (mode === 'auto' && speaker?.echoing && peak < BARGE_IN) { gatedUntil = performance.now() + 250; agent.audio(SILENCE); return; }
      if (mode === 'auto' && performance.now() < gatedUntil && peak < BARGE_IN) { agent.audio(SILENCE); return; }
      agent.audio(b);
    };
    agent.mode = mode;
    await agent.connect();
    setTimeout(() => { if (mic.ctx && mic.ctx.state !== 'running') toast('Tap anywhere to turn on the mic', 'bad'); }, 2500);
    sysNote('Gemini Live connected · listening');
    applyMode();
  } catch (e: any) {
    setPtt('idle');
    if (String(e?.name) === 'NotAllowedError') toast('Microphone permission is needed', 'bad');
  }
}
function down() {
  if (!agent.connected) { if (ptt.dataset.state === 'idle') startSession(); return; }
  if (mode === 'auto') { muted = !muted; mic.live = !muted; setPtt('ready'); return; }
  if (talking) return;
  talking = true;
  if (speaker?.speaking) { speaker.stop(); sysNote('Interrupted', 'cut'); }
  cur = null;
  mic.ctx?.resume();
  agent.startTalking();
  mic.live = true;
  setPtt('talking');
}
function up() {
  if (!talking) return;
  talking = false;
  setTimeout(() => { mic.live = false; agent.stopTalking(); releasedAt = performance.now(); waitingFirstAudio = true; }, 180); // keep the tail of the last word
  setPtt('ready');
}
ptt.addEventListener('pointerdown', (e) => { e.preventDefault(); if (mode === 'ptt') ptt.setPointerCapture(e.pointerId); down(); });
ptt.addEventListener('pointerup', up);
ptt.addEventListener('pointercancel', up);
window.addEventListener('keydown', (e) => { if (e.code === 'Space' && mode === 'ptt' && !e.repeat && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); down(); } });
window.addEventListener('keyup', (e) => { if (e.code === 'Space' && mode === 'ptt') { e.preventDefault(); up(); } });

// ---------------- waveform ----------------
const cv = $<HTMLCanvasElement>('wave'); const g = cv.getContext('2d')!;
const micBuf = new Uint8Array(512), spkBuf = new Uint8Array(512);
let smooth = new Array(72).fill(0);
function draw() {
  const r = cv.getBoundingClientRect(); const dpr = devicePixelRatio || 1;
  if (cv.width !== r.width * dpr) { cv.width = r.width * dpr; cv.height = r.height * dpr; }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height);
  const cx = r.width / 2, cy = r.height / 2, base = Math.min(cx, cy) * 0.76;
  const micOn = (talking || (mode === 'auto' && mic.live && !speaker?.speaking)) && !!mic.analyser;
  const src = micOn && mic.analyser ? (mic.analyser.getByteTimeDomainData(micBuf), micBuf) : speaker?.speaking ? (speaker.analyser.getByteTimeDomainData(spkBuf), spkBuf) : null;
  const color = micOn ? '224,138,0' : '18,160,102';
  if (micOn && mode === 'auto' && src) { let pk = 0; for (let k = 0; k < src.length; k += 8) pk = Math.max(pk, Math.abs(src[k] - 128)); if (pk > 14) releasedAt = performance.now(); }
  const n = smooth.length;
  for (let i = 0; i < n; i++) {
    let v = 0;
    if (src) { const seg = Math.floor(src.length / n); for (let k = 0; k < seg; k++) v = Math.max(v, Math.abs(src[i * seg + k] - 128) / 128); }
    smooth[i] = smooth[i] * 0.72 + Math.min(1, v * 2.6) * 0.28;
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const len = 2 + smooth[i] * base * 0.28 + (agent.connected ? 2 + Math.sin(performance.now() / 600 + i / 3) * 1.5 : 0);
    g.strokeStyle = `rgba(${color},${0.25 + smooth[i] * 0.75})`; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx + Math.cos(a) * base, cy + Math.sin(a) * base); g.lineTo(cx + Math.cos(a) * (base + len), cy + Math.sin(a) * (base + len)); g.stroke();
  }
  // mascot mouth follows the agent's voice
  let lv = 0; if (speaker?.speaking) { speaker.analyser.getByteTimeDomainData(spkBuf); for (let k = 0; k < spkBuf.length; k += 4) lv = Math.max(lv, Math.abs(spkBuf[k] - 128) / 128); }
  mouthLv = mouthLv * 0.6 + Math.min(1, lv * 3) * 0.4;
  mouthEl.setAttribute('ry', String(3 + mouthLv * 9)); mouthEl.setAttribute('rx', String(8 + mouthLv * 2));
  requestAnimationFrame(draw);
}
const mouthEl = document.getElementById('mouth')!; let mouthLv = 0;
requestAnimationFrame(draw);

// Agent's notes from the books (approve on screen, etc.) so the conversation stays in step.
export function noteToAgent(text: string) { if (agent.connected) agent.note(text); }

$('noiseVol').addEventListener('input', (e) => noise.setVolume(Number((e.target as HTMLInputElement).value)));
$('noise').addEventListener('click', () => {
  const b = $('noise'); const on = b.getAttribute('aria-pressed') !== 'true';
  b.setAttribute('aria-pressed', String(on)); on ? noise.start() : noise.stop();
  document.body.classList.toggle('noisy', on);
});
// End: close the Live session, release the mic and stop playback. Tapping the mascot starts a new one.
$('endBtn').addEventListener('click', () => {
  agent.close(); mic.stop(); speaker?.stop(); muted = false; cur = null;
  setStatus('offline'); setPtt('idle'); sysNote('Session ended · mic off');
});
// Typed turns go into the same Live session; replies are still spoken.
async function sendText(text: string) {
  text = text.trim(); if (!text) return;
  if (!agent.connected) { await startSession(); if (!agent.connected) return; }
  speaker?.stop(); cur = null; say('cook', text); cur = null;
  releasedAt = performance.now(); waitingFirstAudio = true;
  agent.note(text);
}
$('typeForm').addEventListener('submit', (e) => {
  e.preventDefault(); const inp = $('typeIn') as HTMLInputElement; const t = inp.value; inp.value = ''; sendText(t);
});
// Captions fold away to just the mic; they open again on the next words.
$('capToggle').addEventListener('click', () => document.body.classList.toggle('caps-off'));
// On phones the captions start folded so the café shows; they open when a conversation starts.
const phone = matchMedia('(max-width: 760px)');
if (phone.matches) document.body.classList.add('caps-off');
let opened = false;
agentStarted = () => { if (phone.matches && !opened) { opened = true; document.body.classList.remove('caps-off'); } };
applyMode();
