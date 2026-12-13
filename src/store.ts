// Kitchen state: stock, suppliers, purchase orders. Kept in localStorage so every visitor gets
// their own demo kitchen, and synced across tabs (kitchen tablet + manager phone) with BroadcastChannel.

// rid / supplier: set when the item comes from a signed-in café (Firestore document id, usual supplier).
export type Item = { id: string; name: string; hi: string; unit: string; qty: number; reorder: number; par: number; aliases: string[]; rid?: string; supplier?: string };
export type Delivery = { po?: string; date: string; onTime: boolean; mins: number };
export type Supplier = { id: string; name: string; owner: string; phone: string; area: string; lat: number; lng: number; prices: Record<string, number>; outToday: string[]; history: Delivery[] };
export type Line = { item: string; name: string; qty: number; unit: string; rate: number };
export type OrderStatus = 'pending' | 'approved' | 'placed' | 'delivered' | 'rejected';
export type Order = {
  id: string; supplier: string; lines: Line[]; total: number; status: OrderStatus; createdAt: number;
  reason?: string; approvedBy?: string; approvedAt?: number; placedAt?: number; message?: string;
  deliveredAt?: number; onTime?: boolean; rid?: string;
  received?: { item: string; name: string; ordered: number; got: number; unit: string }[];
};
export type LogEntry = { id: number; at: number; tool: string; args: any; ok: boolean; summary: string; by: 'agent' | 'manager' | 'system' };
export type Waste = { at: number; item: string; name: string; qty: number; unit: string; reason: string; cost: number };
export type State = { items: Item[]; suppliers: Supplier[]; orders: Order[]; log: LogEntry[]; seq: number; logSeq: number; version: number; waste?: Waste[] };

const KEY = 'bhandar-state-v5';
const CAFE = 'Kesar Café, Koregaon Park';
export const CAFE_POS = { lat: 18.5362, lng: 73.8940, name: 'Kesar Café' };
// road distance ≈ 1.35 × straight line; city delivery ≈ 20 km/h + 20 min loading
export const distanceKm = (s: { lat: number; lng: number }) => {
  const R = 6371, r = Math.PI / 180, dLat = (s.lat - CAFE_POS.lat) * r, dLng = (s.lng - CAFE_POS.lng) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(CAFE_POS.lat * r) * Math.cos(s.lat * r) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)) * 1.35 * 10) / 10;
};
export const etaMin = (s: { lat: number; lng: number }) => Math.round(20 + (distanceKm(s) / 20) * 60);

const d = (daysAgo: number) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 10);
const hist = (pattern: string, base: number) => pattern.split('').map((c, i) => ({ date: d((pattern.length - i) * 6 - 2), onTime: c === '1', mins: base + ((i * 7) % 11) - 5 + (c === '1' ? 0 : 50) }));

