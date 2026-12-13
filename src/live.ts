// Gemini Live session: audio in, native audio out, function calls run against the store.
// A small client over the raw WebSocket protocol (through our proxy to Vertex AI, see server/live-proxy.mjs).
//
// Session lifetime and cost:
// - /api/token gets the signed-in user's Google ID token, so they get full sessions; without it the
//   server gives an anonymous demo session (a few a day, each a few minutes).
// - goAway (Vertex rotates connections): a new socket is opened with the latest resumption handle
//   before the old one closes; mic audio meanwhile is held (up to 1 s) and sent on the new socket.
// - Server restarts (1012) and other resumable closes reconnect with exponential backoff, 5 tries at most.
//   Deliberate ends (the server's session time limit, policy errors) do not reconnect.
// - Idle cutoff: with no speech and no model turn for IDLE_MS, or HIDDEN_MS after the tab is hidden,
//   the session is paused (closed) so a forgotten tab stops streaming and billing audio.
import { isTool, VOICE_TOOLS, declarations, type ToolName } from './domain/tools';
import type { CafeContext, State, ToolResult } from './domain/types';
import { token as storedIdToken } from './gauth';
import { cafe as currentCafe, getState, tools as storeTools } from './store';
import { systemPrompt } from './voice/prompt';

export type Status = 'offline' | 'connecting' | 'live' | 'paused' | 'error';
export type Handlers = {
  status: (s: Status, detail?: string) => void;
  inText: (t: string) => void;
  outText: (t: string) => void;
  audio: (b64: string) => void;
  interrupted: () => void;
  turnDone: () => void;
  toolEvent: (name: string, args: unknown, result: ToolResult) => void;
  toolStart?: () => void;
};

