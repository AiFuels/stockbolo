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
    if (this.ctx) return;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    this.ctx = new AudioContext();
    await this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })));
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 1024;
    this.node = new AudioWorkletNode(this.ctx, 'capture');
    this.node.port.onmessage = (e) => { if (this.live) this.onChunk(b64(e.data.pcm), e.data.peak); };
    src.connect(this.analyser); src.connect(this.node);
  }
}

export class Speaker {
  ctx = new AudioContext({ sampleRate: 24000 });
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
  ctx?: AudioContext; master?: GainNode; timer?: number; on = false;
  start() {
    if (this.on) return; this.on = true;
    const ctx = this.ctx || (this.ctx = new AudioContext());
    ctx.resume();
    this.master = ctx.createGain(); this.master.gain.value = 0; this.master.connect(ctx.destination);
    this.master.gain.linearRampToValueAtTime(0.9, ctx.currentTime + 1);
    const noise = (seconds: number, brown = false) => {
      const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate); const d = b.getChannelData(0); let last = 0;
      for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
      return b;
    };
    const loop = (buf: AudioBuffer, filter: BiquadFilterType, freq: number, gain: number, q = 0.7) => {
      const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = gain;
      s.connect(f).connect(g).connect(this.master!); s.start();
      return g;
    };
    loop(noise(4, true), 'lowpass', 400, 0.9);              // hood rumble
    const sizzle = loop(noise(3), 'highpass', 4500, 0.06);  // tawa sizzle
    const lfo = ctx.createOscillator(); const lg = ctx.createGain(); lfo.frequency.value = 0.3; lg.gain.value = 0.03; lfo.connect(lg).connect(sizzle.gain); lfo.start();
    loop(noise(5), 'bandpass', 900, 0.08, 0.5);             // chatter-ish mid band
    const clang = () => {
      if (!this.on) return;
      const t = ctx.currentTime; const n = 1 + Math.floor(Math.random() * 3);
      for (let k = 0; k < n; k++) {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = 1200 + Math.random() * 2600;
        g.gain.setValueAtTime(0.0001, t + k * 0.09); g.gain.exponentialRampToValueAtTime(0.12 + Math.random() * 0.1, t + k * 0.09 + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, t + k * 0.09 + 0.4 + Math.random() * 0.5);
        o.connect(g).connect(this.master!); o.start(t + k * 0.09); o.stop(t + k * 0.09 + 1);
      }
      this.timer = window.setTimeout(clang, 600 + Math.random() * 2400);
    };
    clang();
  }
  stop() {
    this.on = false; clearTimeout(this.timer);
    if (this.ctx && this.master) { const m = this.master; m.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.4); setTimeout(() => m.disconnect(), 500); }
  }
}
