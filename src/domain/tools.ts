// The voice tool registry: one entry per tool with its Gemini declaration, minimum role, the station it
// lights up, its label, whether it only reads, an argument guard and its implementation.
// live.ts (declarations), app.ts (stations), panels.ts (labels) and the role guard all read from here, so a
// new tool is one entry, not five hand-kept lists.
//
// Every tool is idempotent: repeating a call after an interruption changes nothing. Tools never touch
// storage or the network themselves; they change the state they are given, write a log line and emit one
// command per change (the store persists it, the cloud layer sends it to the server).
import type { Role } from '../../shared/roles';
import { norm } from '../../shared/text';
import { distanceKm } from './geo';
import { avgMins, isLow, onTimeRate, scorecards, WEIGHTS_TEXT } from './scoring';
import type { Actor, CafeContext, Command, Item, Line, Order, OrderStatus, State, Supplier, ToolResult } from './types';

// ---------- Gemini function-declaration schema (the subset we use) ----------
export type Schema =
  | { type: 'STRING' | 'NUMBER' | 'BOOLEAN'; description?: string }
  | { type: 'ARRAY'; items: Schema; description?: string }
  | { type: 'OBJECT'; properties: Record<string, Schema>; required?: string[]; description?: string };
export type FunctionDeclaration = { name: string; description: string; parameters: Schema };

const S = (description?: string): Schema => ({ type: 'STRING', ...(description ? { description } : {}) });
const N = (description?: string): Schema => ({ type: 'NUMBER', ...(description ? { description } : {}) });
const B = (description?: string): Schema => ({ type: 'BOOLEAN', ...(description ? { description } : {}) });
const A = (items: Schema): Schema => ({ type: 'ARRAY', items });
const O = (properties: Record<string, Schema>, required?: string[]): Schema => ({ type: 'OBJECT', properties, ...(required ? { required } : {}) });

// ---------- what a tool runs against ----------
export type Kitchen = {
  state: State;
  cafe: CafeContext;
  log(tool: string, args: unknown, ok: boolean, summary: string, by?: Actor): void;
  emit(cmd: Command): void;
  /** Network access for tools that call our own API (find_suppliers). */
  fetchJson?(url: string): Promise<{ ok: boolean; status: number; body: unknown }>;
};

