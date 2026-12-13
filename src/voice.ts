// The voice dock floating over the café: just the mascot. Tap it to start or stop talking; it listens,
// thinks and talks with its face. Right-click, long-press or the keyboard button opens a text box.
// Same Gemini Live loop as before (always listening, echo gate, barge-in, iPhone audio unlock).
//
// Loaded lazily by src/voice/hooks.ts; importing this module has no side effects. mountDock() wires the
// DOM once and returns what the page needs.
import { KitchenNoise, Mic, Speaker } from './audio';
import { breakLine, said } from './convo';
import { initDock } from './dock';
import { Agent, type Status } from './live';
import { unlockAudio } from './voice/context';
import { type VoiceApi, voiceHooks } from './voice/hooks';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const toast = (m: string, k = '') => voiceHooks.toast(m, k);

/** 100 ms of 16 kHz silence keeps the voice detector's clock running while the echo gate is closed. */
const SILENCE = btoa(String.fromCharCode(...new Uint8Array(3200)));
/** After this long gated, stop streaming silence and tell Gemini the audio stream paused instead. */
const GATE_SILENCE_MS = 3000;

/** Barge-in threshold over the recent noise floor (10th-percentile chunk peak over the last 5 s). */
export function bargeInThreshold(peaks: ArrayLike<number>, count: number): number {
  if (!count) return 0.3;
  const xs = Array.from({ length: count }, (_, i) => peaks[i] as number).sort((a, b) => a - b);
  const floor = xs[Math.floor((count - 1) * 0.1)] as number;
  return Math.min(0.6, Math.max(0.18, floor * 1.5 + 0.15));
}

let mounted: VoiceApi | undefined;