export function seed(): State {
  const items: Item[] = [
    { id: 'paneer', name: 'Paneer', hi: 'पनीर', unit: 'kg', qty: 6, reorder: 3, par: 8, aliases: ['paneer', 'cottage cheese', 'पनीर'] },
    { id: 'doodh', name: 'Doodh (milk)', hi: 'दूध', unit: 'L', qty: 18, reorder: 10, par: 30, aliases: ['doodh', 'dudh', 'milk', 'दूध'] },
    { id: 'dahi', name: 'Dahi (curd)', hi: 'दही', unit: 'kg', qty: 7, reorder: 4, par: 10, aliases: ['dahi', 'curd', 'yogurt', 'दही'] },
    { id: 'butter', name: 'Butter', hi: 'मक्खन', unit: 'kg', qty: 4, reorder: 2, par: 5, aliases: ['butter', 'makhan', 'makkhan', 'loni', 'मक्खन'] },
    { id: 'ghee', name: 'Ghee', hi: 'घी', unit: 'kg', qty: 3, reorder: 2, par: 5, aliases: ['ghee', 'ghi', 'tup', 'desi ghee', 'घी'] },
    { id: 'cream', name: 'Fresh cream', hi: 'मलाई', unit: 'L', qty: 3, reorder: 2, par: 5, aliases: ['cream', 'malai', 'fresh cream'] },
    { id: 'atta', name: 'Atta', hi: 'आटा', unit: 'kg', qty: 22, reorder: 10, par: 30, aliases: ['atta', 'aata', 'wheat flour', 'kanik', 'आटा'] },
    { id: 'maida', name: 'Maida', hi: 'मैदा', unit: 'kg', qty: 9, reorder: 5, par: 15, aliases: ['maida', 'refined flour', 'मैदा'] },
    { id: 'chawal', name: 'Chawal (rice)', hi: 'चावल', unit: 'kg', qty: 25, reorder: 10, par: 30, aliases: ['chawal', 'rice', 'tandul', 'basmati', 'चावल'] },
    { id: 'tamatar', name: 'Tamatar (tomato)', hi: 'टमाटर', unit: 'kg', qty: 9, reorder: 6, par: 15, aliases: ['tamatar', 'tomato', 'tomatoes', 'टमाटर'] },
    { id: 'pyaaz', name: 'Pyaaz (onion)', hi: 'प्याज़', unit: 'kg', qty: 14, reorder: 8, par: 20, aliases: ['pyaaz', 'pyaj', 'pyaz', 'onion', 'onions', 'kanda', 'kaanda', 'प्याज'] },
    { id: 'aloo', name: 'Aloo (potato)', hi: 'आलू', unit: 'kg', qty: 12, reorder: 8, par: 20, aliases: ['aloo', 'alu', 'potato', 'potatoes', 'batata', 'आलू'] },
    { id: 'adrak', name: 'Adrak (ginger)', hi: 'अदरक', unit: 'kg', qty: 2, reorder: 1, par: 3, aliases: ['adrak', 'ginger', 'aale', 'ale', 'अदरक'] },
    { id: 'mirchi', name: 'Hari mirch', hi: 'हरी मिर्च', unit: 'kg', qty: 1.5, reorder: 1, par: 2, aliases: ['hari mirch', 'mirchi', 'mirch', 'green chilli', 'chilli', 'chili', 'mirchi'] },
    { id: 'tel', name: 'Oil (sunflower)', hi: 'तेल', unit: 'L', qty: 16, reorder: 8, par: 20, aliases: ['oil', 'tel', 'sunflower oil', 'refined', 'तेल'] },
    { id: 'cheeni', name: 'Cheeni (sugar)', hi: 'चीनी', unit: 'kg', qty: 10, reorder: 5, par: 15, aliases: ['cheeni', 'chini', 'sugar', 'shakkar', 'sakhar', 'चीनी'] },
  ];
  const suppliers: Supplier[] = [
    { id: 'sharma', name: 'Sharma Dairy & Provisions', owner: 'Rajesh Sharma', phone: '+91 98220 41xxx', area: 'Camp, Pune', lat: 18.5146, lng: 73.8782,
      prices: { ghee: 620, paneer: 340, doodh: 58, dahi: 90, butter: 520, cream: 210, atta: 42, maida: 40, chawal: 88, cheeni: 46, tel: 165, tamatar: 34, pyaaz: 32, aloo: 28, adrak: 140, mirchi: 80 },
      outToday: [], history: hist('1101111111', 30) },
    { id: 'gupta', name: 'Gupta Wholesale Mart', owner: 'Anil Gupta', phone: '+91 98500 77xxx', area: 'Market Yard, Pune', lat: 18.4867, lng: 73.8636,
      prices: { ghee: 590, paneer: 320, doodh: 55, dahi: 84, butter: 495, cream: 199, atta: 39, maida: 37, chawal: 82, cheeni: 43, tel: 158, tamatar: 30, pyaaz: 28, aloo: 25, adrak: 120, mirchi: 70 },
      outToday: ['ghee', 'cream'], history: hist('1101101100', 44) },
    { id: 'patil', name: 'Patil Fresh Mandi', owner: 'Sunita Patil', phone: '+91 97640 12xxx', area: 'Hadapsar Mandi, Pune', lat: 18.5018, lng: 73.9260,
      prices: { tamatar: 28, pyaaz: 27, aloo: 24, adrak: 110, mirchi: 60 },
      outToday: [], history: hist('1011111111', 38) },
  ];
  return { items, suppliers, orders: [], log: [], seq: 1000, logSeq: 0, version: 0, waste: [] };
}

