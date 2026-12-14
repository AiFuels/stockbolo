// Mic capture on the audio thread: low-pass, resample to 16 kHz and pack 100 ms of PCM16 per message.
// The context runs at the device rate (usually 44.1 or 48 kHz), so the worklet first filters out
// everything above ~7 kHz with a 63-tap windowed-sinc FIR (otherwise pan clatter and sizzle above 8 kHz fold
// back into the speech band), then reads the filtered signal at 16 kHz with linear interpolation.
// Nothing is allocated per sample: the filter history is a fixed ring and each 100 ms chunk is written
// into a preallocated Int16Array that is handed to the main thread (transferred) and replaced.
//
// Kept as a string so the worklet is one small blob module, created once (see blobUrl).

export const CAPTURE_SOURCE = `
const OUT_RATE = 16000, CHUNK = 1600, TAPS = 63;
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / OUT_RATE;       // input samples per output sample
    this.pass = this.step <= 1.0001;         // already 16 kHz (or lower): no filter needed
    const fc = Math.min(7000, OUT_RATE * 0.45) / sampleRate;
    const h = new Float32Array(TAPS); let sum = 0; const m = (TAPS - 1) / 2;
    for (let i = 0; i < TAPS; i++) {
      const x = i - m;
      const sinc = x === 0 ? 2 * Math.PI * fc : Math.sin(2 * Math.PI * fc * x) / x;
      const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (TAPS - 1)); // Hamming: about 5.8-8.2 kHz transition at 48 kHz
      h[i] = sinc * w; sum += h[i];
    }
    for (let i = 0; i < TAPS; i++) h[i] /= sum;
    this.h = h;
    this.hist = new Float32Array(TAPS * 2); this.hp = 0;  // input history, doubled so a window is contiguous
    this.prev = 0; this.cur = 0;                         // last two filtered samples
    this.t = 0;                                          // where the next output falls, in input samples after prev
    this.out = new Int16Array(CHUNK); this.n = 0; this.peak = 0;
  }
  emit(s) {
    s = s > 1 ? 1 : s < -1 ? -1 : s;
    const a = s < 0 ? -s : s; if (a > this.peak) this.peak = a;
    this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
    if (this.n === CHUNK) {
      const buf = this.out.buffer;
      this.port.postMessage({ pcm: buf, peak: this.peak }, [buf]);
      this.out = new Int16Array(CHUNK); this.n = 0; this.peak = 0;
    }
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    if (this.pass) { for (let i = 0; i < ch.length; i++) this.emit(ch[i]); return true; }
    const h = this.h, hist = this.hist;
    for (let i = 0; i < ch.length; i++) {
      // push the sample into both halves of the history ring
      hist[this.hp] = ch[i]; hist[this.hp + TAPS] = ch[i];
      this.hp = (this.hp + 1) % TAPS;
      let y = 0; for (let k = 0; k < TAPS; k++) y += h[k] * hist[this.hp + k];
      this.prev = this.cur; this.cur = y;
      // output samples that fall between prev and cur
      while (this.t < 1) { this.emit(this.prev + (this.cur - this.prev) * this.t); this.t += this.step; }
      this.t -= 1;
    }
    return true;
  }
}
registerProcessor('capture', Capture);`;
