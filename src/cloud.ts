// Signed-in cafés: load the café from Firestore into the same store the voice agent and the station
// books use. Every change a tool makes leaves as one command batch (POST /api/account?op=cmd), which the
// server checks against the caller's role and applies in a transaction, log line included. The store
// applies the change at once (optimistically); a failed command reloads the café from the server.
// Teammates' changes arrive by polling op=since every 15 s while the page is visible.
// Signed-out visitors never load this; they get the demo kitchen in localStorage.
import { SCHEMA, type Cmd, type CmdRequest, type CmdResponse, type DataResponse, type LogInput, type SinceResponse } from '../shared/api-types';
import { can as canRole, isRole, type Role } from '../shared/roles';
import { norm } from '../shared/text';
import { isReadOnly, minRoleOf } from './domain/tools';
import type { Command, Item, LogEntry, Order, State, Supplier } from './domain/types';
import { api, token } from './gauth';
import { getState, hydrate, onCommands, setFetch, setGuard } from './store';

export const POLL_MS = 15_000;
const LOG_KEEP = 200;

let role: Role | null = null;
let onError: (msg: string) => void = () => {};
let queue: Promise<void> = Promise.resolve();
let inFlight = 0;
let active = false;
let rev = 0;
let timer: ReturnType<typeof setInterval> | null = null;

const post = <T>(op: string, payload: unknown): Promise<T> => api(`/api/account?op=${op}`, { method: 'POST', body: JSON.stringify(payload) }) as Promise<T>;
const get = <T>(path: string): Promise<T> => api(path) as Promise<T>;

// ---------- server records → store state (a plain mapping: nothing guessed, nothing made up) ----------
const parseArgs = (s: string): unknown => { try { return JSON.parse(s); } catch { return s; } };

/** Maps the server's records to the store's state. Local read-only log lines (never sent) are kept. */
export function toState(D: Omit<DataResponse, never>, keep: LogEntry[] = [], version = 0): State {
  const idOf = new Map<string, string>();
  const items: Item[] = D.items.map((d) => {
    const id = d.key || d.id;
    idOf.set(d.id, id);
    const reorder = Number(d.reorder) || 0;
    return {
      id, rid: d.id, name: d.name, hi: d.hi || '', unit: d.unit || 'kg', qty: Number(d.stock) || 0, reorder,
      par: Number(d.par) || Math.max(reorder * 2, 1), aliases: d.aliases?.length ? d.aliases : [norm(d.name)], supplier: d.supplier || '',
    };
  });
  const local = (rid: string) => idOf.get(rid) || rid;
  const suppliers: Supplier[] = D.suppliers.map((d) => ({
    id: d.id, name: d.name, owner: d.owner || d.name, phone: d.phone || '', area: d.area || '',
    lat: typeof d.lat === 'number' ? d.lat : Number.NaN, lng: typeof d.lng === 'number' ? d.lng : Number.NaN,
    prices: Object.fromEntries(Object.entries(d.prices || {}).map(([rid, p]) => [local(rid), Number(p)])),
    outToday: (d.outToday || []).map(local),
    history: (d.recent || []).map((h) => ({ ...(h.po ? { po: h.po } : {}), date: h.date, onTime: !!h.onTime, mins: Number(h.mins) || 0 })),
    ...(typeof d.onTime === 'number' && Number(d.deliveries) > 0 ? { stats: { onTime: d.onTime, deliveries: Number(d.deliveries) } } : {}),
  }));
  const itemFor = (l: { itemId?: string; name: string; unit: string }) =>
    (l.itemId && items.find((i) => i.rid === l.itemId)) || items.find((i) => i.name === l.name && i.unit === l.unit);
  const orders: Order[] = [...D.orders].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((d) => {
    const lines = (d.lines || []).map((l) => ({ item: itemFor(l)?.id || norm(l.name), name: l.name, qty: Number(l.qty) || 0, unit: l.unit, rate: Number(l.rate) || 0 }));
    const o: Order = {
      id: d.seq ? `PO-${d.seq}` : `PO-${d.id.slice(0, 6)}`, rid: d.id, supplier: d.supplier, status: d.status, createdAt: d.createdAt || 0,
      total: Number(d.total) || 0, lines,
    };
    if (d.reason) o.reason = d.reason;
    if (d.approvedAt ?? d.decidedAt) o.approvedAt = (d.approvedAt ?? d.decidedAt) as number;
    if (d.approvedBy) o.approvedBy = d.approvedBy;
    if (d.placedAt) o.placedAt = d.placedAt;
    if (d.message) o.message = d.message;
    if (d.deliveredAt) o.deliveredAt = d.deliveredAt;
    if (typeof d.onTime === 'boolean') o.onTime = d.onTime;
    if (d.got) o.received = lines.map((l, i) => ({ item: l.item, name: l.name, ordered: l.qty, got: Number(d.got?.[i] ?? l.qty), unit: l.unit }));
    return o;
  });
  const server: LogEntry[] = D.log.map((l) => ({ id: 0, at: l.at, tool: l.tool, args: parseArgs(l.args), ok: l.ok, summary: l.summary, by: l.by }));
  const log = [...server, ...keep.filter((l) => isReadOnly(l.tool) || !l.ok)].sort((a, b) => b.at - a.at).slice(0, LOG_KEEP);
  log.forEach((l, i) => { l.id = log.length - i; });
  const waste = D.waste.map((w) => ({ at: w.at, item: local(w.itemId), name: w.name, qty: w.qty, unit: w.unit, reason: w.reason, cost: w.cost }));
  const seq = Math.max(1000, ...D.orders.map((o) => o.seq || 0));
  const loc = D.org.location;
  return {
    items, suppliers, orders, log, waste, seq, logSeq: log.length, version,
    cafe: { name: D.org.name, location: loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng) ? { lat: loc.lat, lng: loc.lng } : null },
  };
}