// ---------- argument guards ----------
// Gemini sends whatever it likes, so every tool parses its arguments first. Missing fields are allowed
// (the tool explains what it needs); fields of the wrong type are not.
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const BAD = Symbol('bad');
type Bad = typeof BAD;
const optStr = (v: unknown): string | undefined | Bad => v == null ? undefined : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : BAD;
const optBool = (v: unknown): boolean | undefined | Bad => v == null ? undefined : typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : BAD;
// Quantities stay loose here (a spoken "5" may come as a string); each tool rejects what is not a finite number.
const optQty = (v: unknown): number | string | undefined | Bad => v == null ? undefined : typeof v === 'number' || typeof v === 'string' ? v : BAD;
function fields<T extends Obj>(a: unknown, spec: { [K in keyof T]: (v: unknown) => T[K] | Bad }): T | null {
  const o = a == null ? {} : a;
  if (!isObj(o)) return null;
  const out: Obj = {};
  for (const k of Object.keys(spec) as (keyof T & string)[]) {
    const v = spec[k](o[k]);
    if (v === BAD) return null;
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}
const listOf = <T>(each: (v: unknown) => T | null) => (v: unknown): T[] | undefined | Bad => {
  if (v == null) return undefined;
  if (!Array.isArray(v)) return BAD;
  const out: T[] = [];
  for (const x of v) { const p = each(x); if (p === null) return BAD; out.push(p); }
  return out;
};
const optList = <T>(each: (v: unknown) => T | null) => listOf(each);
const strItem = (v: unknown) => typeof v === 'string' ? v : null;

// ---------- lookups (shared with the views through store.ts) ----------
export function findItem(state: Pick<State, 'items'>, q: string): Item | undefined {
  const n = norm(q);
  if (!n) return undefined;
  return state.items.find((i) => i.id === n || norm(i.name) === n || i.aliases.some((a) => norm(a) === n))
    || state.items.find((i) => i.aliases.some((a) => { const m = norm(a); return !!m && (n.includes(m) || m.includes(n)); }));
}
export function findSupplier(state: Pick<State, 'suppliers'>, q: string): Supplier | undefined {
  const n = norm(q);
  if (!n) return undefined;
  return state.suppliers.find((s) => s.id === n || norm(s.name).includes(n) || n.includes(s.id) || norm(s.owner).includes(n));
}
// "PO-1003", "po 1003", 1003 and "1003" all mean the same order.
export function findOrder(state: Pick<State, 'orders'>, q: unknown): Order | undefined {
  const n = String(q ?? '').replace(/\D/g, '');
  return n ? state.orders.find((o) => o.id.replace(/\D/g, '') === n) : undefined;
}

export const fmt = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
export const round = (n: number) => Math.round(n * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);
const first = (name: string) => name.split(' ')[0] as string;
// Grams and millilitres said for an item kept in kg or L.
function toUnit(q: number, unit: string | undefined, it: Item) {
  if (unit && /^g|gram/i.test(unit) && it.unit === 'kg') return q / 1000;
  if (unit && /^ml/i.test(unit) && it.unit === 'L') return q / 1000;
  return q;
}
// A supplier can be ordered from for an item when it has a price for it, or is the item's usual supplier.
const supplies = (s: Supplier, it: Item) => s.prices[it.id] != null || it.supplier === s.id;

/** The WhatsApp-style purchase order sent to the supplier, in the café's own name. */
export function orderText(o: Order, s: Supplier, cafe: CafeContext) {
  const firstName = s.owner.split(' ')[1] || s.owner;
  return `Namaste ${firstName} ji,\n${cafe.name} se order *${o.id}*:\n` +
    o.lines.map((l) => `• ${l.name.split(' (')[0]} — ${l.qty} ${l.unit} @ ₹${l.rate}`).join('\n') +
    `\n*Total: ${fmt(o.total)}*\nKal subah 9 baje tak delivery chahiye. Please confirm.`;
}

/** The supplier ids a tool declaration suggests, from the café's own suppliers. */
export function supplierHint(state: Pick<State, 'suppliers'> | undefined) {
  const ids = (state?.suppliers || []).map((s) => s.id).slice(0, 6);
  if (!ids.length) return 'supplier name';
  return ids.length === 1 ? ids[0] as string : `${ids.slice(0, -1).join(', ')} or ${ids[ids.length - 1]}`;
}

// The order a spoken approval or send means: the id if given, else the supplier's, else the only one waiting.
function pickOrder(state: State, args: { po_id?: string; supplier?: string }, waiting: OrderStatus): { o: Order } | { error: string; choices?: string[] } {
  if (args.po_id) { const o = findOrder(state, args.po_id); return o ? { o } : { error: `No order ${args.po_id}` }; }
  const sup = args.supplier ? findSupplier(state, args.supplier) : undefined;
  if (args.supplier && !sup) return { error: `Unknown supplier ${args.supplier}` };
  const mine = state.orders.filter((o) => !sup || o.supplier === sup.id);
  const open = mine.filter((o) => o.status === waiting);
  if (open.length === 1) return { o: open[0] as Order };
  if (open.length > 1) return { error: `Several ${waiting} orders: ask which one`, choices: open.map((o) => `${o.id} ${state.suppliers.find((s) => s.id === o.supplier)?.name}`) };
  // Nothing waiting: the latest order for that supplier (already approved or sent is handled by the tool).
  return mine[0] ? { o: mine[0] } : { error: `No ${waiting} order${sup ? ` for ${sup.name}` : ''}. Draft one first.` };
}
const supplierOf = (state: State, o: Order): Supplier =>
  state.suppliers.find((x) => x.id === o.supplier) || { id: o.supplier, name: o.supplier, owner: o.supplier, phone: '', area: '', lat: Number.NaN, lng: Number.NaN, prices: {}, outToday: [], history: [] };

// ---------- the registry ----------
export type Station = 'inventory' | 'approvals' | 'orders' | 'suppliers' | 'activity';
export type Kind = 'read' | 'write' | 'gate';
type Spec<A, R> = {
  description: string | ((state?: State) => string);
  parameters: Schema | ((state?: State) => Schema);
  minRole: Role;
  station: Station | null;
  label: string;
  /** What the tool does, for the Tools book. */
  blurb: string;
  /** The safety rule, for the Tools book ('' if none). */
  rule: string;
  kind: Kind;
  /** Read-only tools only log: no version bump, no save, no cloud write. */
  readOnly: boolean;
  /** False for tools only the screens use (not offered to the voice model). */
  voice?: boolean;
  /** Parses the model's arguments, or returns null when they have the wrong shape. */
  parse(a: unknown): A | null;
  run(k: Kitchen, args: A, by: Actor): R;
};
const spec = <A, R extends ToolResult | Promise<ToolResult>>(s: Spec<A, R>) => s;

type Upd = { item: string; qty?: number | string; unit?: string };
type WasteIn = Upd & { reason?: string };
type QtyItem = { item: string; qty?: number | string };
const named = <T extends { item: string }>(v: unknown, rest: (o: Obj) => Omit<T, 'item'> | null): T | null => {
  if (!isObj(v) || typeof v.item !== 'string') return null;
  const r = rest(v);
  return r ? ({ ...r, item: v.item } as T) : null;
};
const qtyItem = (v: unknown) => named<QtyItem>(v, (o) => fields<{ qty?: number | string }>(o, { qty: optQty }));
const update = (v: unknown) => named<Upd>(v, (o) => fields<{ qty?: number | string; unit?: string }>(o, { qty: optQty, unit: optStr }));
const wasteIn = (v: unknown) => named<WasteIn>(v, (o) => fields<{ qty?: number | string; unit?: string; reason?: string }>(o, { qty: optQty, unit: optStr, reason: optStr }));
const none = (a: unknown) => (a == null || isObj(a) ? {} : null);
const READ = { minRole: 'staff' as Role, readOnly: true, kind: 'read' as Kind, rule: '' };

export const REGISTRY = {
  get_stock: spec({
    ...READ, station: 'inventory', label: 'Check stock', blurb: 'Looks up any item by its name, in any language',
    description: 'Read current stock, for one item (named in any language) or all. Use when someone asks how much of something is left. Not for saving counts.',
    parameters: O({ item: S() }),
    parse: (a) => fields<{ item?: string }>(a, { item: optStr }),
    run(k, args: { item?: string }) {
      const one = args.item ? findItem(k.state, args.item) : undefined;
      const list = args.item ? (one ? [one] : []) : k.state.items;
      k.log('get_stock', args, true, args.item ? `${one?.name ?? args.item}: ${one?.qty ?? '?'} ${one?.unit ?? ''}` : `${list.length} items read`);
      return { items: list.map((i) => ({ item: i.id, name: i.name, qty: i.qty, unit: i.unit, reorder_level: i.reorder, low: isLow(i) })) };
    },
  }),

  update_stock: spec({
    minRole: 'staff', readOnly: false, kind: 'write', station: 'inventory', label: 'Update stock', blurb: 'Saves the count you just said', rule: 'Reads it back to you first',
    description: 'Save counted stock (absolute quantities, not deltas). Use only after you read the counts back and heard a yes; set read_back_confirmed=true. Not for wastage or deliveries. Safe to repeat.',
    parameters: O({
      updates: A(O({ item: S(), qty: N('counted quantity; khatam = 0'), unit: S('kg, g, L, ml') }, ['item', 'qty'])),
      read_back_confirmed: B(),
    }, ['updates', 'read_back_confirmed']),
    parse: (a) => fields<{ updates?: Upd[]; read_back_confirmed?: boolean }>(a, { updates: optList(update), read_back_confirmed: optBool }),
    run(k, args: { updates?: Upd[]; read_back_confirmed?: boolean }) {
      if (!args.read_back_confirmed) {
        k.log('update_stock', args, false, 'Refused: read back the counts and get a "haan" first');
        return { ok: false, error: 'Read the counts back to the cook and wait for confirmation, then call again with read_back_confirmed=true.' };
      }
      const done: { item: string; name: string; before: number; after: number; unit: string; low: boolean }[] = [];
      const unknown: string[] = [], invalid: string[] = [];
      for (const u of args.updates || []) {
        const it = findItem(k.state, u.item);
        if (!it) { unknown.push(u.item); continue; }
        const raw = typeof u.qty === 'string' && u.qty.trim() === '' ? Number.NaN : Number(u.qty);
        if (u.qty == null || !Number.isFinite(raw) || raw < 0) { invalid.push(u.item); continue; }
        const before = it.qty;
        it.qty = round(toUnit(raw, u.unit, it)); // absolute count, so a repeated call is harmless
        k.emit({ op: 'count', item: it.id, qty: it.qty });
        done.push({ item: it.id, name: it.name, before, after: it.qty, unit: it.unit, low: isLow(it) });
      }
      const ok = done.length > 0 && unknown.length === 0 && invalid.length === 0;
      k.log('update_stock', args, ok, [done.map((x) => `${first(x.name)} ${x.before}→${x.after}${x.unit}`).join(', '),
        unknown.length ? `unknown: ${unknown.join(', ')}` : '', invalid.length ? `no valid count for: ${invalid.join(', ')}` : ''].filter(Boolean).join(' · ') || 'Nothing to save');
      if (!done.length) return { ok: false, error: invalid.length ? `Give a count of 0 or more for: ${invalid.join(', ')}` : 'None of those items are in the inventory.', unknown_items: unknown, invalid_items: invalid };
      return { ok: true, updated: done, unknown_items: unknown, invalid_items: invalid, now_low: done.filter((x) => x.low).map((x) => x.name) };
    },
  }),

  get_low_stock: spec({
    ...READ, station: 'inventory', label: 'Find what’s running low', blurb: 'Anything at or below its reorder level',
    description: 'Items at or below their reorder level, with suggested order quantities. Use when asked what is low or what to order, and right after saving counts.',
    parameters: O({}),
    parse: none,
    run(k) {
      const low = k.state.items.filter(isLow).map((i) => ({ item: i.id, name: i.name, qty: i.qty, unit: i.unit, reorder_level: i.reorder, suggested_order: round(i.par - i.qty) }));
      k.log('get_low_stock', {}, true, low.length ? low.map((l) => first(l.name)).join(', ') : 'Nothing low');
      return { low_items: low };
    },
  }),

  compare_suppliers: spec({
    ...READ, station: 'suppliers', label: 'Pick a supplier', blurb: 'Ranks suppliers on punctuality, price, delivery time and stock',
    description: 'Rank suppliers for some items by punctuality, price, delivery time and availability. Use before naming or recommending any supplier, price or on-time record. Not needed when the person already named the supplier.',
    parameters: O({ items: A(S()) }, ['items']),
    parse: (a) => fields<{ items?: string[] }>(a, { items: optList(strItem) }),
    run(k, args: { items?: string[] }) {
      const its = (args.items || []).map((q) => findItem(k.state, q)).filter((x): x is Item => !!x);
      const out = scorecards(k.state, its, k.cafe).map((c) => ({
        supplier: c.s.id, name: c.s.name, score: c.score, covers_all: c.missing.length === 0,
        missing_or_out_today: c.missing.map((i) => i.name),
        rates: Object.fromEntries(c.available.map((i) => [i.name, `₹${c.s.prices[i.id]}/${i.unit}`])),
        estimated_total: fmt(c.cost), price_vs_cheapest: `${Math.round(c.price * 100)}%`,
        availability: `${c.available.length} of ${its.length} items available today`,
        avg_delivery_minutes: c.avgMins, distance_km: Number.isFinite(c.km) && !k.cafe.approx ? c.km : null,
        on_time: c.s.history.length ? `${Math.round(c.rate * 10)} of last 10` : c.s.stats?.deliveries ? `${Math.round(c.rate * 100)}% of ${c.s.stats.deliveries}` : 'no deliveries recorded yet',
        late_this_month: c.late,
      }));
      const best = out[0];
      k.log('compare_suppliers', args, true, best ? `Best: ${first(best.name)} (score ${best.score})` : 'No items');
      return { ranking: out, recommended: best?.supplier, rule: WEIGHTS_TEXT };
    },
  }),

  draft_purchase_order: spec({
    minRole: 'staff', readOnly: false, kind: 'write', station: 'approvals', label: 'Draft an order', blurb: 'Prepares an order for one supplier', rule: 'Waits for the owner',
    description: 'Create a PENDING order for one supplier (the owner approves it separately). Use when the person asks to order something, or says yes to your suggestion to draft. Never on your own initiative. Repeating the same draft does not duplicate it.',
    parameters: (st) => O({
      supplier: S(supplierHint(st)),
      items: A(O({ item: S(), qty: N() }, ['item', 'qty'])),
      reason: S('one line on why this supplier'),
    }, ['supplier', 'items']),
    parse: (a) => fields<{ supplier?: string; items?: QtyItem[]; reason?: string }>(a, { supplier: optStr, items: optList(qtyItem), reason: optStr }),
    run(k, args: { supplier?: string; items?: QtyItem[]; reason?: string }) {
      const st = k.state;
      const s = findSupplier(st, args.supplier || '');
      if (!s) { k.log('draft_purchase_order', args, false, `Unknown supplier ${args.supplier}`); return { ok: false, error: `Unknown supplier. Use ${supplierHint(st)}.` }; }
      const lines: Line[] = [];
      const skipped: string[] = [];
      for (const x of args.items || []) {
        const it = findItem(st, x.item);
        if (!it || !supplies(s, it)) { skipped.push(x.item); continue; }
        const q = Number(x.qty);
        lines.push({ item: it.id, name: it.name, qty: round(Number.isFinite(q) && q > 0 ? q : Math.max(1, it.par - it.qty)), unit: it.unit, rate: s.prices[it.id] ?? 0 });
      }
      if (!lines.length) { k.log('draft_purchase_order', args, false, `${s.name} stocks none of these`); return { ok: false, error: `${s.name} does not stock: ${skipped.join(', ')}` }; }
      const sig = (sup: string, ls: Line[]) => sup + '|' + ls.map((l) => `${l.item}:${l.qty}`).sort().join(',');
      const dup = st.orders.find((o) => o.status === 'pending' && sig(o.supplier, o.lines) === sig(s.id, lines));
      if (dup) { k.log('draft_purchase_order', args, true, `${dup.id} already drafted (no duplicate)`); return { ok: true, po_id: dup.id, status: dup.status, note: 'Same draft already exists; nothing new created.' }; }
      const seq = ++st.seq;
      const o: Order = { id: `PO-${seq}`, supplier: s.id, lines, total: lines.reduce((a, l) => a + l.qty * l.rate, 0), status: 'pending', createdAt: Date.now(), ...(args.reason ? { reason: args.reason } : {}) };
      st.orders.unshift(o);
      k.emit({ op: 'draft', po: o.id, seq, supplier: s.id, lines, total: o.total, ...(o.reason ? { reason: o.reason } : {}) });
      k.log('draft_purchase_order', args, true, `${o.id} → ${first(s.name)}, ${fmt(o.total)}, awaiting approval`);
      return { ok: true, po_id: o.id, supplier: s.name, total: fmt(o.total), lines: lines.map((l) => `${l.name} ${l.qty}${l.unit} @ ₹${l.rate}`), skipped, status: 'pending', next: 'Waiting for the owner to approve. Do not place it until approved.' };
    },
  }),

  approve_order: spec({
    minRole: 'manager', readOnly: false, kind: 'gate', station: 'orders', label: 'Approve an order', blurb: 'Records the owner’s yes, in their own words', rule: 'Only on a clear yes',
    description: 'Record the owner\'s spoken approval of a pending order. Use only when the person clearly says to approve or send ("haan, bhej do", "approve karo", "ho, pathva", "send it"). Leave po_id out to approve the only pending order, or give the supplier. Never on your own.',
    parameters: (st) => O({ po_id: S('order id, if known'), supplier: S(`${supplierHint(st)}, if no po_id`), spoken_by_owner: S('the exact approval words heard') }, ['spoken_by_owner']),
    parse: (a) => fields<{ po_id?: string; supplier?: string; spoken_by_owner?: string }>(a, { po_id: optStr, supplier: optStr, spoken_by_owner: optStr }),
    run(k, args: { po_id?: string; supplier?: string; spoken_by_owner?: string }, by) {
      const pick = pickOrder(k.state, args, 'pending');
      if ('error' in pick) { k.log('approve_order', args, false, pick.error, by); return { ok: false, ...pick }; }
      const o = pick.o;
      if (o.status !== 'pending') { k.log('approve_order', args, true, `${o.id} already ${o.status}`, by); return { ok: true, po_id: o.id, status: o.status }; }
      o.status = 'approved'; o.approvedAt = Date.now(); o.approvedBy = by === 'manager' ? 'Owner (approval panel)' : `Owner by voice: "${args.spoken_by_owner || 'haan'}"`;
      k.emit({ op: 'approve', po: o.id, by: o.approvedBy });
      k.log('approve_order', args, true, `${o.id} approved — ${o.approvedBy}`, by);
      return { ok: true, po_id: o.id, status: 'approved' };
    },
  }),

  reject_order: spec({
    minRole: 'manager', readOnly: false, voice: false, kind: 'gate', station: 'approvals', label: 'Reject an order', blurb: 'Turns down a waiting order', rule: 'Only the owner or a manager',
    description: 'Reject a pending order.',
    parameters: O({ po_id: S() }, ['po_id']),
    parse: (a) => fields<{ po_id?: string }>(a, { po_id: optStr }),
    run(k, args: { po_id?: string }, by) {
      const o = findOrder(k.state, args.po_id);
      if (!o || o.status !== 'pending') { k.log('reject_order', args, false, o ? `${o.id} is ${o.status}, not waiting` : `No order ${args.po_id ?? ''}`.trim(), by); return { ok: false }; }
      o.status = 'rejected';
      k.emit({ op: 'reject', po: o.id });
      k.log('reject_order', args, true, `${o.id} rejected`, by);
      return { ok: true };
    },
  }),

  place_order: spec({
    minRole: 'manager', readOnly: false, kind: 'gate', station: 'orders', label: 'Send an order', blurb: 'Sends the approved order to the supplier', rule: 'Never without approval, never twice',
    description: 'Send an APPROVED order to the supplier, right after approve_order. Leave po_id out to send the only approved order. Refused if not approved; never sends twice.',
    parameters: O({ po_id: S(), supplier: S() }),
    parse: (a) => fields<{ po_id?: string; supplier?: string }>(a, { po_id: optStr, supplier: optStr }),
    run(k, args: { po_id?: string; supplier?: string }, by) {
      const pick = pickOrder(k.state, args, 'approved');
      if ('error' in pick) { k.log('place_order', args, false, pick.error, by); return { ok: false, ...pick }; }
      const o = pick.o;
      if (o.status === 'placed' || o.status === 'delivered') { k.log('place_order', args, true, `${o.id} was already sent — not sent twice`, by); return { ok: true, po_id: o.id, status: o.status, note: 'Already sent earlier; not sent again.' }; }
      if (o.status !== 'approved') {
        k.log('place_order', args, false, `BLOCKED ${o.id}: needs owner approval`, by);
        return { ok: false, error: 'Refused: this order is not approved. Ask the owner to approve on the manager panel or say "haan, bhej do".' };
      }
      const s = supplierOf(k.state, o);
      o.message = orderText(o, s, k.cafe);
      o.status = 'placed'; o.placedAt = Date.now();
      k.emit({ op: 'place', po: o.id, message: o.message });
      k.log('place_order', args, true, `${o.id} sent to supplier (${s.owner})`, by);
      return { ok: true, po_id: o.id, status: 'placed', sent_to: `${s.owner} (${s.name})` };
    },
  }),

  mark_delivered: spec({
    minRole: 'manager', readOnly: false, kind: 'write', station: 'orders', label: 'Log a delivery', blurb: 'Marks it on time or late and updates the supplier’s score', rule: '',
    description: 'Record a delivery as on time or late when nothing else about it needs noting. Otherwise use receive_goods.',
    parameters: O({ po_id: S(), on_time: B() }, ['po_id', 'on_time']),
    parse: (a) => fields<{ po_id?: string; on_time?: boolean }>(a, { po_id: optStr, on_time: optBool }),
    run(k, args: { po_id?: string; on_time?: boolean }, by) {
      const o = findOrder(k.state, args.po_id);
      if (!o) { k.log('mark_delivered', args, false, `No order ${args.po_id}`, by); return { ok: false, error: 'No such order' }; }
      const s = supplierOf(k.state, o);
      if (o.status === 'delivered') { k.log('mark_delivered', args, true, `${o.id} already marked`, by); return { ok: true, po_id: o.id, note: 'Already recorded.' }; }
      if (o.status !== 'placed') { k.log('mark_delivered', args, false, `${o.id} was never sent`, by); return { ok: false, error: `Order is ${o.status}, not placed.` }; }
      const onTime = !!args.on_time;
      const before = onTimeRate(s);
      const mins = deliveryMins(o, s, k.cafe, onTime);
      o.status = 'delivered'; o.deliveredAt = Date.now(); o.onTime = onTime;
      o.received = o.lines.map((l) => ({ item: l.item, name: l.name, ordered: l.qty, got: l.qty, unit: l.unit }));
      s.history.push({ po: o.id, date: today(), onTime, mins });
      for (const l of o.lines) { const it = k.state.items.find((i) => i.id === l.item); if (it) it.qty = round(it.qty + l.qty); }
      k.emit({ op: 'receive', po: o.id, got: o.lines.map((l) => l.qty), onTime, mins });
      k.log('mark_delivered', args, true, `${o.id} ${onTime ? 'on time' : 'LATE'} · ${first(s.name)} ${Math.round(before * 10)}/10 → ${Math.round(onTimeRate(s) * 10)}/10 · stock added`, by);
      return { ok: true, supplier: s.name, on_time_before: `${Math.round(before * 10)}/10`, on_time_now: `${Math.round(onTimeRate(s) * 10)}/10`, stock_added: o.lines.map((l) => `${l.name} +${l.qty}${l.unit}`) };
    },
  }),

  log_wastage: spec({
    minRole: 'staff', readOnly: false, kind: 'write', station: 'inventory', label: 'Log wastage', blurb: 'Takes spoiled or spilled stock off and records why and what it cost', rule: 'Reads it back to you first',
    description: 'Record spoiled, burnt, spilled or expired stock (subtracts it and records the cost). Use only after reading it back and hearing a yes; set read_back_confirmed=true.',
    parameters: O({
      items: A(O({ item: S(), qty: N('amount wasted'), unit: S('kg, g, L, ml'), reason: S('short reason in English, e.g. spoiled, burnt, expired, spilled') }, ['item', 'qty'])),
      read_back_confirmed: B(),
    }, ['items', 'read_back_confirmed']),
    parse: (a) => fields<{ items?: WasteIn[]; read_back_confirmed?: boolean }>(a, { items: optList(wasteIn), read_back_confirmed: optBool }),
    run(k, args: { items?: WasteIn[]; read_back_confirmed?: boolean }) {
      if (!args.read_back_confirmed) {
        k.log('log_wastage', args, false, 'Refused: read the wastage back and get a "haan" first');
        return { ok: false, error: 'Read the wasted items back to the cook and wait for a yes, then call again with read_back_confirmed=true.' };
      }
      const st = k.state;
      st.waste ??= [];
      const waste = st.waste;
      const done: { name: string; qty: number; unit: string; reason?: string; cost?: string; note?: string; stock_now?: number; low?: boolean }[] = [];
      const unknown: string[] = [], invalid: string[] = [];
      for (const w of args.items || []) {
        const it = findItem(st, w.item);
        if (!it) { unknown.push(w.item); continue; }
        const raw = Number(w.qty);
        if (w.qty == null || !Number.isFinite(raw) || raw <= 0) { invalid.push(w.item); continue; }
        const q = round(Math.min(toUnit(raw, w.unit, it), it.qty));
        const reason = (w.reason || 'not given').trim();
        // Nothing left in stock: nothing to take off (and the server only records amounts above 0).
        if (q <= 0) { done.push({ name: it.name, qty: 0, unit: it.unit, note: 'none in stock, nothing to take off', stock_now: it.qty, low: isLow(it) }); continue; }
        // A repeat of the same entry within two minutes is the agent retrying after an interruption, not new waste.
        const dup = waste.find((x) => x.item === it.id && x.qty === q && x.reason === reason && Date.now() - x.at < 120_000);
        if (dup) { done.push({ name: it.name, qty: q, unit: it.unit, note: 'already logged' }); continue; }
        const rate = Math.min(...st.suppliers.map((s) => s.prices[it.id]).filter((n): n is number => n != null));
        const cost = Math.round((Number.isFinite(rate) ? rate : 0) * q);
        it.qty = round(Math.max(0, it.qty - q));
        waste.unshift({ at: Date.now(), item: it.id, name: it.name, qty: q, unit: it.unit, reason, cost });
        k.emit({ op: 'waste', item: it.id, qty: q, unit: it.unit, reason, cost });
        done.push({ name: it.name, qty: q, unit: it.unit, reason, cost: fmt(cost), stock_now: it.qty, low: isLow(it) });
      }
      st.waste = waste.slice(0, 300);
      const ok = done.length > 0 && unknown.length === 0 && invalid.length === 0;
      k.log('log_wastage', args, ok, [done.map((x) => `${first(x.name)} −${x.qty}${x.unit}${x.cost ? ` (${x.cost})` : ''}${x.reason ? `, ${x.reason}` : ''}`).join(' · '),
        unknown.length ? `unknown: ${unknown.join(', ')}` : '', invalid.length ? `no valid amount for: ${invalid.join(', ')}` : ''].filter(Boolean).join(' · ') || 'Nothing to log');
      if (!done.length) return { ok: false, error: invalid.length ? `Give an amount above 0 for: ${invalid.join(', ')}` : 'None of those items are in the inventory.', unknown_items: unknown };
      return { ok: true, logged: done, unknown_items: unknown, now_low: done.filter((x) => x.low).map((x) => x.name) };
    },
  }),

  receive_goods: spec({
    minRole: 'manager', readOnly: false, kind: 'write', station: 'orders', label: 'Receive goods', blurb: 'Adds what actually arrived and flags anything short', rule: '',
    description: 'Record goods arriving for a sent order ("Sharma ka maal aa gaya"). List only items that came in a different quantity; the rest count as received in full. Pass on_time only if they said on time or late. Safe to repeat.',
    parameters: (st) => O({
      po_id: S('order id if known'), supplier: S(`${supplierHint(st)}, if no po_id`),
      received: A(O({ item: S(), qty: N('quantity that actually arrived') }, ['item', 'qty'])),
      on_time: B('only if the cook said whether it was on time or late'),
    }),
    parse: (a) => fields<{ po_id?: string; supplier?: string; received?: QtyItem[]; on_time?: boolean }>(a, { po_id: optStr, supplier: optStr, received: optList(qtyItem), on_time: optBool }),
    run(k, args: { po_id?: string; supplier?: string; received?: QtyItem[]; on_time?: boolean }, by) {
      const st = k.state;
      const sup = args.supplier ? findSupplier(st, args.supplier) : undefined;
      const mine = (x: Order) => !sup || x.supplier === sup.id;
      // A repeat right after receiving finds the order it just received ("safe to repeat").
      const o = args.po_id ? findOrder(st, args.po_id)
        : st.orders.find((x) => x.status === 'placed' && mine(x)) || st.orders.find((x) => x.status === 'delivered' && mine(x) && Date.now() - (x.deliveredAt || 0) < 10 * 60_000);
      if (!o) { k.log('receive_goods', args, false, `No sent order${sup ? ` from ${first(sup.name)}` : ''} to receive`, by); return { ok: false, error: 'No sent order found for that supplier. Orders must be approved and sent before goods can be received.' }; }
      const s = supplierOf(st, o);
      if (o.status === 'delivered') { k.log('receive_goods', args, true, `${o.id} already received`, by); return { ok: true, po_id: o.id, note: 'Already received earlier; nothing changed.' }; }
      if (o.status !== 'placed') { k.log('receive_goods', args, false, `${o.id} was never sent`, by); return { ok: false, error: `Order is ${o.status}, not sent.` }; }
      const said = new Map<string, number>();
      for (const r of args.received || []) {
        const it = findItem(st, r.item); const q = Number(r.qty);
        if (it && Number.isFinite(q) && q >= 0) said.set(it.id, round(q));
      }
      // Items the cook did not mention arrived in full.
      const received = o.lines.map((l) => ({ item: l.item, name: l.name, ordered: l.qty, got: said.get(l.item) ?? l.qty, unit: l.unit }));
      o.received = received;
      for (const r of received) { const it = st.items.find((i) => i.id === r.item); if (it) it.qty = round(it.qty + r.got); }
      const before = onTimeRate(s);
      const onTime = args.on_time;
      const mins = typeof onTime === 'boolean' ? deliveryMins(o, s, k.cafe, onTime) : undefined;
      o.status = 'delivered'; o.deliveredAt = Date.now();
      if (typeof onTime === 'boolean' && mins !== undefined) {
        o.onTime = onTime;
        s.history.push({ po: o.id, date: today(), onTime, mins });
      }
      k.emit({ op: 'receive', po: o.id, got: received.map((r) => r.got), ...(typeof onTime === 'boolean' ? { onTime, mins } : {}) });
      const short = received.filter((r) => r.got < r.ordered).map((r) => ({ name: r.name, ordered: r.ordered, got: r.got, unit: r.unit, missing: round(r.ordered - r.got) }));
      const extra = received.filter((r) => r.got > r.ordered).map((r) => ({ name: r.name, ordered: r.ordered, got: r.got, unit: r.unit }));
      const owed = short.reduce((a, x) => a + x.missing * (o.lines.find((l) => l.name === x.name)?.rate || 0), 0);
      k.log('receive_goods', args, true, `${o.id} received from ${first(s.name)}` + (short.length ? ` · SHORT: ${short.map((x) => `${first(x.name)} ${x.got}/${x.ordered}${x.unit}`).join(', ')}` : ' · all items in full') + (typeof onTime === 'boolean' ? ` · ${onTime ? 'on time' : 'LATE'} ${Math.round(before * 10)}/10 → ${Math.round(onTimeRate(s) * 10)}/10` : ''), by);
      return {
        ok: true, po_id: o.id, supplier: s.name, short_items: short, extra_items: extra, pay_less_by: short.length ? fmt(owed) : undefined,
        on_time_now: typeof onTime === 'boolean' ? `${Math.round(onTimeRate(s) * 10)}/10` : undefined, stock_added: received.map((r) => `${r.name} +${r.got}${r.unit}`),
      };
    },
  }),

  daily_summary: spec({
    ...READ, station: 'activity', label: 'Daily summary', blurb: 'Spend, wastage, late or short deliveries and what’s low today',
    description: "Today's summary: counts saved, wastage and its cost, orders and spend, late or short deliveries, what is low. Use when asked how the day went or for the hisaab.",
    parameters: O({}),
    parse: none,
    run(k) {
      const st = k.state;
      const start = new Date(); start.setHours(0, 0, 0, 0);
      const t0 = start.getTime();
      const isToday = (t?: number) => (t || 0) >= t0;
      const waste = (st.waste || []).filter((w) => isToday(w.at));
      const wasteCost = waste.reduce((a, w) => a + w.cost, 0);
      const counts = st.log.filter((l) => l.tool === 'update_stock' && l.ok && isToday(l.at)).length;
      const drafted = st.orders.filter((o) => isToday(o.createdAt));
      const approved = st.orders.filter((o) => isToday(o.approvedAt));
      const delivered = st.orders.filter((o) => isToday(o.deliveredAt));
      const name = (o: Order) => st.suppliers.find((s) => s.id === o.supplier)?.name;
      const late = delivered.filter((o) => o.onTime === false).map(name);
      const shortDel = delivered.filter((o) => o.received?.some((r) => r.got < r.ordered)).map((o) => ({ po_id: o.id, supplier: name(o), short: (o.received || []).filter((r) => r.got < r.ordered).map((r) => `${r.name} ${r.got}/${r.ordered}${r.unit}`) }));
      const res = {
        date: start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
        stock_counts_saved: counts,
        wastage: { total: fmt(wasteCost), items: waste.map((w) => `${w.name} ${w.qty}${w.unit} (${w.reason}, ${fmt(w.cost)})`) },
        orders: { drafted: drafted.length, approved: approved.length, approved_spend: fmt(approved.reduce((a, o) => a + o.total, 0)), delivered: delivered.length,
          awaiting_approval: st.orders.filter((o) => o.status === 'pending').length },
        late_deliveries: late, short_deliveries: shortDel,
        low_now: st.items.filter(isLow).map((i) => `${i.name} ${i.qty}${i.unit}`),
      };
      k.log('daily_summary', {}, true, `Today: ${res.orders.approved} approved (${res.orders.approved_spend}), wastage ${res.wastage.total}, ${late.length} late, ${res.low_now.length} low`);
      return res;
    },
  }),

  list_orders: spec({
    ...READ, station: 'orders', label: 'Show orders', blurb: 'Recent orders and where each one stands',
    description: 'Recent purchase orders and their status. Use when asked about orders, or to find which order someone means.',
    parameters: O({}),
    parse: none,
    run(k) {
      const res = k.state.orders.slice(0, 8).map((o) => ({ po_id: o.id, supplier: o.supplier, status: o.status, total: fmt(o.total) }));
      k.log('list_orders', {}, true, `${res.length} orders`);
      return { orders: res };
    },
  }),

  find_suppliers: spec({
    ...READ, station: 'suppliers', label: 'Find new suppliers', blurb: 'Real wholesalers near the café from Google Maps',
    description: 'Find REAL new suppliers (wholesalers, mandis) near the café on Google Maps, e.g. when the cook says "paneer ka naya supplier dhoondo". Returns name, distance, rating, reviews, open now, phone. Only quote what this returns. It cannot add a supplier: tell the owner to tap "Add as supplier" in the dashboard.',
    parameters: O({ item: S('what they need, e.g. paneer, sabzi, atta (optional)'), radius_km: N('search radius in km, 1 to 15 (default 5)') }),
    parse: (a) => fields<{ item?: string; radius_km?: number | string }>(a, { item: optStr, radius_km: optQty }),
    async run(k, args: { item?: string; radius_km?: number | string }): Promise<ToolResult> {
      const radius = Math.round(Math.min(15, Math.max(1, Number(args.radius_km) || 5)) * 1000);
      if (!k.fetchJson) return { ok: false, error: 'search is not available here' };
      try {
        const r = await k.fetchJson(`/api/places?op=search&item=${encodeURIComponent(args.item || '')}&radius=${radius}`);
        const j = (isObj(r.body) ? r.body : {}) as { error?: string; kind?: string; radiusKm?: number; cafe?: { label?: string }; suppliers?: PlaceOut[] };
        if (!r.ok) { k.log('find_suppliers', args, false, j.error || `error ${r.status}`); return { ok: false, error: j.error || 'search failed' }; }
        const top = (j.suppliers || []).slice(0, 5);
        k.log('find_suppliers', args, true, top.length ? `${top.length} ${j.kind} near ${j.cafe?.label?.split(',')[0] || k.cafe.name}: ${top.map((p) => p.name).slice(0, 2).join(', ')}…` : `No ${j.kind} within ${j.radiusKm} km`);
        return {
          ok: true, searched_for: j.kind, within_km: j.radiusKm, source: 'Google Maps',
          suppliers: top.map((p) => ({ name: p.name, distance_km: p.distanceKm, rating: p.rating, reviews: p.reviews, open_now: p.openNow, phone: p.phone || null, area: p.area })),
          note: 'Real businesses from Google Maps. Adding one as a supplier needs the owner to tap Add in the dashboard.',
        };
      } catch (e) {
        k.log('find_suppliers', args, false, 'network error');
        return { ok: false, error: String((e as Error)?.message || e) };
      }
    },
  }),
};
type PlaceOut = { name: string; distanceKm: number; rating: number | null; reviews: number; openNow: boolean | null; phone: string; area: string };

/** Minutes the delivery took: the real time since it was sent when known, else an estimate from the record. */
function deliveryMins(o: Order, s: Supplier, cafe: CafeContext, onTime: boolean) {
  const real = o.placedAt ? Math.round((Date.now() - o.placedAt) / 60_000) : 0;
  if (real >= 5 && real <= 24 * 60) return real;
  return Math.round(avgMins(s, cafe) + (onTime ? -2 : 55));
}

export type Registry = typeof REGISTRY;
export type ToolName = keyof Registry;
export type ArgsOf<K extends ToolName> = Registry[K] extends Spec<infer A, ToolResult | Promise<ToolResult>> ? A : never;
export type ResultOf<K extends ToolName> = ReturnType<Registry[K]['run']>;
export const TOOL_NAMES = Object.keys(REGISTRY) as ToolName[];
const entry = (name: string) => (REGISTRY as Record<string, Spec<unknown, ToolResult | Promise<ToolResult>>>)[name];

export const isTool = (name: string): name is ToolName => Object.hasOwn(REGISTRY, name);
/** The tools the voice model may call (reject_order is for the screens only). */
export const VOICE_TOOLS = TOOL_NAMES.filter((n) => entry(n)?.voice !== false);
/** Gemini function declarations, with supplier hints taken from the café's own suppliers. */
export function declarations(state?: State): FunctionDeclaration[] {
  return VOICE_TOOLS.map((name) => {
    const t = entry(name)!;
    return {
      name,
      description: typeof t.description === 'function' ? t.description(state) : t.description,
      parameters: typeof t.parameters === 'function' ? t.parameters(state) : t.parameters,
    };
  });
}
/** The station a tool lights up, or null. */
export const stationFor = (name: string): Station | null => entry(name)?.station ?? null;
/** A person-readable name for a tool, for the activity log. */
export const labelFor = (name: string): string => entry(name)?.label ?? name.replace(/_/g, ' ');
export const minRoleOf = (name: string): Role => entry(name)?.minRole ?? 'owner';
export const isReadOnly = (name: string): boolean => entry(name)?.readOnly ?? false;
/** The Tools book: label, blurb, kind and safety rule per tool. */
export const toolCards = () => TOOL_NAMES.map((name) => { const t = entry(name)!; return { name, label: t.label, blurb: t.blurb, kind: t.kind, rule: t.rule }; });
/** Parses a tool's arguments; null when they have the wrong shape. */
export const parseArgs = (name: string, a: unknown): unknown => entry(name)?.parse(a) ?? null;
/** Runs a tool by name on parsed arguments. Callers go through store.ts, which adds the role guard and saving. */
export function runTool(name: ToolName, k: Kitchen, args: unknown, by: Actor): ToolResult | Promise<ToolResult> {
  return (entry(name) as Spec<unknown, ToolResult | Promise<ToolResult>>).run(k, args, by);
}
