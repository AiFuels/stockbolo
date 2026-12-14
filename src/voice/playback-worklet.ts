// The agent's voice on the audio thread. Gemini sends 24 kHz PCM16 in bursts; the main thread posts
// each chunk here (the Int16 buffer is transferred, not copied) and this worklet plays it from a ring
// buffer, resampling to the context's rate. So a busy main thread (3D frames, Firestore, layout) can no
// longer starve playback: it only has to deliver chunks before ~100 ms of buffered audio runs out.
//
// - Starts a reply after PREBUFFER of audio (or at once when the turn is complete).
// - When it is about to run dry mid-turn it fades out instead of clicking, waits for a little audio
//   again (REBUFFER) and fades back in; each such underrun is counted.
// - 'flush' (barge-in) fades out within one block and drops everything queued.
// - Posts { playing } when playback starts or stops, and { underruns } with each stop, so the page
//   knows when the agent is talking (echo gate, mascot mouth) without polling.
//
// Messages in: Int16Array buffer (ArrayBuffer), { end: true } (turn complete), { flush: true }.
// Kept as a string so it is one small blob module, created once.

export const PLAYBACK_SOURCE = `
const IN_RATE = 24000;
const PREBUFFER = 0.1, REBUFFER = 0.06, FADE = 64;
class Playback extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ring = new Float32Array(IN_RATE * 20); this.r = 0; this.w = 0; this.size = 0; // samples at 24 kHz
    this.step = IN_RATE / sampleRate;   // input samples per output sample
    this.frac = 0;
    this.playing = false; this.ended = false; this.need = PREBUFFER * IN_RATE;
    this.gain = 0;                      // 0..1 edge fade
    this.fadingOut = false; this.underruns = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d instanceof ArrayBuffer) this.push(new Int16Array(d));
      else if (d && d.flush) { this.fadingOut = true; this.ended = false; }
      else if (d && d.end) this.ended = true;
    };
  }
  push(pcm) {
    // A flush that arrived while not playing (prebuffering or after an underrun) drops the old turn's audio first.
    if (this.fadingOut && !this.playing) { this.clear(); this.fadingOut = false; this.need = PREBUFFER * IN_RATE; }
    if (this.size + pcm.length > this.ring.length) this.grow(this.size + pcm.length);
    const ring = this.ring, n = ring.length;
    for (let i = 0; i < pcm.length; i++) { ring[this.w] = pcm[i] / 0x8000; this.w = this.w + 1 === n ? 0 : this.w + 1; }
    this.size += pcm.length;
    this.ended = false;
  }
  grow(min) {
    let len = this.ring.length; while (len < min) len *= 2;
    const next = new Float32Array(len), n = this.ring.length;
    for (let i = 0; i < this.size; i++) next[i] = this.ring[(this.r + i) % n];
    this.ring = next; this.r = 0; this.w = this.size;
  }
  clear() { this.r = 0; this.w = 0; this.size = 0; this.frac = 0; }
  setPlaying(on) {
    if (this.playing === on) return;
    this.playing = on;
    this.port.postMessage({ playing: on, underruns: this.underruns });
  }
  process(_inputs, outputs) {
    const out = outputs[0][0];
    if (!out) return true;
    const frames = out.length, ring = this.ring, n = ring.length;
    if (!this.playing) {
      if (this.fadingOut) { this.clear(); this.fadingOut = false; }
      // Start once enough is buffered, or right away if the turn is already complete.
      if (this.size > 1 && (this.size >= this.need || this.ended)) { this.setPlaying(true); this.gain = 0; }
      else { out.fill(0); return true; }
    }
    // Below this much audio mid-turn, start fading out so running dry is a soft dip, not a click.
    const low = FADE * this.step + 2;
    for (let i = 0; i < frames; i++) {
      if (this.fadingOut || (!this.ended && this.size < low)) this.gain -= 1 / FADE;
      else if (this.gain < 1) this.gain += 1 / FADE;
      if (this.gain <= 0) {
        out.fill(0, i);
        this.gain = 0;
        if (this.fadingOut) { this.clear(); this.fadingOut = false; this.ended = false; this.need = PREBUFFER * IN_RATE; }
        else { this.underruns++; this.need = REBUFFER * IN_RATE; } // keep what is left; play it once more arrives
        this.setPlaying(false);
        return true;
      }
      if (this.size < 2) { // the turn is complete and fully played
        out.fill(0, i);
        this.clear(); this.ended = false; this.need = PREBUFFER * IN_RATE;
        this.setPlaying(false);
        return true;
      }
      const a = ring[this.r], b = ring[this.r + 1 === n ? 0 : this.r + 1];
      out[i] = (a + (b - a) * this.frac) * (this.gain > 1 ? 1 : this.gain);
      this.frac += this.step;
      while (this.frac >= 1 && this.size > 1) { this.frac -= 1; this.r = this.r + 1 === n ? 0 : this.r + 1; this.size--; }
    }
    return true;
  }
}
registerProcessor('playback', Playback);`;