export function mountDock(): VoiceApi {
  if (mounted) return mounted;
  const mic = new Mic();
  let speaker: Speaker | undefined;
  const noise = new KitchenNoise();
  const ptt = $('ptt'); const pttLabel = $('pttLabel');
  const statusEl = $('status');
  const replyEl = $('vReply');
  const mouthEl = document.getElementById('mouth');

  // ---------------- what was said (kept for the Activity book; the dock shows no captions) ----------------
  // The typed-mode reply is a live region: it is marked busy while the turn streams in, so a screen
  // reader announces each whole reply once instead of every fragment.
  let replyFresh = true;
  function say(who: 'cook' | 'agent', text: string) {
    said(who === 'cook' ? 'you' : 'agent', text);
    if (who === 'agent') {
      if (replyFresh) { replyEl.textContent = ''; replyFresh = false; replyEl.setAttribute('aria-busy', 'true'); }
      replyEl.textContent = (replyEl.textContent + text).replace(/\s+/g, ' ').trimStart();
    }
  }
  const replyDone = () => { replyFresh = true; replyEl.setAttribute('aria-busy', 'false'); };

  // ---------------- status + latency ----------------
  let releasedAt = 0, waitingFirstAudio = false;
  let thinking = false, pendingTools = 0, muted = false;
  let pausedWhy = '';
  function setStatus(s: Status, detail?: string) {
    statusEl.className = `v-sr ${s}`;
    const text = s === 'live' ? `StockBolo is listening (${shortModel(detail)})` : s === 'connecting' ? (detail || 'Connecting…') : s === 'error' ? 'Voice error' : s === 'paused' ? (detail || 'Paused: tap to resume') : 'Voice off';
    const span = statusEl.querySelector('span'); if (span) span.textContent = text;
    ptt.setAttribute('aria-pressed', String(s === 'live'));
    pausedWhy = s === 'paused' ? (detail || 'Paused: tap to resume') : '';
    if (s === 'error') { toast(detail || 'Connection error', 'bad'); stopAudio(); setPtt('idle'); }
    if (s === 'paused') { stopAudio(); setPtt('paused'); }
    if (s === 'live') applyMode();
    if (s !== 'live') mic.live = false;
    if (s === 'offline') setPtt('idle');
    if (s === 'connecting') setPtt('connecting');
    voiceHooks.activity();
    kick();
  }
  const shortModel = (m?: string) => (m || '').replace(/^models\//, '').replace(/-preview(-\d\d-\d{4})?/, '').replace('gemini-live-', 'Gemini Live ').replace('-flash-native-audio', ' Flash').replace(/^gemini-(\d[\d.]*)-live/, 'Gemini $1 Live').replace(/^gemini-/, 'Gemini ');
  function setLatency(ms: number) { console.debug('first word after', ms, 'ms'); }

  // ---------------- agent ----------------
  let lastWake = 0;
  const wake = () => { const now = performance.now(); if (now - lastWake > 250) { lastWake = now; voiceHooks.activity(); } };
  const agent = new Agent({
    status: setStatus,
    inText: (t) => { say('cook', t); thinking = true; wake(); },
    outText: (t) => say('agent', t),
    audio: (b) => {
      thinking = false;
      if (waitingFirstAudio) { waitingFirstAudio = false; const ms = Math.round(performance.now() - releasedAt); if (ms > 0 && ms < 8000) setLatency(ms); }
      speaker?.play(b);
      wake(); kick();
    },
    interrupted: () => { speaker?.stop(); breakLine(); },
    turnDone: () => { speaker?.end(); breakLine(); replyDone(); if (!pendingTools) thinking = false; waitingFirstAudio = true; },
    toolStart: () => { thinking = true; pendingTools++; window.setTimeout(() => { pendingTools = Math.max(0, pendingTools - 1); }, 4000); kick(); },
    toolEvent: (name, args, result) => {
      if (name === 'place_order' && !result?.ok) toast(result?.error || 'Order blocked: needs the owner\'s approval', 'bad');
      voiceHooks.activity();
      voiceHooks.tool(name, args, result);
    },
  });

  // ---------------- always-on mic with an echo gate ----------------
  type PttState = 'idle' | 'connecting' | 'auto' | 'muted' | 'paused';
  const LABEL: Record<PttState, string> = { idle: '', connecting: 'Connecting…', auto: '', muted: 'Muted', paused: 'Paused · tap to resume' };
  const NAME: Record<PttState, string> = {
    idle: 'Talk to StockBolo: tap to start', connecting: 'Talk to StockBolo: connecting',
    auto: 'Talk to StockBolo: listening, tap to stop', muted: 'Talk to StockBolo: muted, tap to stop', paused: 'Talk to StockBolo: paused, tap to resume',
  };
  function setPtt(st: 'idle' | 'connecting' | 'ready' | 'paused') {
    const s2: PttState = st === 'ready' ? (muted ? 'muted' : 'auto') : st;
    ptt.dataset.state = s2;
    if (pttLabel.textContent !== LABEL[s2]) pttLabel.textContent = LABEL[s2];
    // The visible label is hidden behind aria-label, so the state goes into the accessible name too.
    ptt.setAttribute('aria-label', s2 === 'paused' && pausedWhy ? `Talk to StockBolo: ${pausedWhy}` : NAME[s2]);
    kick();
  }
  function applyMode() {
    mic.live = agent.connected && !muted;
    if (mic.live) waitingFirstAudio = true;
    setPtt(agent.connected ? 'ready' : 'idle');
  }
  function stopAudio() { mic.stop(); speaker?.release(); muted = false; thinking = false; }

  // Adaptive barge-in: the last 5 s of chunk peaks give the room's noise floor.
  const peaks = new Float32Array(50); let pi = 0, pn = 0, threshold = 0.3, sinceCalc = 0;
  let gatedUntil = 0, gateSince = 0, streamPaused = false;
  mic.onChunk = (b, peak) => {
    peaks[pi] = peak; pi = (pi + 1) % peaks.length; pn = Math.min(pn + 1, peaks.length);
    if (++sinceCalc >= 5) { sinceCalc = 0; threshold = bargeInThreshold(peaks, pn); }
    const now = performance.now();
    // While the agent's own voice is coming out of the speaker (and just after), only clearly louder,
    // close-up speech gets through (a barge-in); quieter sound is its own echo or the kitchen.
    const echo = !!speaker?.echoing;
    if ((echo || now < gatedUntil) && peak < threshold) {
      if (echo) gatedUntil = now + 250;
      if (!gateSince) gateSince = now;
      if (now - gateSince < GATE_SILENCE_MS) agent.audio(SILENCE);
      else if (!streamPaused) { streamPaused = true; agent.audioPaused(); }
      return;
    }
    gateSince = 0; streamPaused = false;
    agent.audio(b);
  };

  let starting: Promise<void> | null = null;
  function startSession() { return starting || (starting = openSession().finally(() => { starting = null; kick(); })); }
  async function openSession() {
    setPtt('connecting');
    try {
      speaker ??= new Speaker();
      void speaker.resume();
      // Voice first; if the mic is refused, typing still works in the same session.
      await mic.init().catch((e) => { if (String(e?.name) === 'NotAllowedError') toast('Microphone blocked: you can still type', 'bad'); });
      agent.mode = 'auto';
      await agent.connect();
      agent.hidden(document.hidden);
      window.setTimeout(() => { if (mic.ctx && mic.ctx.state !== 'running') toast('Tap anywhere to turn on the mic', 'bad'); }, 2500);
      breakLine();
      applyMode();
    } catch (e) {
      stopAudio();
      setPtt('idle');
      if (String((e as { name?: string })?.name) === 'NotAllowedError') toast('Microphone permission is needed', 'bad');
    }
  }
  /** Tap the mascot: start a voice session, or end the one that is running. */
  function toggleVoice() {
    if (starting) return;
    if (!agent.connected) { void startSession(); return; }
    endSession();
  }
  function endSession() {
    agent.close(); stopAudio(); breakLine(); // close() reports 'offline'
  }

  // Mobile browsers only start audio from a real tap; resume the shared context on every tap.
  for (const ev of ['touchend', 'click', 'keydown']) document.addEventListener(ev, unlockAudio, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) unlockAudio(); agent.hidden(document.hidden); });

  // The dock owns dragging, long-press and right-click; a plain tap or Enter/Space reaches here.
  const typeForm = $<HTMLFormElement>('typeForm'), typeIn = $<HTMLInputElement>('typeIn'), kbd = $('kbdBtn');
  function setTyping(open: boolean) {
    typeForm.hidden = !open; kbd.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('typing', open);
    if (open) { replyFresh = true; replyEl.textContent = ''; typeIn.focus(); } else if (document.activeElement === typeIn) ptt.focus();
  }
  initDock({ onTap: toggleVoice, onType: () => setTyping(typeForm.hidden === true) });
  kbd.addEventListener('click', () => setTyping(typeForm.hidden === true));
  typeIn.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTyping(false); } });

  // ---------------- waveform and face ----------------
  // Runs only while a session is starting, live or the agent is still talking; otherwise the idle ring
  // is drawn once and no frame callbacks run at all. The canvas is sized by a ResizeObserver, strokes are
  // batched by brightness, and the mouth is only touched when its size changes.
  const cv = $<HTMLCanvasElement>('wave'); const g = cv.getContext('2d');
  const micBuf = new Uint8Array(512), spkBuf = new Uint8Array(512);
  const N = 72, BUCKETS = 4;
  const smooth = new Float32Array(N);
  let cw = 0, ch = 0, dpr = 1, raf = 0, mouthLv = 0, mouthKey = '';
  const ro = new ResizeObserver(() => {
    const r = cv.getBoundingClientRect(); dpr = devicePixelRatio || 1;
    cw = r.width; ch = r.height;
    const w = Math.round(cw * dpr), h = Math.round(ch * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    if (!raf) draw(false);
  });
  ro.observe(cv);
  const wanted = () => !!starting || agent.connected || !!speaker?.speaking;
  function kick() { if (!raf && wanted()) raf = requestAnimationFrame(frame); else if (!raf) draw(false); }
  function frame() { raf = 0; draw(true); if (wanted()) raf = requestAnimationFrame(frame); else draw(false); }
  function draw(liveFrame: boolean) {
    if (g && cw && ch) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cw, ch);
      const cx = cw / 2, cy = ch / 2, base = Math.min(cx, cy) * 0.76;
      const micOn = liveFrame && mic.live && !speaker?.speaking && !!mic.analyser;
      let src: Uint8Array | null = null;
      if (liveFrame && micOn && mic.analyser) { mic.analyser.getByteTimeDomainData(micBuf); src = micBuf; }
      else if (liveFrame && speaker?.speaking) { speaker.analyser.getByteTimeDomainData(spkBuf); src = spkBuf; }
      const color = micOn ? '224,138,0' : '18,160,102';
      if (micOn && src) { let pk = 0; for (let k = 0; k < src.length; k += 8) pk = Math.max(pk, Math.abs((src[k] as number) - 128)); if (pk > 14) releasedAt = performance.now(); }
      const paths: Path2D[] = Array.from({ length: BUCKETS }, () => new Path2D());
      const t = performance.now();
      for (let i = 0; i < N; i++) {
        let v = 0;
        if (src) { const seg = Math.floor(src.length / N); for (let k = 0; k < seg; k++) v = Math.max(v, Math.abs((src[i * seg + k] as number) - 128) / 128); }
        smooth[i] = liveFrame ? (smooth[i] as number) * 0.72 + Math.min(1, v * 2.6) * 0.28 : 0;
        const s = smooth[i] as number;
        const a = (i / N) * Math.PI * 2 - Math.PI / 2;
        const len = 2 + s * base * 0.28 + (agent.connected && liveFrame ? 2 + Math.sin(t / 600 + i / 3) * 1.5 : 0);
        const p = paths[Math.min(BUCKETS - 1, Math.floor(s * BUCKETS))] as Path2D;
        p.moveTo(cx + Math.cos(a) * base, cy + Math.sin(a) * base); p.lineTo(cx + Math.cos(a) * (base + len), cy + Math.sin(a) * (base + len));
      }
      g.lineWidth = 3; g.lineCap = 'round';
      for (let b = 0; b < BUCKETS; b++) { g.strokeStyle = `rgba(${color},${0.25 + (b / (BUCKETS - 1)) * 0.75})`; g.stroke(paths[b] as Path2D); }
    }
    // mascot mouth follows the agent's voice
    let lv = 0; if (liveFrame && speaker?.speaking) { speaker.analyser.getByteTimeDomainData(spkBuf); for (let k = 0; k < spkBuf.length; k += 4) lv = Math.max(lv, Math.abs((spkBuf[k] as number) - 128) / 128); }
    mouthLv = liveFrame ? mouthLv * 0.6 + Math.min(1, lv * 3) * 0.4 : 0;
    const ry = (3 + mouthLv * 9).toFixed(1), rx = (8 + mouthLv * 2).toFixed(1);
    if (mouthEl && ry + rx !== mouthKey) { mouthKey = ry + rx; mouthEl.setAttribute('ry', ry); mouthEl.setAttribute('rx', rx); }
    // The mascot's face says what is happening: idle, connecting, listening, thinking or talking.
    const mood = starting || ptt.dataset.state === 'connecting' ? 'connecting' : !agent.connected ? 'idle' : speaker?.speaking ? 'talking' : thinking ? 'thinking' : muted ? 'muted' : 'listening';
    if (ptt.dataset.mood !== mood) ptt.dataset.mood = mood;
  }

  $('noiseVol').addEventListener('input', (e) => noise.setVolume(Number((e.target as HTMLInputElement).value)));
  function toggleNoise() {
    const b = $('noise'); const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on)); if (on) void noise.start(); else noise.stop();
    document.body.classList.toggle('noisy', on);
  }
  $('noise').addEventListener('click', toggleNoise);

  // Typed turns go into the same Live session; replies are still spoken.
  async function sendText(text: string) {
    text = text.trim(); if (!text) return;
    if (!agent.connected) { await startSession(); if (!agent.connected) return; }
    speaker?.stop(); breakLine(); say('cook', text); breakLine(); thinking = true; replyDone();
    releasedAt = performance.now(); waitingFirstAudio = true;
    agent.note(text);
    kick();
  }
  typeForm.addEventListener('submit', (e) => {
    e.preventDefault(); const t = typeIn.value; typeIn.value = ''; void sendText(t);
  });
  setPtt('idle');

  mounted = {
    agent,
    noteToAgent: (text) => { if (agent.connected) agent.note(text); },
    tap: toggleVoice,
    type: () => setTyping(true),
    toggleNoise,
  };
  return mounted;
}