let state: State = load();
const listeners = new Set<(s: State) => void>();
const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bhandar') : null;
chan?.addEventListener('message', () => { if (!persist) return; state = load(); listeners.forEach((l) => l(state)); });
// Signed-in cafés: the state comes from Firestore (see cloud.ts) and is not saved over the demo kitchen.
let persist = true;
export function hydrate(next: State) { persist = false; state = next; listeners.forEach((l) => l(state)); }
// Role rules for signed-in cafés: returns why a tool is refused, or null.
let guard: (tool: string) => string | null = () => null;
export const setGuard = (g: typeof guard) => { guard = g; };

function load(): State {
  try { const raw = localStorage.getItem(KEY); if (raw) { const st = JSON.parse(raw); st.waste ??= []; return st; } } catch {}
  return seed();
}
function commit() {
  state.version++;
  if (persist) { localStorage.setItem(KEY, JSON.stringify(state)); chan?.postMessage(state.version); }
  listeners.forEach((l) => l(state));
}
export const getState = () => state;
export const subscribe = (fn: (s: State) => void) => { listeners.add(fn); return () => listeners.delete(fn); };
export function resetDemo() { state = seed(); commit(); }
// A stock count typed on the Inventory book (same rules as a spoken one, logged as the person who counted).
export function countItem(id: string, qty: number) {
  const it = state.items.find((i) => i.id === id);
  if (!it || !Number.isFinite(qty) || qty < 0) return;
  const before = it.qty; it.qty = round(qty);
  log('update_stock', { updates: [{ item: it.name, qty }] }, true, `${it.name.split(' (')[0]} ${before} → ${it.qty} ${it.unit} (counted)`, 'manager');
  commit();
}

// ---------- helpers ----------
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-zऀ-ॿ ]/g, '').trim();
export function findItem(q: string): Item | undefined {
  const n = norm(q);
  return state.items.find((i) => i.id === n || i.aliases.some((a) => norm(a) === n))
    || state.items.find((i) => i.aliases.some((a) => n.includes(norm(a)) || norm(a).includes(n)));
}
export function findSupplier(q: string): Supplier | undefined {
  const n = norm(q);
  return state.suppliers.find((s) => s.id === n || norm(s.name).includes(n) || n.includes(s.id) || norm(s.owner).includes(n));
}
export const findOrder = (q: any) => { const n = String(q ?? '').replace(/\D/g, ''); return n ? state.orders.find((o) => o.id.replace(/\D/g, '') === n) : undefined; };
export const onTimeRate = (s: Supplier) => { const last = s.history.slice(-10); return last.filter((h) => h.onTime).length / Math.max(1, last.length); };
export const lateThisMonth = (s: Supplier) => s.history.filter((h) => !h.onTime && Date.now() - Date.parse(h.date) < 28 * 864e5).length;
export const isLow = (i: Item) => i.qty <= i.reorder;
export const avgMins = (s: Supplier) => { const last = s.history.slice(-10); return Math.round(last.reduce((a, h) => a + (h.mins || 0), 0) / Math.max(1, last.length)); };
export const WEIGHTS = { onTime: 0.4, price: 0.3, speed: 0.15, availability: 0.15 };
export const WEIGHTS_TEXT = 'score = 40% on-time record + 30% price + 15% delivery speed + 15% availability today, scaled by the share of items they can supply';
// One scorecard per supplier for a set of items: every criterion is 0..1, higher is better.
export function scorecards(its: Item[]) {
  const can = (s: Supplier, i: Item) => s.prices[i.id] != null && !s.outToday.includes(i.id);
  const cheapest = (i: Item) => Math.min(...state.suppliers.filter((x) => can(x, i)).map((x) => x.prices[i.id]));
  const fastest = Math.min(...state.suppliers.map(avgMins));
  return state.suppliers.map((s) => {
    const available = its.filter((i) => can(s, i));
    const missing = its.filter((i) => !can(s, i));
    const rate = onTimeRate(s), mins = avgMins(s);
    const price = available.length ? available.reduce((a, i) => a + cheapest(i) / s.prices[i.id], 0) / available.length : 0;
    const speed = fastest / Math.max(1, mins);
    const availability = its.length ? available.length / its.length : 0;
    const score = Math.round((WEIGHTS.onTime * rate + WEIGHTS.price * price + WEIGHTS.speed * speed + WEIGHTS.availability * availability) * availability * 100);
    const cost = available.reduce((a, i) => a + s.prices[i.id] * Math.max(1, i.par - i.qty), 0);
    return { s, score, rate, price, speed, availability, available, missing, cost, avgMins: mins, km: distanceKm(s), late: lateThisMonth(s) };
  }).sort((a, b) => b.score - a.score);
}
const fmt = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const round = (n: number) => Math.round(n * 100) / 100;

