// Signed-in cafés: load the café from Firestore into the same store the voice agent and the
// station books use, then write every change back through /api/account (which enforces roles).
// Signed-out visitors never load this; they get the demo kitchen in localStorage.
import { seed, hydrate, subscribe, setGuard, CAFE_POS, type State, type Item, type Supplier, type Order } from './store';
import { api } from './gauth';

type Doc = Record<string, any>;
const norm = (s: string) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-zऀ-ॿ ]/g, ' ').replace(/\s+/g, ' ').trim();
const RANK: Record<string, number> = { staff: 1, manager: 2, owner: 3 };
const NEEDS_MANAGER = new Set(['approve_order', 'place_order', 'reject_order', 'mark_delivered', 'receive_goods']);

let role = 'staff';
let orgId = '';
let last = { items: new Map<string, number>(), orders: new Map<string, string>() };
let onError: (msg: string) => void = () => {};
let queue = Promise.resolve();
let active = false;

const STATUS: Record<string, Order['status']> = { pending: 'pending', approved: 'placed', delivered: 'delivered', rejected: 'rejected' };

function toState(D: { items: Doc[]; suppliers: Doc[]; orders: Doc[] }): State {
  const base = seed();
  const used = new Set<string>();
  const items: Item[] = D.items.map((d) => {
    const n = norm(d.name);
    // Match "Paneer", "Doodh (milk)" etc. to the known kitchen items, so pictures and local-language names work.
    const canon = base.items.find((b) => !used.has(b.id) && (norm(b.name) === n || b.aliases.some((a) => norm(a) && (` ${n} `).includes(` ${norm(a)} `))));
    if (canon) used.add(canon.id);
    const reorder = Number(d.reorder) || 0;
    return {
      id: canon?.id || d.id, rid: d.id, name: d.name, hi: canon?.hi || '', unit: d.unit || canon?.unit || 'kg',
      qty: Number(d.stock) || 0, reorder, par: Math.max(canon?.par || 0, reorder * 2, 1),
      aliases: canon ? canon.aliases : [n], supplier: d.supplier || '',
    };
  });
  const priceOf = (d: Doc, it: Item) => {
    const m = String(d.priceNote || '').match(new RegExp(`${it.name.split(' ')[0]}[^₹]*₹\\s*(\\d+)`, 'i'));
    if (m) return Number(m[1]);
    const seen = base.suppliers.map((s) => s.prices[it.id]).filter((x) => x != null);
    return seen.length ? Math.min(...seen) : 0;
  };
  const suppliers: Supplier[] = D.suppliers.map((d, k) => {
    const canon = base.suppliers.find((b) => b.id === d.id);
    const n = Math.max(1, Math.min(10, Number(d.deliveries) || 10));
    const on = Math.round((Number(d.onTime ?? 0.9)) * n);
    const history = Array.from({ length: n }, (_, i) => ({ date: new Date(Date.now() - (n - i) * 6 * 864e5).toISOString().slice(0, 10), onTime: (i * 7 + k) % n < on, mins: 35 }));
    const mine = items.filter((it) => it.supplier === d.id);
    const prices = { ...(canon?.prices || {}), ...Object.fromEntries(mine.map((it) => [it.id, priceOf(d, it)])) };
    return {
      ...(canon || { owner: String(d.owner || d.name || '').split(' ')[0], phone: d.phone || '', lat: CAFE_POS.lat + 0.02 * Math.cos(k), lng: CAFE_POS.lng + 0.02 * Math.sin(k), outToday: [] }),
      id: d.id, name: d.name, area: d.area || canon?.area || '', prices, history,
      outToday: (canon?.outToday || []).filter((id) => items.some((i) => i.id === id)),
      ...(typeof d.lat === 'number' && typeof d.lng === 'number' ? { lat: d.lat, lng: d.lng } : {}), ...(d.phone ? { phone: d.phone } : {}),
    } as Supplier;
  });
  const itemFor = (l: Doc) => items.find((i) => (l.itemId && i.rid === l.itemId) || (norm(i.name) === norm(l.name) && i.unit === l.unit))
    || items.find((i) => norm(i.name) === norm(l.name));
  const orders: Order[] = [...D.orders].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).map((d, i) => ({
    id: `PO-${1001 + i}`, rid: d.id, supplier: d.supplier, status: STATUS[d.status] || 'pending', createdAt: d.createdAt || Date.now(),
    total: Number(d.total) || 0, reason: d.reason, onTime: d.onTime,
    approvedAt: d.decidedAt, approvedBy: d.status === 'approved' || d.status === 'delivered' ? 'Approved in StockBolo' : undefined,
    placedAt: d.decidedAt, deliveredAt: d.deliveredAt,
    lines: (d.lines || []).map((l: Doc) => ({ item: itemFor(l)?.id || norm(l.name), name: l.name, qty: Number(l.qty) || 0, unit: l.unit, rate: Number(l.rate) || 0 })),
  })).reverse();
  let log: State['log'] = [];
  try { log = JSON.parse(localStorage.getItem(logKey()) || '[]'); } catch { /* ignore */ }
  return { items, suppliers, orders, log, seq: 1000 + orders.length, logSeq: log[0]?.id || 0, version: 0, waste: [] };
}

