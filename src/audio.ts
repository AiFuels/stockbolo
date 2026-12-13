// Mic capture (16 kHz PCM16 for Gemini Live), the agent's voice (24 kHz PCM16 played by a worklet),
// and a synthetic kitchen-noise generator for the demo. All three share the page's one AudioContext.
import { CAPTURE_SOURCE } from './voice/capture-worklet';
import { PLAYBACK_SOURCE } from './voice/playback-worklet';
import { releaseAudio, useAudio } from './voice/context';

// Each worklet module is one blob URL for the life of the page, registered once per context.
const urls = new Map<string, string>();
const loaded = new WeakMap<AudioContext, Map<string, Promise<void>>>();
function worklet(ctx: AudioContext, name: string, source: string) {
  let m = loaded.get(ctx);
  if (!m) loaded.set(ctx, (m = new Map()));
  let p = m.get(name);
  if (!p) {
    let url = urls.get(name);
    if (!url) urls.set(name, (url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))));
    p = ctx.audioWorklet.addModule(url);
    m.set(name, p);
    p.catch(() => m?.delete(name));
  }
  return p;
}

export function b64(buf: ArrayBuffer) {
  let s = ''; const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Base64 PCM16 (little-endian, as Gemini sends it) to a fresh Int16Array. */
export function pcm16(b64pcm: string): Int16Array {
  const from = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  let bytes: Uint8Array;
  if (from) bytes = from(b64pcm);
  else {
    const bin = atob(b64pcm); bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
}

export class Mic {
  ctx?: AudioContext; node?: AudioWorkletNode; stream?: MediaStream; analyser?: AnalyserNode;
  private src?: MediaStreamAudioSourceNode;
  live = false;
  onChunk: (b64pcm: string, peak: number) => void = () => {};
  async init() {
    if (this.stream) { if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume().catch(() => {}); return; }
    // iPhone Safari only starts an AudioContext created or resumed inside the tap itself, so the shared
    // context is resumed first (still inside the tap), then the mic is asked for.
    const ctx = this.ctx = useAudio('mic');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) { releaseAudio('mic'); this.ctx = undefined; throw e; }
    await worklet(ctx, 'capture', CAPTURE_SOURCE);
    const src = this.src = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 1024;
    this.node = new AudioWorkletNode(ctx, 'capture', { numberOfOutputs: 0 });
    this.node.port.onmessage = (e) => { if (this.live) this.onChunk(b64(e.data.pcm), e.data.peak); };
    src.connect(this.analyser); src.connect(this.node);
    await ctx.resume().catch(() => {});
  }
  // Release the microphone completely (the browser's mic indicator turns off). The context stays for the speaker.
  stop() {
    this.live = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.src?.disconnect(); this.node?.disconnect();
    if (this.node) this.node.port.onmessage = null;
    if (this.ctx) releaseAudio('mic');
    this.stream = undefined; this.src = undefined; this.node = undefined; this.analyser = undefined; this.ctx = undefined;
  }
}

/** The agent's voice: chunks go to the playback worklet's ring buffer (see src/voice/playback-worklet.ts). */
export class Speaker {
  ctx = useAudio('speaker');
  analyser = this.ctx.createAnalyser();
  gain = this.ctx.createGain();
  node?: AudioWorkletNode;
  /** Worklet underruns so far (a reply that ran dry and had to pause). */
  underruns = 0;
  private playing = false;
  private stoppedAt = 0;
  private pending: (ArrayBuffer | { end: true })[] = [];
  private ready: Promise<void>;
  constructor() {
    this.analyser.fftSize = 1024; this.gain.connect(this.analyser); this.analyser.connect(this.ctx.destination);
    this.ready = worklet(this.ctx, 'playback', PLAYBACK_SOURCE).then(() => {
      const node = this.node = new AudioWorkletNode(this.ctx, 'playback', { numberOfInputs: 0, outputChannelCount: [1] });
      node.port.onmessage = (e) => {
        const d = e.data as { playing?: boolean; underruns?: number };
        if (typeof d.underruns === 'number') this.underruns = d.underruns;
        if (typeof d.playing === 'boolean') { this.playing = d.playing; if (!d.playing) this.stoppedAt = performance.now(); }
      };
      node.connect(this.gain);
      for (const m of this.pending.splice(0)) node.port.postMessage(m, m instanceof ArrayBuffer ? [m] : []);
    });
  }
  /** Queue one chunk of 24 kHz PCM16 (base64). */
  play(b64pcm: string) {
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const pcm = pcm16(b64pcm);
    const buf = pcm.byteOffset === 0 && pcm.buffer.byteLength === pcm.byteLength ? pcm.buffer as ArrayBuffer : pcm.slice().buffer;
    this.playing = true; // optimistic until the worklet says otherwise, so the echo gate closes at once
    if (this.node) this.node.port.postMessage(buf, [buf]); else this.pending.push(buf);
  }
  /** The model finished its turn: play out whatever is buffered, even if under the prebuffer. */
  end() { if (this.node) this.node.port.postMessage({ end: true }); else if (this.pending.length) this.pending.push({ end: true }); }
  get speaking() { return this.playing; }
  /** True while the agent is talking and for a short echo tail after it stops. */
  get echoing() { return this.playing || performance.now() - this.stoppedAt < 350; }
  /** Barge-in: fade out and drop everything queued. */
  stop() {
    this.pending.length = 0;
    this.node?.port.postMessage({ flush: true });
    if (this.playing) { this.playing = false; this.stoppedAt = performance.now(); }
  }
  /** Session over: let the context sleep if nothing else plays. */
  release() { this.stop(); releaseAudio('speaker'); }
  resume() { useAudio('speaker'); return this.ready; }
}

// Kitchen ambience made from noise: exhaust hood rumble, a sizzling tawa, and random steel clatter.
export class KitchenNoise {
  // Simulated kitchen, played through the speakers only (never mixed into the mic stream):
  // exhaust hum, tawa sizzle, tadka bursts, utensil clangs, a pressure-cooker whistle and staff chatter.
  // Chatter clips are generated with macOS text-to-speech (public/noise/c1-c18.m4a), so no third-party audio.
  // The noise buffers are made once; each start makes only cheap source nodes, and stop() stops every
  // one of them and every timer, then lets the shared context sleep if nothing else is playing.
  ctx?: AudioContext; master?: GainNode; timers = new Set<number>(); on = false; volume = 0.6; // slider 0–1; full slider = MAX_GAIN (a quarter of the old loudness)
  private clips: AudioBuffer[] = [];
  private buffers?: { white: AudioBuffer; brown1: AudioBuffer; brown2: AudioBuffer; murmur: AudioBuffer };
  private sources = new Set<AudioScheduledSourceNode>();
  private run = 0;
  setVolume(v: number) { this.volume = v; if (this.ctx && this.master && this.on) this.master.gain.setTargetAtTime(Math.min(1, Math.max(0, v)) * KitchenNoise.MAX_GAIN, this.ctx.currentTime, 0.1); }
  static MAX_GAIN = 0.4;
  private later(fn: () => void, min: number, max: number) {
    const id = window.setTimeout(() => { this.timers.delete(id); if (this.on) fn(); }, min + Math.random() * (max - min));
    this.timers.add(id);
  }
  private track<T extends AudioScheduledSourceNode>(s: T): T { this.sources.add(s); s.onended = () => this.sources.delete(s); return s; }
  async start() {
    if (this.on) return; this.on = true;
    const run = ++this.run;
    const ctx = this.ctx = useAudio('noise');
    const master = this.master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
    master.gain.linearRampToValueAtTime(Math.min(1, Math.max(0, this.volume)) * KitchenNoise.MAX_GAIN, ctx.currentTime + 1);
    const noise = (seconds: number, brown = false) => {
      const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate); const d = b.getChannelData(0); let last = 0;
      for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
      return b;
    };
    const B = this.buffers ??= { white: noise(3), brown1: noise(4, true), brown2: noise(4, true), murmur: noise(5) };
    const white = B.white;
    const loop = (buf: AudioBuffer, filter: BiquadFilterType, freq: number, gain: number, q = 0.7) => {
      const s = this.track(ctx.createBufferSource()); s.buffer = buf; s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = gain;
      s.connect(f).connect(g).connect(master); s.start();
      return g;
    };
    loop(B.brown1, 'lowpass', 380, 0.8);               // exhaust fan / hood
    loop(B.brown2, 'bandpass', 120, 0.5, 2);           // fan motor hum
    const sizzle = loop(white, 'highpass', 4200, 0.07); // tawa sizzle
    const lfo = this.track(ctx.createOscillator()); const lg = ctx.createGain(); lfo.frequency.value = 0.25; lg.gain.value = 0.04; lfo.connect(lg).connect(sizzle.gain); lfo.start();
    loop(B.murmur, 'bandpass', 700, 0.05, 0.6);        // room murmur

    const burst = (freq: number, peak: number, dur: number, type: BiquadFilterType = 'highpass') => {
      const s = this.track(ctx.createBufferSource()); s.buffer = white; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = ctx.createGain(); const t = ctx.currentTime;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(master); s.start(t, Math.random()); s.stop(t + dur + 0.1);
    };
    const tadka = () => { burst(2500, 0.5, 2.5 + Math.random() * 2); this.later(tadka, 9000, 20000); };
    this.later(tadka, 3000, 8000);

    const clang = () => {
      const t = ctx.currentTime; const n = 1 + Math.floor(Math.random() * 4);
      for (let k = 0; k < n; k++) {
        const o = this.track(ctx.createOscillator()); const g = ctx.createGain(); const t0 = t + k * (0.06 + Math.random() * 0.1);
        o.type = 'triangle'; o.frequency.value = 1200 + Math.random() * 2600;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.18 + Math.random() * 0.15, t0 + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.4 + Math.random() * 0.6);
        o.connect(g).connect(master); o.start(t0); o.stop(t0 + 1.2);
      }
      this.later(clang, 500, 2500);
    };
    clang();

    const whistle = () => {   // pressure cooker: a rising hiss with a whistle tone
      const t = ctx.currentTime, dur = 1.8 + Math.random();
      burst(1800, 0.35, dur, 'bandpass');
      const o = this.track(ctx.createOscillator()); const g = ctx.createGain(); o.type = 'sine';
      o.frequency.setValueAtTime(1900, t); o.frequency.linearRampToValueAtTime(2600, t + 0.4); o.frequency.setValueAtTime(2600, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.1);
      this.later(whistle, 25000, 45000);
    };
    this.later(whistle, 6000, 12000);

    if (!this.clips.length) {
      this.clips = (await Promise.all(Array.from({ length: 18 }, (_, i) => fetch(`/noise/c${i + 1}.m4a`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).catch(() => null)))).filter(Boolean) as AudioBuffer[];
    }
    if (!this.on || run !== this.run) return; // stopped (or restarted) while the clips loaded
    // Several staff talking at once: each "person" is its own stream with its own voice pitch,
    // position and loudness that drifts; now and then someone raises their voice, then drops back.
    const person = (k: number) => {
      const pan = ctx.createStereoPanner(); pan.pan.value = -0.85 + k * 0.45 + Math.random() * 0.2;
      const level = ctx.createGain(); level.gain.value = 0.25; level.connect(pan).connect(master);
      const pitch = 0.82 + Math.random() * 0.36;
      const drift = () => {   // loudness rises and falls
        const t = ctx.currentTime, shout = Math.random() < 0.18;
        level.gain.setTargetAtTime(shout ? 0.75 + Math.random() * 0.3 : 0.12 + Math.random() * 0.25, t, shout ? 0.15 : 0.8);
        this.later(drift, shout ? 1200 : 2000, shout ? 2500 : 6000);
      };
      const speak = () => {
        if (this.clips.length) {
          const src = this.track(ctx.createBufferSource()); src.buffer = this.clips[Math.floor(Math.random() * this.clips.length)] as AudioBuffer;
          const t = ctx.currentTime; const r = pitch * (0.94 + Math.random() * 0.12);
          src.playbackRate.setValueAtTime(r, t);                       // pitch wanders within a line
          src.playbackRate.linearRampToValueAtTime(r * (0.93 + Math.random() * 0.14), t + 1.5);
          const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2200 + Math.random() * 2000;
          src.connect(f).connect(level); src.start();
          this.later(speak, (src.buffer.duration / r) * 1000 * (0.7 + Math.random() * 0.5), (src.buffer.duration / r) * 1000 + 3000);
        } else this.later(speak, 1000, 2000);
      };
      drift(); this.later(speak, k * 700, k * 700 + 1500);
    };
    for (let k = 0; k < 4; k++) person(k);
  }
  stop() {
    if (!this.on) return;
    this.on = false; this.run++;
    this.timers.forEach(clearTimeout); this.timers.clear();
    const ctx = this.ctx, m = this.master, sources = [...this.sources];
    this.sources.clear(); this.master = undefined;
    if (!ctx || !m) return;
    m.gain.cancelScheduledValues(ctx.currentTime);
    m.gain.setValueAtTime(m.gain.value, ctx.currentTime);
    m.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
    window.setTimeout(() => {
      for (const s of sources) { try { s.stop(); } catch { /* already stopped */ } s.disconnect(); }
      m.disconnect();
      if (!this.on) releaseAudio('noise');
    }, 500);
  }
}