export function log(tool: string, args: any, ok: boolean, summary: string, by: LogEntry['by'] = 'agent') {
  state.log.unshift({ id: ++state.logSeq, at: Date.now(), tool, args, ok, summary, by });
  state.log = state.log.slice(0, 200);
}

// The order a spoken approval or send means: the id if given, else the supplier's, else the only one waiting.
function pickOrder(args: { po_id?: string; supplier?: string } | undefined, waiting: OrderStatus): { o: Order } | { error: string; choices?: string[] } {
  if (args?.po_id) { const o = findOrder(args.po_id); return o ? { o } : { error: `No order ${args.po_id}` }; }
  const sup = args?.supplier ? findSupplier(args.supplier) : undefined;
  if (args?.supplier && !sup) return { error: `Unknown supplier ${args.supplier}` };
  const mine = state.orders.filter((o) => !sup || o.supplier === sup.id);
  const open = mine.filter((o) => o.status === waiting);
  if (open.length === 1) return { o: open[0] };
  if (open.length > 1) return { error: `Several ${waiting} orders: ask which one`, choices: open.map((o) => `${o.id} ${state.suppliers.find((s) => s.id === o.supplier)?.name}`) };
  // Nothing waiting: the latest order for that supplier (already approved or sent is handled by the tool).
  return mine[0] ? { o: mine[0] } : { error: `No ${waiting} order${sup ? ` for ${sup.name}` : ''}. Draft one first.` };
}