// ---------- the subset of the Live protocol we read ----------
type FunctionCall = { id?: string; name: string; args?: unknown };
type ServerMessage = {
  setupComplete?: unknown;
  sessionResumptionUpdate?: { resumable?: boolean; newHandle?: string };
  goAway?: { timeLeft?: string };
  serverContent?: {
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: { parts?: { inlineData?: { data?: string } }[] };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
  toolCall?: { functionCalls?: FunctionCall[] };
};

/** Socket constructor and socket shape the client needs (the browser's WebSocket, or a fake in tests). */
export type SocketLike = {
  readyState: number; binaryType: string;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  send(data: string): void; close(code?: number, reason?: string): void;
};
type ToolFn = (args: unknown) => ToolResult | Promise<ToolResult>;
export type Deps = {
  WebSocket: new (url: string) => SocketLike;
  fetch: (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  /** The signed-in user's Google ID token, or '' when signed out. */
  idToken: () => string;
  cafe: () => CafeContext & { label?: string };
  state: () => State | undefined;
  tools: Partial<Record<ToolName, ToolFn>>;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
  now: () => number;
};

const OPEN = 1;
export const IDLE_MS = 3 * 60_000;
export const HIDDEN_MS = 30_000;
/** Backoff before reconnect try n (0-based); after the last one the session gives up. */
export const BACKOFF_MS = [250, 500, 1000, 2000, 4000];
/** Mic audio held while a socket is being replaced: 10 chunks of 100 ms. */
export const HOLD_CHUNKS = 10;
/** Close codes worth reconnecting on: going away, abnormal drop, upstream error, service restart, try again later. */
const RESUMABLE = new Set([1000, 1001, 1006, 1011, 1012, 1013]);
/** The proxy's session time limit: a deliberate end, not a fault. */
const TIME_LIMIT = 4000;

const decoder = new TextDecoder();

/** An ID token still valid for at least 30 s, or ''. */
export function freshIdToken(t: string, now = Date.now()) {
  if (!t) return '';
  try {
    const p = JSON.parse(atob((t.split('.')[1] || '').replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    return typeof p.exp === 'number' && p.exp * 1000 > now + 30_000 ? t : '';
  } catch { return ''; }
}

const defaults = (): Deps => ({
  WebSocket: globalThis.WebSocket as unknown as Deps['WebSocket'],
  fetch: (url, init) => globalThis.fetch(url, init),
  idToken: () => { try { return storedIdToken(); } catch { return ''; } },
  cafe: currentCafe,
  state: getState,
  tools: storeTools as unknown as Deps['tools'],
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (t) => globalThis.clearTimeout(t as number),
  now: () => Date.now(),
});

type Token = { url: string; model: string; backend: string; session?: 'full' | 'demo' };

export class Agent {
  ws?: SocketLike; model = ''; backend = ''; resumeHandle?: string; closing = false; connected = false;
  /** 'full' for a signed-in user, 'demo' for an anonymous one (as the server granted). */
  session: 'full' | 'demo' | '' = '';
  mode: 'ptt' | 'auto' = 'auto';
  /** Reconnect tries since the last good session. */
  attempts = 0;
  private d: Deps;
  private swapping = false;
  private held: string[] = [];
  private oldClose?: { code: number; reason: string };
  private idleTimer: unknown;
  private hiddenTimer: unknown;
  private retryTimer: unknown;
  private lastActivity = 0;
  /** Bumped by every close, so a connect that was overtaken by one never adopts its socket. */
  private epoch = 0;
  constructor(public h: Handlers, deps: Partial<Deps> = {}) { this.d = { ...defaults(), ...deps }; }

  /** Open a session (a fresh one, or a resumed one if a handle is held). */
  async connect(): Promise<void> {
    this.closing = false;
    this.cancelRetry();
    const epoch = this.epoch;
    this.h.status('connecting', this.attempts ? 'Reconnecting…' : undefined);
    let ws: SocketLike;
    try { ws = await this.open(false); }
    catch (e) {
      if (epoch !== this.epoch) return;
      // A failed reconnect tries again (with backoff); a failed first connect reports the error.
      if (this.attempts > 0 && this.retry()) return;
      this.attempts = 0;
      this.h.status('error', e instanceof Error ? e.message : String(e));
      throw e;
    }
    if (epoch !== this.epoch) { ws.close(1000, 'not needed'); return; }
    this.adopt(ws);
  }

  /** Ask the server for a session ticket and open the socket; resolves once setup is complete. */
  private async open(swap: boolean): Promise<SocketLike> {
    const id = freshIdToken(this.d.idToken());
    const r = await this.d.fetch('/api/token', { method: 'POST', headers: id ? { authorization: `Bearer ${id}` } : {} });
    const j = (await r.json().catch(() => ({}))) as Partial<Token> & { error?: string };
    if (!r.ok || !j.url) throw Object.assign(new Error(j.error || `token ${r.status}`), { status: r.status });
    this.model = j.model || ''; this.backend = j.backend || ''; this.session = j.session || '';
    return new Promise<SocketLike>((resolve, reject) => {
      const ws = new this.d.WebSocket(j.url as string);
      ws.binaryType = 'arraybuffer';
      let ready = false;
      if (!swap) this.ws = ws;
      const mine = () => this.ws === ws;
      ws.onopen = () => ws.send(JSON.stringify({ setup: this.setup() }));
      ws.onmessage = (ev) => {
        // Frames are decoded synchronously, so they are handled strictly in arrival order.
        const text = typeof ev.data === 'string' ? ev.data : decoder.decode(ev.data as ArrayBuffer);
        let m: ServerMessage; try { m = JSON.parse(text) as ServerMessage; } catch { return; }
        if (!ready) {
          if (m.setupComplete === undefined) return;
          ready = true; resolve(ws); return;
        }
        if (mine()) this.onMessage(m, ws);
      };
      ws.onerror = () => { if (!ready) reject(new Error('Could not reach Gemini Live')); };
      ws.onclose = (e) => {
        if (!ready) { reject(new Error(e.reason || `Live closed (${e.code})`)); return; }
        if (mine()) this.onClose(e.code, e.reason);
      };
    });
  }

  /** The setup message: the server keeps the model, tools are the registry's, the prompt names the café. */
  setup() {
    const c = this.d.cafe();
    const st = this.d.state();
    return {
      model: this.model,
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } },
      systemInstruction: { parts: [{ text: systemPrompt({ cafe: c.label || c.name, auto: this.mode === 'auto', patilVegOnly: !!st?.suppliers.some((s) => s.id === 'patil') }) }] },
      tools: [{ functionDeclarations: declarations(st) }],
      // Push-to-talk: we mark the start and end of speech ourselves, so clattering pans never "interrupt".
      // Always-on: Gemini's own voice detection, tuned down so it needs clear speech, not clatter.
      realtimeInputConfig: this.mode === 'ptt' ? { automaticActivityDetection: { disabled: true } } : {
        automaticActivityDetection: { disabled: false, startOfSpeechSensitivity: 'START_SENSITIVITY_LOW', endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', prefixPaddingMs: 200, silenceDurationMs: 700 },
        activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      sessionResumption: this.resumeHandle ? { handle: this.resumeHandle } : {},
      contextWindowCompression: { slidingWindow: {} },
    };
  }

  /** A socket finished setup and becomes the session's socket. */
  private adopt(ws: SocketLike) {
    const old = this.ws !== ws ? this.ws : undefined;
    this.ws = ws; this.connected = true; this.attempts = 0; this.swapping = false; this.oldClose = undefined;
    if (old) { old.onclose = null; old.onmessage = null; try { old.close(1000, 'replaced'); } catch { /* already closed */ } }
    for (const b of this.held.splice(0)) this.sendAudio(b);
    this.h.status('live', `${this.model} · ${this.backend}`);
    this.activity();
  }

  private onClose(code: number, reason: string) {
    // Mid-swap the old socket may go first: keep holding mic audio; the swap decides what happens next.
    if (this.swapping && !this.closing) { this.oldClose = { code, reason }; return; }
    this.connected = false; this.swapping = false; this.held.length = 0;
    this.stopIdle();
    if (this.closing) { this.h.status('offline'); return; }
    if (code === TIME_LIMIT) { this.resumeHandle = undefined; this.h.status('paused', 'Session time is up: tap to start again'); return; }
    if (RESUMABLE.has(code) && (code !== 1000 || this.resumeHandle) && this.retry()) return;
    this.h.status('error', reason || `closed (${code})`);
  }

  /** Schedule the next reconnect try. False when out of tries (or a demo session already used its one). */
  private retry(): boolean {
    // An anonymous demo session costs one of a few a day per reconnect, so it gets a single try.
    const max = this.session === 'demo' ? 1 : BACKOFF_MS.length;
    if (this.attempts >= max) { this.attempts = 0; return false; }
    const wait = BACKOFF_MS[this.attempts] as number;
    this.attempts++;
    this.h.status('connecting', 'Reconnecting…');
    this.retryTimer = this.d.setTimeout(() => { this.retryTimer = undefined; this.connect().catch(() => {}); }, wait);
    return true;
  }
  private cancelRetry() { if (this.retryTimer !== undefined) { this.d.clearTimeout(this.retryTimer); this.retryTimer = undefined; } }

  /** Vertex will close this connection soon: open the next one (resumed) before letting this one go. */
  private async swap() {
    if (this.swapping || !this.resumeHandle || this.closing) return;
    this.swapping = true;
    const epoch = this.epoch;
    try {
      const ws = await this.open(true);
      if (epoch !== this.epoch || !this.swapping) { ws.onclose = null; ws.close(1000, 'not needed'); return; }
      this.adopt(ws);
    } catch {
      if (epoch !== this.epoch) return;
      this.swapping = false;
      const gone = this.oldClose; this.oldClose = undefined;
      // Old socket already closed: reconnect as for any close. Still up: carry on; its close reconnects later.
      if (gone) this.onClose(gone.code, gone.reason);
      else for (const b of this.held.splice(0)) this.sendAudio(b);
    }
  }

  private send(o: unknown, ws = this.ws) { if (ws?.readyState === OPEN) ws.send(JSON.stringify(o)); }
  private sendAudio(b64: string) { this.send({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } }); }

  private onMessage(m: ServerMessage, ws: SocketLike) {
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.resumeHandle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) void this.swap();
    const sc = m.serverContent;
    if (sc?.inputTranscription?.text) { this.activity(); this.h.inText(sc.inputTranscription.text); }
    if (sc?.outputTranscription?.text) this.h.outText(sc.outputTranscription.text);
    for (const p of sc?.modelTurn?.parts || []) if (p.inlineData?.data) this.h.audio(p.inlineData.data);
    if (sc?.interrupted) this.h.interrupted();
    if (sc?.turnComplete) { this.activity(); this.h.turnDone(); }
    const calls = m.toolCall?.functionCalls;
    if (calls?.length) {
      this.activity();
      this.h.toolStart?.();
      // Some tools (find_suppliers) are async: wait for all, then answer in one toolResponse,
      // on the socket that asked if it is still open (a swap may have happened meanwhile).
      void Promise.all(calls.map(async (fc) => {
        let result: ToolResult;
        const run = isTool(fc.name) && VOICE_TOOLS.includes(fc.name) ? this.d.tools[fc.name] : undefined;
        try { result = run ? await run(fc.args ?? {}) : { ok: false, error: 'unknown tool' }; }
        catch (e) { result = { ok: false, error: String(e instanceof Error ? e.message : e) }; }
        this.h.toolEvent(fc.name, fc.args, result);
        return { id: fc.id, name: fc.name, response: result };
      })).then((functionResponses) => this.send({ toolResponse: { functionResponses } }, ws.readyState === OPEN ? ws : this.ws));
    }
  }

  // ---------- idle cutoff ----------
  /** Someone spoke, typed, or the model answered: the session is in use. */
  activity() {
    this.lastActivity = this.d.now();
    if (this.idleTimer === undefined && this.connected) this.armIdle(IDLE_MS);
  }
  private armIdle(ms: number) {
    this.idleTimer = this.d.setTimeout(() => {
      this.idleTimer = undefined;
      if (!this.connected) return;
      const left = this.lastActivity + IDLE_MS - this.d.now();
      if (left > 0) this.armIdle(left); else this.pause('Paused after 3 minutes of quiet: tap to resume');
    }, ms);
  }
  private stopIdle() {
    if (this.idleTimer !== undefined) { this.d.clearTimeout(this.idleTimer); this.idleTimer = undefined; }
    if (this.hiddenTimer !== undefined) { this.d.clearTimeout(this.hiddenTimer); this.hiddenTimer = undefined; }
  }
  /** The tab was hidden or shown: a hidden tab's session ends after HIDDEN_MS. */
  hidden(isHidden: boolean) {
    if (this.hiddenTimer !== undefined) { this.d.clearTimeout(this.hiddenTimer); this.hiddenTimer = undefined; }
    if (isHidden && this.connected) this.hiddenTimer = this.d.setTimeout(() => { this.hiddenTimer = undefined; if (this.connected) this.pause('Paused while the tab was hidden: tap to resume'); }, HIDDEN_MS);
  }
  /** End the session for now (idle or hidden); a tap starts a new one. */
  pause(why: string) {
    this.end();
    this.h.status('paused', why);
  }

  // ---------- what the page sends ----------
  startTalking() { this.send({ realtimeInput: { activityStart: {} } }); }
  audio(b64: string) {
    // While a socket is being replaced and the old one is already gone, hold up to 1 s for the new one.
    if (this.swapping && this.ws?.readyState !== OPEN) { this.held.push(b64); if (this.held.length > HOLD_CHUNKS) this.held.shift(); return; }
    this.sendAudio(b64);
  }
  /** The mic has been quiet (or gated) for a while: tell Gemini the stream paused, so it flushes what it holds. */
  audioPaused() { this.send({ realtimeInput: { audioStreamEnd: true } }); }
  stopTalking() { this.send({ realtimeInput: { activityEnd: {} } }); }
  note(text: string) { this.activity(); this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } }); }
  close() { this.end(); this.h.status('offline'); }
  private end() {
    this.epoch++;
    this.closing = true; this.connected = false; this.swapping = false; this.held.length = 0; this.attempts = 0;
    this.resumeHandle = undefined;
    this.cancelRetry(); this.stopIdle();
    const ws = this.ws; this.ws = undefined; // its handlers now see it is not ours and ignore it
    if (ws) { try { ws.close(1000, 'bye'); } catch { /* already closed */ } }
  }
  /** Voice detection is fixed per session, so a different mode needs a fresh session; the same mode changes nothing. */
  async setMode(m: 'ptt' | 'auto') {
    if (m === this.mode) return;
    this.mode = m;
    if (!this.connected) return;
    this.end();
    await this.connect();
  }
}