const logKey = () => `stockbolo:log:${orgId}`;
function snap(s: State) {
  return { items: new Map(s.items.map((i) => [i.id, i.qty])), orders: new Map(s.orders.map((o) => [o.id, o.status])) };
}

export const cloudActive = () => active;
export const can = (need: 'staff' | 'manager' | 'owner') => (RANK[role] || 0) >= RANK[need];

/** Loads the café into the store. Call again after an edit made outside the store (add or delete an item). */
export async function loadCloud(opts: { org: string; role: string; error: (msg: string) => void }) {
  orgId = opts.org; role = opts.role; onError = opts.error;
  setGuard((tool) => NEEDS_MANAGER.has(tool) && !can('manager') ? 'Only a manager or the owner can do that. I have left it for them to approve.' : null);
  const D = await api('/api/account?op=data');
  const next = toState(D);
  last = snap(next);
  active = true;
  hydrate(next);
}

// Write-through: every store change (voice or the books) becomes the matching API call, in order.
subscribe((s) => {
  if (!active) return;
  try { localStorage.setItem(logKey(), JSON.stringify(s.log.slice(0, 80))); } catch { /* full */ }
  queue = queue.then(() => push(s)).catch(async (e) => {
    onError((e as Error).message || 'Could not save that change');
    try { await loadCloud({ org: orgId, role, error: onError }); } catch { /* offline */ }
  });
});

async function push(s: State) {
  const post = (op: string, body: any) => api(`/api/account?op=${op}`, { method: 'POST', body: JSON.stringify(body) });
  const rid = (id: string) => s.items.find((i) => i.id === id)?.rid;
  for (const o of [...s.orders].reverse()) {
    let was = last.orders.get(o.id);
    // A new order is drafted first, even if it was approved (or more) before this save ran.
    if (!o.rid && was === undefined) {
      const r = await post('draft', { supplier: o.supplier, reason: o.reason, lines: o.lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit, rate: l.rate, itemId: rid(l.item) })) });
      o.rid = r.id; was = 'pending';
    }
    if (o.rid && was && was !== o.status) {
      if (was === 'pending' && ['approved', 'placed', 'delivered'].includes(o.status)) await post('order', { id: o.rid, status: 'approved' });
      if (was === 'pending' && o.status === 'rejected') await post('order', { id: o.rid, status: 'rejected' });
      if (o.status === 'delivered') await post('receive', { id: o.rid, onTime: o.onTime });
    }
    last.orders.set(o.id, o.status);
  }
  // Counts last: a received delivery adds stock on the server, then the count sets what was really there.
  for (const it of s.items) {
    if (it.rid && last.items.get(it.id) !== it.qty) await post('count', { id: it.rid, stock: it.qty });
    last.items.set(it.id, it.qty);
  }
}

