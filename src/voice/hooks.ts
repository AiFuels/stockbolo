// The always-loaded part of the voice dock: hooks the page fills in, and a lazy loader. The dock's code
// (Live client, audio worklets, prompt) is its own chunk, fetched after first paint, or at once on the
// first tap on the mascot, the keyboard badge or the kitchen-noise switch (that tap is then replayed).
import type { ToolResult } from '../domain/types';
import { audioContext } from './context';

/** Hooks the page fills in: toasts, what to do after the agent uses a tool, and voice activity (wakes the 3D scene). */
export const voiceHooks = {
  toast: (_msg: string, _kind?: string) => {},
  tool: (_name: string, _args: unknown, _result: ToolResult) => {},
  activity: () => {},
};

export type VoiceApi = {
  agent: import('../live').Agent;
  noteToAgent(text: string): void;
  tap(): void;
  type(): void;
  toggleNoise(): void;
};

let api: VoiceApi | undefined;
let loading: Promise<VoiceApi> | undefined;
let unhook: (() => void) | undefined;

/** The voice agent, once the dock has loaded. */
export const voiceAgent = () => api?.agent;

/** Agent's notes from the books (approve on screen, etc.) so the conversation stays in step. */
export function noteToAgent(text: string) { api?.noteToAgent(text); }

/** Load and mount the dock (once). */
export function loadVoice(): Promise<VoiceApi> {
  loading ??= import('../voice').then((m) => {
    unhook?.(); unhook = undefined;
    api = m.mountDock();
    return api;
  });
  return loading;
}

/** Call once at startup: loads the dock when the page is idle, or straight away on a first tap. */
export function mountVoiceLazily() {
  const ptt = document.getElementById('ptt');
  const wrap = ptt?.closest('.ptt-wrap');
  const kbd = document.getElementById('kbdBtn');
  const noise = document.getElementById('noise');
  const early = (e: Event, then: (a: VoiceApi) => void) => {
    e.preventDefault(); e.stopPropagation();
    // Inside the tap: create and resume the shared audio context now (iPhone needs the gesture).
    if (e.type !== 'contextmenu') audioContext().resume().catch(() => {});
    loadVoice().then(then).catch((err) => { loading = undefined; console.error(err); voiceHooks.toast('Voice could not load. Check the connection and try again.', 'bad'); });
  };
  const onPtt = (e: Event) => early(e, (a) => a.tap());
  const onMenu = (e: Event) => early(e, (a) => a.type());
  const onKbd = (e: Event) => early(e, (a) => a.type());
  const onNoise = (e: Event) => early(e, (a) => a.toggleNoise());
  ptt?.addEventListener('click', onPtt);
  wrap?.addEventListener('contextmenu', onMenu);
  kbd?.addEventListener('click', onKbd);
  noise?.addEventListener('click', onNoise);
  unhook = () => {
    ptt?.removeEventListener('click', onPtt);
    wrap?.removeEventListener('contextmenu', onMenu);
    kbd?.removeEventListener('click', onKbd);
    noise?.removeEventListener('click', onNoise);
  };
  // After first paint and the page's own start-up work.
  const idle = () => {
    const ric = (window as Window & { requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(() => { loadVoice().catch(() => { loading = undefined; }); }, { timeout: 4000 });
    else window.setTimeout(() => { loadVoice().catch(() => { loading = undefined; }); }, 1500);
  };
  if (document.readyState === 'complete') idle(); else window.addEventListener('load', idle, { once: true });
}
