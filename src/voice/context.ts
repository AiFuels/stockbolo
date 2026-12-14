// The page's one AudioContext, at the device's own rate, shared by the mic, the agent's voice and the
// kitchen-noise demo (one audio render thread instead of three, and no resampling between them).
// Tiny on purpose: the first tap on the mascot creates and resumes it synchronously, inside the tap,
// before the rest of the voice code has loaded (iPhone Safari only starts audio from a real gesture).

let ctx: AudioContext | undefined;
const users = new Set<string>();

// iPhone: route Web Audio as a call (mic + speaker) so the ringer switch doesn't silence replies (Safari 17+).
export function playAndRecord() {
  try {
    const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (s && s.type !== 'play-and-record') s.type = 'play-and-record';
  } catch { /* older Safari */ }
}

/** The shared context, created on first use. */
export function audioContext(): AudioContext {
  if (!ctx || ctx.state === 'closed') { playAndRecord(); ctx = new AudioContext({ latencyHint: 'interactive' }); }
  return ctx;
}

/** Resume the context if it exists and is suspended (call from a tap). */
export function unlockAudio() {
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

/** Mark the context as needed by someone (mic, speaker, noise); resumes it. */
export function useAudio(who: string) {
  users.add(who);
  const c = audioContext();
  if (c.state === 'suspended') c.resume().catch(() => {});
  return c;
}

/** Someone no longer needs audio; when nobody does, suspend the context so its render thread sleeps. */
export function releaseAudio(who: string) {
  users.delete(who);
  if (!users.size && ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
}