// ---------- tools (each one idempotent: repeating a call after an interruption changes nothing) ----------
export const tools = {
  get_stock(args: { item?: string }) {
    const list = args?.item ? [findItem(args.item)].filter(Boolean) as Item[] : state.items;
    const res = { items: list.map((i) => ({ item: i.id, name: i.name, qty: i.qty, unit: i.unit, reorder_level: i.reorder, low: isLow(i) })) };
    log('get_stock', args, true, args?.item ? `${list[0]?.name ?? args.item}: ${list[0]?.qty ?? '?'} ${list[0]?.unit ?? ''}` : `${list.length} items read`);
    commit();
    return res;
  },

  update_stock(args: { updates: { item: string; qty: number; unit?: string }[]; read_back_confirmed: boolean }) {
    const updates = args?.updates || [];
    if (!args?.read_back_confirmed) {
      log('update_stock', args, false, 'Refused: read back the counts and get a "haan" first');
      commit();
      return { ok: false, error: 'Read the counts back to the cook and wait for confirmation, then call again with read_back_confirmed=true.' };
    }
    const done: any[] = [], unknown: string[] = [];
    for (const u of updates) {
      const it = findItem(u.item);
      if (!it) { unknown.push(u.item); continue; }
      let q = Number(u.qty);
      if (u.unit && /^g|gram/i.test(u.unit) && it.unit === 'kg') q = q / 1000;
      if (u.unit && /^ml/i.test(u.unit) && it.unit === 'L') q = q / 1000;
      const before = it.qty;
      it.qty = round(Math.max(0, q)); // absolute count, so a repeated call is harmless
      done.push({ item: it.id, name: it.name, before, after: it.qty, unit: it.unit, low: isLow(it) });
    }
    log('update_stock', args, unknown.length === 0, done.map((x) => `${x.name.split(' ')[0]} ${x.before}→${x.after}${x.unit}`).join(', ') + (unknown.length ? ` · unknown: ${unknown.join(', ')}` : ''));
    commit();
    return { ok: true, updated: done, unknown_items: unknown, now_low: done.filter((x) => x.low).map((x) => x.name) };
  },

  get_low_stock() {
    const low = state.items.filter(isLow).map((i) => ({ item: i.id, name: i.name, qty: i.qty, unit: i.unit, reorder_level: i.reorder, suggested_order: round(i.par - i.qty) }));
    log('get_low_stock', {}, true, low.length ? low.map((l) => l.name.split(' ')[0]).join(', ') : 'Nothing low');
    commit();
    return { low_items: low };
  },

  compare_suppliers(args: { items: string[] }) {
    const its = (args?.items || []).map(findItem).filter(Boolean) as Item[];
    const out = scorecards(its).map((c) => ({
      supplier: c.s.id, name: c.s.name, score: c.score, covers_all: c.missing.length === 0,
      missing_or_out_today: c.missing.map((i) => i.name),
      rates: Object.fromEntries(c.available.map((i) => [i.name, `₹${c.s.prices[i.id]}/${i.unit}`])),
      estimated_total: fmt(c.cost), price_vs_cheapest: `${Math.round(c.price * 100)}%`,
      availability: `${c.available.length} of ${its.length} items available today`,
      avg_delivery_minutes: c.avgMins, distance_km: c.km,
      on_time: `${Math.round(c.rate * 10)} of last 10`, late_this_month: c.late,
    }));
    log('compare_suppliers', args, true, out.length ? `Best: ${out[0].name.split(' ')[0]} (score ${out[0].score})` : 'No items');
    commit();
    return { ranking: out, recommended: out[0]?.supplier, rule: WEIGHTS_TEXT };
  },

  draft_purchase_order(args: { supplier: string; items: { item: string; qty: number }[]; reason?: string }) {
    const s = findSupplier(args?.supplier || '');
    if (!s) { log('draft_purchase_order', args, false, `Unknown supplier ${args?.supplier}`); commit(); return { ok: false, error: 'Unknown supplier. Use sharma, gupta or patil.' }; }
    const lines: Line[] = [];
    const skipped: string[] = [];
    for (const x of args.items || []) {
      const it = findItem(x.item);
      if (!it || s.prices[it.id] == null) { skipped.push(x.item); continue; }
      lines.push({ item: it.id, name: it.name, qty: round(Number(x.qty) || Math.max(1, it.par - it.qty)), unit: it.unit, rate: s.prices[it.id] });
    }
    if (!lines.length) { log('draft_purchase_order', args, false, `${s.name} stocks none of these`); commit(); return { ok: false, error: `${s.name} does not stock: ${skipped.join(', ')}` }; }
    const sig = s.id + '|' + lines.map((l) => `${l.item}:${l.qty}`).sort().join(',');
    const dup = state.orders.find((o) => o.status === 'pending' && o.supplier + '|' + o.lines.map((l) => `${l.item}:${l.qty}`).sort().join(',') === sig);
    if (dup) { log('draft_purchase_order', args, true, `${dup.id} already drafted (no duplicate)`); commit(); return { ok: true, po_id: dup.id, status: dup.status, note: 'Same draft already exists; nothing new created.' }; }
    const o: Order = { id: `PO-${++state.seq}`, supplier: s.id, lines, total: lines.reduce((a, l) => a + l.qty * l.rate, 0), status: 'pending', createdAt: Date.now(), reason: args.reason };
    state.orders.unshift(o);
    log('draft_purchase_order', args, true, `${o.id} → ${s.name.split(' ')[0]}, ${fmt(o.total)}, awaiting approval`);
    commit();
    return { ok: true, po_id: o.id, supplier: s.name, total: fmt(o.total), lines: lines.map((l) => `${l.name} ${l.qty}${l.unit} @ ₹${l.rate}`), skipped, status: 'pending', next: 'Waiting for the owner to approve. Do not place it until approved.' };
  },

  approve_order(args: { po_id?: string; supplier?: string; spoken_by_owner: string }, by: LogEntry['by'] = 'agent') {
    const pick = pickOrder(args, 'pending');
    if ('error' in pick) { log('approve_order', args, false, pick.error, by); commit(); return { ok: false, ...pick }; }
    const o = pick.o;
    if (o.status !== 'pending') { log('approve_order', args, true, `${o.id} already ${o.status}`, by); commit(); return { ok: true, po_id: o.id, status: o.status }; }
    o.status = 'approved'; o.approvedAt = Date.now(); o.approvedBy = by === 'manager' ? 'Owner (approval panel)' : `Owner by voice: "${args.spoken_by_owner || 'haan'}"`;
    log('approve_order', args, true, `${o.id} approved — ${o.approvedBy}`, by);
    commit();
    return { ok: true, po_id: o.id, status: 'approved' };
  },

  reject_order(args: { po_id: string }, by: LogEntry['by'] = 'manager') {
    const o = findOrder(args?.po_id);
    if (!o || o.status !== 'pending') return { ok: false };
    o.status = 'rejected';
    log('reject_order', args, true, `${o.id} rejected`, by);
    commit();
    return { ok: true };
  },

  place_order(args: { po_id?: string; supplier?: string }, by: LogEntry['by'] = 'agent') {
    const pick = pickOrder(args, 'approved');
    if ('error' in pick) { log('place_order', args, false, pick.error, by); commit(); return { ok: false, ...pick }; }
    const o = pick.o;
    if (o.status === 'placed' || o.status === 'delivered') { log('place_order', args, true, `${o.id} was already sent — not sent twice`, by); commit(); return { ok: true, po_id: o.id, status: o.status, note: 'Already sent earlier; not sent again.' }; }
    if (o.status !== 'approved') {
      log('place_order', args, false, `BLOCKED ${o.id}: needs owner approval`, by); commit();
      return { ok: false, error: 'Refused: this order is not approved. Ask the owner to approve on the manager panel or say "haan, bhej do".' };
    }
    const s = state.suppliers.find((x) => x.id === o.supplier)!;
    o.message = orderText(o, s);
    o.status = 'placed'; o.placedAt = Date.now();
    log('place_order', args, true, `${o.id} sent to supplier (${s.owner})`, by);
    commit();
    return { ok: true, po_id: o.id, status: 'placed', sent_to: `${s.owner} (${s.name})` };
  },

  mark_delivered(args: { po_id: string; on_time: boolean }, by: LogEntry['by'] = 'agent') {
    const o = findOrder(args?.po_id);
    if (!o) { log('mark_delivered', args, false, `No order ${args?.po_id}`, by); commit(); return { ok: false, error: 'No such order' }; }
    const s = state.suppliers.find((x) => x.id === o.supplier)!;
    if (o.status === 'delivered') { log('mark_delivered', args, true, `${o.id} already marked`, by); commit(); return { ok: true, po_id: o.id, note: 'Already recorded.' }; }
    if (o.status !== 'placed') { log('mark_delivered', args, false, `${o.id} was never sent`, by); commit(); return { ok: false, error: `Order is ${o.status}, not placed.` }; }
    const before = onTimeRate(s);
    o.status = 'delivered'; o.deliveredAt = Date.now(); o.onTime = !!args.on_time;
    s.history.push({ po: o.id, date: new Date().toISOString().slice(0, 10), onTime: !!args.on_time, mins: Math.round(avgMins(s) + (args.on_time ? -2 : 55)) });
    for (const l of o.lines) { const it = state.items.find((i) => i.id === l.item); if (it) it.qty = round(it.qty + l.qty); }
    log('mark_delivered', args, true, `${o.id} ${args.on_time ? 'on time' : 'LATE'} · ${s.name.split(' ')[0]} ${Math.round(before * 10)}/10 → ${Math.round(onTimeRate(s) * 10)}/10 · stock added`, by);
    commit();
    return { ok: true, supplier: s.name, on_time_before: `${Math.round(before * 10)}/10`, on_time_now: `${Math.round(onTimeRate(s) * 10)}/10`, stock_added: o.lines.map((l) => `${l.name} +${l.qty}${l.unit}`) };
  },

  log_wastage(args: { items: { item: string; qty: number; unit?: string; reason?: string }[]; read_back_confirmed: boolean }) {
    if (!args?.read_back_confirmed) {
      log('log_wastage', args, false, 'Refused: read the wastage back and get a "haan" first'); commit();
      return { ok: false, error: 'Read the wasted items back to the cook and wait for a yes, then call again with read_back_confirmed=true.' };
    }
    const waste = (state.waste ??= []);
    const done: any[] = [], unknown: string[] = [];
    for (const w of args.items || []) {
      const it = findItem(w.item);
      if (!it) { unknown.push(w.item); continue; }
      let q = Number(w.qty) || 0;
      if (w.unit && /^g|gram/i.test(w.unit) && it.unit === 'kg') q = q / 1000;
      if (w.unit && /^ml/i.test(w.unit) && it.unit === 'L') q = q / 1000;
      q = round(Math.min(q, it.qty));
      const reason = (w.reason || 'not given').trim();
      // A repeat of the same entry within two minutes is the agent retrying after an interruption, not new waste.
      const dup = waste.find((x) => x.item === it.id && x.qty === q && x.reason === reason && Date.now() - x.at < 120_000);
      if (dup) { done.push({ name: it.name, qty: q, unit: it.unit, note: 'already logged' }); continue; }
      const rate = Math.min(...state.suppliers.map((s) => s.prices[it.id]).filter((n) => n != null));
      const cost = Math.round((Number.isFinite(rate) ? rate : 0) * q);
      it.qty = round(Math.max(0, it.qty - q));
      waste.unshift({ at: Date.now(), item: it.id, name: it.name, qty: q, unit: it.unit, reason, cost });
      done.push({ name: it.name, qty: q, unit: it.unit, reason, cost: fmt(cost), stock_now: it.qty, low: isLow(it) });
    }
    state.waste = waste.slice(0, 300);
    log('log_wastage', args, unknown.length === 0, done.map((x) => `${x.name.split(' ')[0]} −${x.qty}${x.unit}${x.cost ? ` (${x.cost})` : ''}${x.reason ? `, ${x.reason}` : ''}`).join(' · ') + (unknown.length ? ` · unknown: ${unknown.join(', ')}` : ''));
    commit();
    return { ok: true, logged: done, unknown_items: unknown, now_low: done.filter((x) => x.low).map((x) => x.name) };
  },

  receive_goods(args: { po_id?: string; supplier?: string; received?: { item: string; qty: number }[]; on_time?: boolean }, by: LogEntry['by'] = 'agent') {
    const sup = args?.supplier ? findSupplier(args.supplier) : undefined;
    const o = args?.po_id ? findOrder(args.po_id) : state.orders.find((x) => x.status === 'placed' && (!sup || x.supplier === sup.id));
    if (!o) { log('receive_goods', args, false, `No sent order${sup ? ` from ${sup.name.split(' ')[0]}` : ''} to receive`, by); commit(); return { ok: false, error: 'No sent order found for that supplier. Orders must be approved and sent before goods can be received.' }; }
    const s = state.suppliers.find((x) => x.id === o.supplier)!;
    if (o.status === 'delivered') { log('receive_goods', args, true, `${o.id} already received`, by); commit(); return { ok: true, po_id: o.id, note: 'Already received earlier; nothing changed.' }; }
    if (o.status !== 'placed') { log('receive_goods', args, false, `${o.id} was never sent`, by); commit(); return { ok: false, error: `Order is ${o.status}, not sent.` }; }
    const said = new Map<string, number>();
    for (const r of args.received || []) { const it = findItem(r.item); if (it) said.set(it.id, round(Number(r.qty) || 0)); }
    // Items the cook did not mention arrived in full.
    o.received = o.lines.map((l) => ({ item: l.item, name: l.name, ordered: l.qty, got: said.has(l.item) ? said.get(l.item)! : l.qty, unit: l.unit }));
    for (const r of o.received) { const it = state.items.find((i) => i.id === r.item); if (it) it.qty = round(it.qty + r.got); }
    const before = onTimeRate(s);
    o.status = 'delivered'; o.deliveredAt = Date.now();
    if (typeof args.on_time === 'boolean') {
      o.onTime = args.on_time;
      s.history.push({ po: o.id, date: new Date().toISOString().slice(0, 10), onTime: args.on_time, mins: Math.round(avgMins(s) + (args.on_time ? -2 : 55)) });
    }
    const short = o.received.filter((r) => r.got < r.ordered).map((r) => ({ name: r.name, ordered: r.ordered, got: r.got, unit: r.unit, missing: round(r.ordered - r.got) }));
    const extra = o.received.filter((r) => r.got > r.ordered).map((r) => ({ name: r.name, ordered: r.ordered, got: r.got, unit: r.unit }));
    const owed = short.reduce((a, x) => a + x.missing * (o.lines.find((l) => l.name === x.name)?.rate || 0), 0);
    log('receive_goods', args, true, `${o.id} received from ${s.name.split(' ')[0]}` + (short.length ? ` · SHORT: ${short.map((x) => `${x.name.split(' ')[0]} ${x.got}/${x.ordered}${x.unit}`).join(', ')}` : ' · all items in full') + (typeof args.on_time === 'boolean' ? ` · ${args.on_time ? 'on time' : 'LATE'} ${Math.round(before * 10)}/10 → ${Math.round(onTimeRate(s) * 10)}/10` : ''), by);
    commit();
    return { ok: true, po_id: o.id, supplier: s.name, short_items: short, extra_items: extra, pay_less_by: short.length ? fmt(owed) : undefined,
      on_time_now: typeof args.on_time === 'boolean' ? `${Math.round(onTimeRate(s) * 10)}/10` : undefined, stock_added: o.received.map((r) => `${r.name} +${r.got}${r.unit}`) };
  },

  daily_summary() {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const t0 = start.getTime();
    const today = (t?: number) => (t || 0) >= t0;
    const waste = (state.waste || []).filter((w) => today(w.at));
    const wasteCost = waste.reduce((a, w) => a + w.cost, 0);
    const counts = state.log.filter((l) => l.tool === 'update_stock' && l.ok && today(l.at)).length;
    const drafted = state.orders.filter((o) => today(o.createdAt));
    const approved = state.orders.filter((o) => today(o.approvedAt));
    const delivered = state.orders.filter((o) => today(o.deliveredAt));
    const late = delivered.filter((o) => o.onTime === false).map((o) => state.suppliers.find((s) => s.id === o.supplier)?.name);
    const shortDel = delivered.filter((o) => o.received?.some((r) => r.got < r.ordered)).map((o) => ({ po_id: o.id, supplier: state.suppliers.find((s) => s.id === o.supplier)?.name, short: o.received!.filter((r) => r.got < r.ordered).map((r) => `${r.name} ${r.got}/${r.ordered}${r.unit}`) }));
    const res = {
      date: start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      stock_counts_saved: counts,
      wastage: { total: fmt(wasteCost), items: waste.map((w) => `${w.name} ${w.qty}${w.unit} (${w.reason}, ${fmt(w.cost)})`) },
      orders: { drafted: drafted.length, approved: approved.length, approved_spend: fmt(approved.reduce((a, o) => a + o.total, 0)), delivered: delivered.length,
        awaiting_approval: state.orders.filter((o) => o.status === 'pending').length },
      late_deliveries: late, short_deliveries: shortDel,
      low_now: state.items.filter(isLow).map((i) => `${i.name} ${i.qty}${i.unit}`),
    };
    log('daily_summary', {}, true, `Today: ${res.orders.approved} approved (${res.orders.approved_spend}), wastage ${res.wastage.total}, ${late.length} late, ${res.low_now.length} low`);
    commit();
    return res;
  },

  list_orders() {
    const res = state.orders.slice(0, 8).map((o) => ({ po_id: o.id, supplier: o.supplier, status: o.status, total: fmt(o.total) }));
    log('list_orders', {}, true, `${res.length} orders`);
    commit();
    return { orders: res };
  },
};

// Every tool goes through the role guard first (signed-in cafés: staff can't approve, send or receive).
for (const name of Object.keys(tools) as (keyof typeof tools)[]) {
  const run = tools[name] as (...a: any[]) => any;
  (tools as any)[name] = (...a: any[]) => {
    const why = guard(name);
    if (why) { log(name, a[0], false, why, a[1] || 'agent'); commit(); return { ok: false, error: why }; }
    return run(...a);
  };
}

export function orderText(o: Order, s: Supplier) {
  const first = s.owner.split(' ')[1] || s.owner;
  return `Namaste ${first} ji,\n${CAFE} se order *${o.id}*:\n` +
    o.lines.map((l) => `• ${l.name.split(' (')[0]} — ${l.qty} ${l.unit} @ ₹${l.rate}`).join('\n') +
    `\n*Total: ${fmt(o.total)}*\nKal subah 9 baje tak delivery chahiye. Please confirm.`;
}
export { fmt };
