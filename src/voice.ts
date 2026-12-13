// The voice dock floating over the café: just the mascot. Tap it to start or stop talking; it listens,
// thinks and talks with its face. Right-click, long-press or the keyboard button opens a text box.
// Same Gemini Live loop as before (always listening, echo gate, barge-in, iPhone audio unlock).
import { Mic, Speaker, KitchenNoise } from './audio';
import { Agent } from './live';
import { said, breakLine } from './convo';
import { initDock } from './dock';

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

// ---------------- what was said (kept for the Activity book; the dock shows no captions) ----------------
const replyEl = $('vReply');
function say(who: 'cook' | 'agent', text: string) {
  said(who === 'cook' ? 'you' : 'agent', text);
  if (who === 'agent') { if (replyFresh) { replyEl.textContent = ''; replyFresh = false; } replyEl.textContent = (replyEl.textContent + text).replace(/\s+/g, ' ').trimStart(); }
}
let replyFresh = true;
function sysNote(_text: string, _kind = '') { breakLine(); }

// ---------------- status + latency ----------------
let releasedAt = 0, waitingFirstAudio = false;
function setStatus(s: string, detail?: string) {
  const el = $('status'); el.className = `v-sr ${s}`;
  el.querySelector('span')!.textContent = s === 'live' ? `StockBolo is listening (${shortModel(detail)})` : s === 'connecting' ? (detail || 'Connecting…') : s === 'error' ? 'Voice error' : 'Voice off';
  ptt.setAttribute('aria-pressed', String(s === 'live'));
  if (s === 'error') { toast(detail || 'Connection error', 'bad'); setPtt('idle'); }
  if (s === 'live') applyMode();
  if (s !== 'live') mic.live = false;
  if (s === 'offline') setPtt('idle');
}
const shortModel = (m?: string) => (m || '').replace(/^models\//, '').replace(/-preview(-\d\d-\d{4})?/, '').replace('gemini-live-', 'Gemini Live ').replace('-flash-native-audio', ' Flash').replace(/^gemini-(\d[\d.]*)-live/, 'Gemini $1 Live').replace(/^gemini-/, 'Gemini ');
function setLatency(ms: number) { console.debug('first word after', ms, 'ms'); }

// ---------------- agent ----------------
export const agent = new Agent({
  status: setStatus,
  inText: (t) => { say('cook', t); thinking = true; },
  outText: (t) => say('agent', t),
  audio: (b) => {
    thinking = false;
    if (waitingFirstAudio) { waitingFirstAudio = false; const ms = Math.round(performance.now() - releasedAt); if (ms > 0 && ms < 8000) setLatency(ms); }
    speaker?.play(b);
  },
  interrupted: () => { speaker?.stop(); if (mode === 'auto') sysNote('Interrupted', 'cut'); },
  turnDone: () => { breakLine(); replyFresh = true; if (!pendingTools) thinking = false; if (mode === 'auto') waitingFirstAudio = true; },
  toolStart: () => { thinking = true; pendingTools++; setTimeout(() => { pendingTools = Math.max(0, pendingTools - 1); }, 4000); },
  toolEvent: (name, args, result) => {
    if (name === 'place_order' && !result?.ok) toast(result?.error || 'Order blocked: needs the owner\'s approval', 'bad');
    voiceHooks.tool(name, args, result);
  },
});

// ---------------- talk modes: push-to-talk or always on ----------------
const ptt = $('ptt'); const pttLabel = $('pttLabel');
let thinking = false, pendingTools = 0;
let talking = false, muted = false, gatedUntil = 0;
const BARGE_IN = 0.3;
const SILENCE = btoa(String.fromCharCode(...new Uint8Array(3200))); // 100 ms of 16 kHz silence keeps the voice detector's clock running
let mode = 'auto' as 'ptt' | 'auto'; // always on: push-to-talk removed
type PttState = 'idle' | 'connecting' | 'ready' | 'talking' | 'auto' | 'muted';
function setPtt(st: 'idle' | 'connecting' | 'ready' | 'talking') {
  const s2: PttState = st === 'ready' && mode === 'auto' ? (muted ? 'muted' : 'auto') : st;
  ptt.dataset.state = s2;
  pttLabel.textContent = { idle: '', connecting: 'Connecting…', ready: '', talking: '', auto: '', muted: 'Muted' }[s2];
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
/** Tap the mascot: start a voice session, or end the one that is running. */
function toggleVoice() {
  if (starting) return;
  if (!agent.connected) { startSession(); return; }
  endSession();
}
function endSession() {
  agent.close(); mic.stop(); speaker?.stop(); muted = false; thinking = false; breakLine();
  setStatus('offline'); setPtt('idle');
}
function down() {
  if (!agent.connected) { if (ptt.dataset.state === 'idle') startSession(); return; }
  if (mode === 'auto') { muted = !muted; mic.live = !muted; setPtt('ready'); return; }
  if (talking) return;
  talking = true;
  if (speaker?.speaking) { speaker.stop(); sysNote('Interrupted', 'cut'); }
  breakLine();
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
void down; void up;
// The dock owns dragging, long-press and right-click; a plain tap or Enter/Space reaches here.
const typeForm = $('typeForm') as HTMLFormElement, typeIn = $('typeIn') as HTMLInputElement, kbd = $('kbdBtn');
function setTyping(open: boolean) {
  typeForm.hidden = !open; kbd.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('typing', open);
  if (open) { replyFresh = true; replyEl.textContent = ''; typeIn.focus(); } else if (document.activeElement === typeIn) ptt.focus();
}
initDock({ onTap: toggleVoice, onType: () => setTyping(typeForm.hidden === true) });
kbd.addEventListener('click', () => setTyping(typeForm.hidden === true));
typeIn.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTyping(false); } });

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
  // The mascot's face says what is happening: idle, connecting, listening, thinking or talking.
  const mood = starting || ptt.dataset.state === 'connecting' ? 'connecting' : !agent.connected ? 'idle' : speaker?.speaking ? 'talking' : thinking ? 'thinking' : muted ? 'muted' : 'listening';
  if (ptt.dataset.mood !== mood) ptt.dataset.mood = mood;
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
// Typed turns go into the same Live session; replies are still spoken.
async function sendText(text: string) {
  text = text.trim(); if (!text) return;
  if (!agent.connected) { await startSession(); if (!agent.connected) return; }
  speaker?.stop(); breakLine(); say('cook', text); breakLine(); thinking = true; replyFresh = true;
  releasedAt = performance.now(); waitingFirstAudio = true;
  agent.note(text);
}
$('typeForm').addEventListener('submit', (e) => {
  e.preventDefault(); const inp = $('typeIn') as HTMLInputElement; const t = inp.value; inp.value = ''; sendText(t);
});
applyMode();
