// Kitchen state: stock, suppliers, purchase orders. The demo kitchen is kept in localStorage so every
// visitor gets their own, and synced across tabs with a BroadcastChannel. Signed-in cafés hydrate the
// store from the server instead (cloud.ts), and every change a tool makes leaves as a command.
//
// The tools themselves live in src/domain/tools.ts. This module adds what is stateful: the current
// state, the role guard, saving, cross-tab sync and change notifications. createStore() builds an
// isolated store (tests); the module-level exports are the app's one store, created on first use.
import { DEMO_CAFE, seed } from '../shared/seed';
import { distanceKm as geoDistance, etaMin as geoEta } from './domain/geo';
import { avgMins as avgMinsFor, scorecards as scorecardsFor } from './domain/scoring';
import {
  findItem as findItemIn, findOrder as findOrderIn, findSupplier as findSupplierIn, isReadOnly, orderText as orderTextFor,
  parseArgs, runTool, TOOL_NAMES, type Kitchen, type ResultOf, type ToolName,
} from './domain/tools';
import type { Actor, CafeContext, Command, Item, LatLng, LogEntry, Order, State, Supplier, ToolResult } from './domain/types';

export type { Actor, CafeContext, Command, Delivery, Item, LatLng, Line, LogEntry, Order, OrderStatus, State, Supplier, Waste } from './domain/types';
export { isLow, lateThisMonth, onTimeRate, WEIGHTS, WEIGHTS_TEXT } from './domain/scoring';
export { fmt } from './domain/tools';
export { seed };

const KEY = 'bhandar-state-v5';

export type Storage = { getItem(key: string): string | null; setItem(key: string, value: string): void };
export type Channel = { postMessage(msg: unknown): void; addEventListener(type: 'message', fn: () => void): void };
type FetchJson = NonNullable<Kitchen['fetchJson']>;
/** Every tool, guarded and saved. The screens pass by='manager'; the voice agent leaves it as 'agent'. */
export type Tools = { [K in ToolName]: (args?: unknown, by?: Actor) => ResultOf<K> | ToolResult };
/** Receives the commands one tool call produced, with the log line that describes them. */
export type CommandSink = (cmds: Command[], log: LogEntry | undefined) => void;

const browserFetch: FetchJson = async (url) => {
  const r = await fetch(url);
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
};

// The supplier centroid stands in for a café that has not saved its location yet, so maps and distances
// still work; tools report such distances as unknown (approx).
function effectiveCafe(st: State): CafeContext {
  const c = st.cafe || DEMO_CAFE;
  if (c.location) return c;
  const pts = st.suppliers.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  if (!pts.length) return c;
  const location = { lat: pts.reduce((a, s) => a + s.lat, 0) / pts.length, lng: pts.reduce((a, s) => a + s.lng, 0) / pts.length };
  return { ...c, location, approx: true };
}