// ---------- store commands → server commands ----------
/** Maps one store command to the server's, with Firestore ids. Null when the thing it names has no server id yet. */
export function toCmd(c: Command, s: State): Cmd | null {
  const item = (id: string) => s.items.find((i) => i.id === id)?.rid;
  const order = (po: string) => s.orders.find((o) => o.id === po)?.rid;
  switch (c.op) {
    case 'count': { const id = item(c.item); return id ? { op: 'count', id, qty: c.qty } : null; }
    case 'waste': { const id = item(c.item); return id ? { op: 'waste', id, qty: c.qty, reason: c.reason, cost: c.cost } : null; }
    case 'draft': return {
      op: 'draft', supplier: c.supplier, seq: c.seq, ...(c.reason ? { reason: c.reason } : {}),
      lines: c.lines.map((l) => { const rid = item(l.item); return { name: l.name, qty: l.qty, unit: l.unit, rate: l.rate, ...(rid ? { itemId: rid } : {}) }; }),
    };
    case 'approve': { const id = order(c.po); return id ? { op: 'approve', id, by: c.by } : null; }
    case 'reject': { const id = order(c.po); return id ? { op: 'reject', id } : null; }
    case 'place': { const id = order(c.po); return id ? { op: 'place', id, message: c.message } : null; }
    case 'receive': { const id = order(c.po); return id ? { op: 'receive', id, got: c.got, ...(c.onTime !== undefined ? { onTime: c.onTime, ...(c.mins !== undefined ? { mins: c.mins } : {}) } : {}) } : null; }
  }
}

const logInput = (l: LogEntry | undefined): LogInput | undefined => l && { tool: l.tool, args: l.args, ok: l.ok, summary: l.summary, by: l.by };

async function send(cmds: Command[], entry: LogEntry | undefined) {
  const s = getState();
  // Ids are mapped when the batch is sent, so an order drafted just before already has its server id.
  const mapped = cmds.map((c) => toCmd(c, s));
  if (mapped.some((c) => !c)) throw new Error('That record is not saved yet. Reloading the café.');
  const body: CmdRequest = { cmds: mapped as Cmd[], ...(entry ? { log: logInput(entry) } : {}) };
  const r = await post<CmdResponse>('cmd', body);
  // Drafts: keep the server's id and PO number.
  let renamed = false;
  cmds.forEach((c, i) => {
    const res = r.results[i];
    if (c.op !== 'draft' || !res?.id) return;
    const o = s.orders.find((x) => x.id === c.po);
    if (!o) return;
    o.rid = res.id;
    if (res.seq && o.id !== `PO-${res.seq}`) { o.id = `PO-${res.seq}`; s.seq = Math.max(s.seq, res.seq); renamed = true; }
  });
  if (renamed) hydrate(s);
}

onCommands((cmds, entry) => {
  if (!active) return;
  inFlight++;
  queue = queue.then(() => send(cmds, entry)).catch(async (e: unknown) => {
    onError((e as Error)?.message || 'Could not save that change');
    try { await reload(); } catch { /* offline: the next poll tries again */ }
  }).finally(() => { inFlight--; });
});

// ---------- loading and live updates ----------
async function reload() {
  let D = await get<DataResponse>('/api/account?op=data');
  if ((D.org.schema || 1) < SCHEMA) {
    // An older café: bring its data to the current layout once, then read it again.
    await post('migrate', {});
    D = await get<DataResponse>('/api/account?op=data');
  }
  apply(D);
}
function apply(D: DataResponse) {
  const cur = getState();
  rev = D.org.rev || 0;
  hydrate(toState(D, active ? cur.log : [], (cur.version || 0) + 1));
}

/** One poll: skipped while hidden or while our own changes are still on their way. */
export async function poll() {
  if (!active || inFlight > 0) return;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  const r = await get<SinceResponse>(`/api/account?op=since&rev=${rev}`);
  if (r.changed && inFlight === 0) apply(r);
}
function startPolling() {
  if (timer || typeof window === 'undefined') return;
  timer = setInterval(() => { poll().catch(() => { /* offline: try again next time */ }); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll().catch(() => {}); });
}

export const cloudActive = () => active;
export const can = (need: Role) => canRole(role, need);

/** Loads the café into the store. Call again after an edit made outside the store (add or delete an item). */
export async function loadCloud(opts: { org: string; role: string; error: (msg: string) => void }) {
  role = isRole(opts.role) ? opts.role : null;
  onError = opts.error;
  // Tools that call our API (find_suppliers) go signed in, so they search near this café, not the demo one.
  setFetch(async (url) => {
    const r = await fetch(url, { headers: { authorization: `Bearer ${token()}` } });
    return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
  });
  setGuard((tool) => (canRole(role, minRoleOf(tool)) ? null : 'Only a manager or the owner can do that. I have left it for them to approve.'));
  await queue; // let our own changes land first
  await reload();
  active = true;
  startPolling();
}
