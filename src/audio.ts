// Mic capture (16 kHz PCM16 for Gemini Live), model audio playback (24 kHz PCM16), and a
// synthetic kitchen-noise generator for the demo.

const WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.ratio = sampleRate / 16000; this.pos = 0; }
  process(inputs) {
    const ch = inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.pos += 1;
      if (this.pos >= this.ratio) { this.pos -= this.ratio; this.buf.push(ch[i]); }
    }
    if (this.buf.length >= 1600) { // 100 ms chunks
      const out = new Int16Array(this.buf.length); let peak = 0;
      for (let i = 0; i < this.buf.length; i++) { const s = Math.max(-1, Math.min(1, this.buf[i])); const a = s < 0 ? -s : s; if (a > peak) peak = a; out[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
      this.port.postMessage({ pcm: out.buffer, peak }, [out.buffer]);
      this.buf = [];
    }
    return true;
  }
}
registerProcessor('capture', Capture);`;

export function b64(buf: ArrayBuffer) {
  let s = ''; const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export class Mic {
  ctx?: AudioContext; node?: AudioWorkletNode; stream?: MediaStream; analyser?: AnalyserNode;
  live = false;
  onChunk: (b64pcm: string, peak: number) => void = () => {};
  async init() {
    if (this.ctx) { if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {}); return; }
    // iPhone Safari only starts an AudioContext created inside the tap itself; one created after the
    // permission prompt stays suspended forever, so the mic shows "Listening" but sends nothing.
    // So: create and resume it first (still inside the tap), then ask for the mic.
    playAndRecord();
    const ctx = this.ctx = new AudioContext();
    ctx.resume().catch(() => {});
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) { ctx.close().catch(() => {}); this.ctx = undefined; throw e; }
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })));
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 1024;
    this.node = new AudioWorkletNode(this.ctx, 'capture');
    this.node.port.onmessage = (e) => { if (this.live) this.onChunk(b64(e.data.pcm), e.data.peak); };
    src.connect(this.analyser); src.connect(this.node);
    await ctx.resume().catch(() => {});
  }
  // Release the microphone completely (the browser's mic indicator turns off).
  stop() {
    this.live = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.node?.disconnect(); this.ctx?.close().catch(() => {});
    this.stream = undefined; this.node = undefined; this.analyser = undefined; this.ctx = undefined;
  }
}

// iPhone: route Web Audio as a call (mic + speaker) so the ringer switch doesn't silence replies (Safari 17+).
export function playAndRecord() { try { const s = (navigator as any).audioSession; if (s && s.type !== 'play-and-record') s.type = 'play-and-record'; } catch {} }

export class Speaker {
  ctx = (playAndRecord(), new AudioContext({ sampleRate: 24000 }));
  analyser = this.ctx.createAnalyser();
  gain = this.ctx.createGain();
  next = 0; sources = new Set<AudioBufferSourceNode>();
  constructor() { this.analyser.fftSize = 1024; this.gain.connect(this.analyser); this.analyser.connect(this.ctx.destination); }
  play(b64pcm: string) {
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const bin = atob(b64pcm); const n = bin.length >> 1;
    const buf = this.ctx.createBuffer(1, n, 24000); const ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v >= 0x8000) v -= 0x10000; ch[i] = v / 0x8000; }
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.connect(this.gain);
    const t = Math.max(this.ctx.currentTime + 0.03, this.next);
    src.start(t); this.next = t + buf.duration;
    this.sources.add(src); src.onended = () => this.sources.delete(src);
  }
  get speaking() { return this.next > this.ctx.currentTime; }
  // true while the agent is talking and for a short echo tail after it stops
  get echoing() { return this.next + 0.35 > this.ctx.currentTime && this.next > 0; }
  stop() { this.sources.forEach((s) => { try { s.stop(); } catch {} }); this.sources.clear(); this.next = 0; }
}

// Kitchen ambience made from noise: exhaust hood rumble, a sizzling tawa, and random steel clatter.
export class KitchenNoise {
  // Simulated kitchen, played through the speakers only (never mixed into the mic stream):
  // exhaust hum, tawa sizzle, tadka bursts, utensil clangs, a pressure-cooker whistle and staff chatter.
  // Chatter clips are generated with macOS text-to-speech (public/noise/c1-c18.m4a), so no third-party audio.
  ctx?: AudioContext; master?: GainNode; timers: number[] = []; on = false; volume = 0.6; // slider 0–1; full slider = MAX_GAIN (a quarter of the old loudness)
  private clips: AudioBuffer[] = [];
  setVolume(v: number) { this.volume = v; if (this.ctx && this.master && this.on) this.master.gain.setTargetAtTime(Math.min(1, Math.max(0, v)) * KitchenNoise.MAX_GAIN, this.ctx.currentTime, 0.1); }
  static MAX_GAIN = 0.4;
  private later(fn: () => void, min: number, max: number) { this.timers.push(window.setTimeout(() => { if (this.on) fn(); }, min + Math.random() * (max - min))); }
  async start() {
    if (this.on) return; this.on = true;
    const ctx = this.ctx || (this.ctx = new AudioContext());
    ctx.resume();
    const master = this.master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
    master.gain.linearRampToValueAtTime(Math.min(1, Math.max(0, this.volume)) * KitchenNoise.MAX_GAIN, ctx.currentTime + 1);
    const noise = (seconds: number, brown = false) => {
      const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate); const d = b.getChannelData(0); let last = 0;
      for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
      return b;
    };
    const white = noise(3);
    const loop = (buf: AudioBuffer, filter: BiquadFilterType, freq: number, gain: number, q = 0.7) => {
      const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = gain;
      s.connect(f).connect(g).connect(master); s.start();
      return g;
    };
    loop(noise(4, true), 'lowpass', 380, 0.8);               // exhaust fan / hood
    loop(noise(4, true), 'bandpass', 120, 0.5, 2);           // fan motor hum
    const sizzle = loop(white, 'highpass', 4200, 0.07);       // tawa sizzle
    const lfo = ctx.createOscillator(); const lg = ctx.createGain(); lfo.frequency.value = 0.25; lg.gain.value = 0.04; lfo.connect(lg).connect(sizzle.gain); lfo.start();
    loop(noise(5), 'bandpass', 700, 0.05, 0.6);               // room murmur

    const burst = (freq: number, peak: number, dur: number, type: BiquadFilterType = 'highpass') => {
      const s = ctx.createBufferSource(); s.buffer = white; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = ctx.createGain(); const t = ctx.currentTime;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(master); s.start(t, Math.random()); s.stop(t + dur + 0.1);
    };
    const tadka = () => { burst(2500, 0.5, 2.5 + Math.random() * 2); this.later(tadka, 9000, 20000); };
    this.later(tadka, 3000, 8000);

    const clang = () => {
      const t = ctx.currentTime; const n = 1 + Math.floor(Math.random() * 4);
      for (let k = 0; k < n; k++) {
        const o = ctx.createOscillator(); const g = ctx.createGain(); const t0 = t + k * (0.06 + Math.random() * 0.1);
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
      const o = ctx.createOscillator(); const g = ctx.createGain(); o.type = 'sine';
      o.frequency.setValueAtTime(1900, t); o.frequency.linearRampToValueAtTime(2600, t + 0.4); o.frequency.setValueAtTime(2600, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.1);
      this.later(whistle, 25000, 45000);
    };
    this.later(whistle, 6000, 12000);

    if (!this.clips.length) {
      this.clips = (await Promise.all(Array.from({ length: 18 }, (_, i) => fetch(`/noise/c${i + 1}.m4a`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).catch(() => null)))).filter(Boolean) as AudioBuffer[];
    }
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
          const src = ctx.createBufferSource(); src.buffer = this.clips[Math.floor(Math.random() * this.clips.length)];
          const t = ctx.currentTime; const r = pitch * (0.94 + Math.random() * 0.12);
          src.playbackRate.setValueAtTime(r, t);                       // pitch wanders within a line
          src.playbackRate.linearRampToValueAtTime(r * (0.93 + Math.random() * 0.14), t + 1.5);
          const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2200 + Math.random() * 2000;
          src.connect(f).connect(level); src.start();
          this.later(speak, (src.buffer!.duration / r) * 1000 * (0.7 + Math.random() * 0.5), (src.buffer!.duration / r) * 1000 + 3000);
        } else this.later(speak, 1000, 2000);
      };
      drift(); this.later(speak, k * 700, k * 700 + 1500);
    };
    for (let k = 0; k < 4; k++) person(k);
  }
  stop() {
    this.on = false; this.timers.forEach(clearTimeout); this.timers = [];
    if (this.ctx && this.master) { const m = this.master; m.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.4); setTimeout(() => m.disconnect(), 500); }
  }
}