export function createStore(storage: Storage | null, channel?: () => Channel | null, fetchJson: FetchJson = browserFetch) {
  let state: State | null = null;
  let persist = true;
  let chan: Channel | null | undefined;
  let guard: (tool: string) => string | null = () => null;
  let sink: CommandSink | null = null;
  let scheduled = false;
  let fetchImpl = fetchJson;
  const listeners = new Set<(s: State) => void>();

  function load(): State {
    try {
      const raw = storage?.getItem(KEY);
      if (raw) { const st = JSON.parse(raw) as State; st.waste ??= []; st.cafe ??= DEMO_CAFE; return st; }
    } catch { /* corrupt or blocked storage: start fresh */ }
    return seed();
  }
  const cur = () => (state ??= load());
  // The channel is opened on first use, never at import, so importing the store has no side effects.
  function sync() {
    if (chan !== undefined || !channel) return chan ?? null;
    chan = channel();
    chan?.addEventListener('message', () => { if (!persist) return; state = load(); notify(); });
    return chan;
  }
  // Listeners run once per microtask, however many changes happened in it.
  function notify() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; const s = cur(); for (const l of listeners) l(s); });
  }
  function commit(cmds: Command[] = [], entry?: LogEntry) {
    const st = cur();
    st.version++;
    if (persist) {
      try { storage?.setItem(KEY, JSON.stringify(st)); } catch { /* storage full */ }
      sync()?.postMessage(st.version);
    } else if (cmds.length) sink?.(cmds, entry);
    notify();
  }
  function log(tool: string, args: unknown, ok: boolean, summary: string, by: Actor = 'agent') {
    const st = cur();
    st.log.unshift({ id: ++st.logSeq, at: Date.now(), tool, args, ok, summary, by });
    st.log = st.log.slice(0, 200);
  }
  const cafe = () => effectiveCafe(cur());
  const kitchen = (emit: (c: Command) => void): Kitchen => ({ state: cur(), cafe: cafe(), log, emit, fetchJson: fetchImpl });

  // One guarded call: bad arguments and role refusals are logged but change nothing (no save, no command).
  // Read-only tools and calls that changed nothing only notify; the rest commit and send their commands.
  function call(name: ToolName, raw: unknown, by: Actor = 'agent'): ToolResult | Promise<ToolResult> {
    const args = parseArgs(name, raw);
    if (args === null) {
      log(name, raw, false, 'Refused: arguments of the wrong type', by); notify();
      return { ok: false, error: `The arguments for ${name} have the wrong shape.` };
    }
    const why = guard(name);
    if (why) { log(name, args, false, why, by); notify(); return { ok: false, error: why }; }
    const cmds: Command[] = [];
    const top = cur().log[0];
    const finish = () => {
      const st = cur();
      if (cmds.length && !isReadOnly(name)) commit(cmds, st.log[0] !== top ? st.log[0] : undefined);
      else notify();
    };
    const r = runTool(name, kitchen((c) => cmds.push(c)), args, by);
    if (r instanceof Promise) return r.finally(finish);
    finish();
    return r;
  }
  const tools = Object.fromEntries(TOOL_NAMES.map((n) => [n, (a?: unknown, by?: Actor) => call(n, a, by)])) as Tools;

  return {
    tools,
    getState: cur,
    cafe,
    subscribe(fn: (s: State) => void) { sync(); listeners.add(fn); return () => { listeners.delete(fn); }; },
    /** Signed-in cafés: replace the state with the server's; from now on nothing is saved locally. */
    hydrate(next: State) { persist = false; state = next; notify(); },
    /** Role rules for signed-in cafés: returns why a tool is refused, or null. */
    setGuard(g: (tool: string) => string | null) { guard = g; },
    onCommands(fn: CommandSink | null) { sink = fn; },
    /** Signed-in cafés: how tools reach our API (with the caller's sign-in, so searches use the café's own location). */
    setFetch(fn: FetchJson) { fetchImpl = fn; },
    log,
    resetDemo() { state = seed(); commit(); },
    /** A stock count typed on the Inventory book (same rules as a spoken one, logged as the person who counted). */
    countItem(id: string, qty: number) {
      const it = cur().items.find((i) => i.id === id);
      if (!it || !Number.isFinite(qty) || qty < 0) return;
      const before = it.qty; it.qty = Math.round(qty * 100) / 100;
      log('update_stock', { updates: [{ item: it.name, qty }] }, true, `${it.name.split(' (')[0]} ${before} → ${it.qty} ${it.unit} (counted)`, 'manager');
      commit([{ op: 'count', item: it.id, qty: it.qty }], cur().log[0]);
    },
    findItem: (q: string) => findItemIn(cur(), q),
    findSupplier: (q: string) => findSupplierIn(cur(), q),
    findOrder: (q: unknown) => findOrderIn(cur(), q),
  };
}
export type Store = ReturnType<typeof createStore>;

// ---------- the app's store ----------
const browserStorage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
// Only in a browser: Node also has BroadcastChannel, and an open one keeps a test process alive.
const browserChannel = () => (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('bhandar'));
export const store = createStore(browserStorage(), browserChannel);

export const { tools, getState, subscribe, hydrate, setGuard, log, resetDemo, countItem, findItem, findSupplier, findOrder } = store;
export const cafe = store.cafe;
export const onCommands = store.onCommands;
export const setFetch = store.setFetch;

// Café-aware helpers for the views. The café defaults to the current one.
export const distanceKm = (s: Partial<LatLng>, c: CafeContext = cafe()) => geoDistance(s, c);
export const etaMin = (s: Partial<LatLng>, c: CafeContext = cafe()) => geoEta(s, c);
export const avgMins = (s: Supplier, c: CafeContext = cafe()) => avgMinsFor(s, c);
export const scorecards = (its: Item[], c: CafeContext = cafe()) => scorecardsFor(getState(), its, c);
export const orderText = (o: Order, s: Supplier, c: CafeContext = cafe()) => orderTextFor(o, s, c);
/** @deprecated The café's position; use cafe().location. Kept so the map views keep working until they adopt CafeContext. */
export const CAFE_POS = {
  get lat() { return cafe().location?.lat ?? (DEMO_CAFE.location as LatLng).lat; },
  get lng() { return cafe().location?.lng ?? (DEMO_CAFE.location as LatLng).lng; },
  get name() { return cafe().name; },
};
