// Kitchen state: stock, suppliers, purchase orders. Kept in localStorage so every visitor gets
// their own demo kitchen, and synced across tabs (kitchen tablet + manager phone) with BroadcastChannel.

export type Item = { id: string; name: string; hi: string; unit: string; qty: number; reorder: number; par: number; aliases: string[] };
export type Delivery = { po?: string; date: string; onTime: boolean };
export type Supplier = { id: string; name: string; owner: string; phone: string; area: string; lat: number; lng: number; prices: Record<string, number>; history: Delivery[] };
export type Line = { item: string; name: string; qty: number; unit: string; rate: number };
export type OrderStatus = 'pending' | 'approved' | 'placed' | 'delivered' | 'rejected';
export type Order = {
  id: string; supplier: string; lines: Line[]; total: number; status: OrderStatus; createdAt: number;
  reason?: string; approvedBy?: string; approvedAt?: number; placedAt?: number; message?: string;
  deliveredAt?: number; onTime?: boolean;
};
export type LogEntry = { id: number; at: number; tool: string; args: any; ok: boolean; summary: string; by: 'agent' | 'manager' | 'system' };
export type State = { items: Item[]; suppliers: Supplier[]; orders: Order[]; log: LogEntry[]; seq: number; logSeq: number; version: number };

const KEY = 'bhandar-state-v4';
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
const hist = (pattern: string) => pattern.split('').map((c, i) => ({ date: d((pattern.length - i) * 6 - 2), onTime: c === '1' }));

function seed(): State {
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
      history: hist('1101111111') },
    { id: 'gupta', name: 'Gupta Wholesale Mart', owner: 'Anil Gupta', phone: '+91 98500 77xxx', area: 'Market Yard, Pune', lat: 18.4867, lng: 73.8636,
      prices: { ghee: 590, paneer: 320, doodh: 55, dahi: 84, butter: 495, cream: 199, atta: 39, maida: 37, chawal: 82, cheeni: 43, tel: 158, tamatar: 30, pyaaz: 28, aloo: 25, adrak: 120, mirchi: 70 },
      history: hist('1101101100') },
    { id: 'patil', name: 'Patil Fresh Mandi', owner: 'Sunita Patil', phone: '+91 97640 12xxx', area: 'Hadapsar Mandi, Pune', lat: 18.5018, lng: 73.9260,
      prices: { tamatar: 28, pyaaz: 27, aloo: 24, adrak: 110, mirchi: 60 },
      history: hist('1011111111') },
  ];
  return { items, suppliers, orders: [], log: [], seq: 1000, logSeq: 0, version: 0 };
}

let state: State = load();
const listeners = new Set<(s: State) => void>();
const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bhandar') : null;
chan?.addEventListener('message', () => { state = load(); listeners.forEach((l) => l(state)); });

function load(): State {
  try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch {}
  return seed();
}
function commit() {
  state.version++;
  localStorage.setItem(KEY, JSON.stringify(state));
  chan?.postMessage(state.version);
  listeners.forEach((l) => l(state));
}
export const getState = () => state;
export const subscribe = (fn: (s: State) => void) => { listeners.add(fn); return () => listeners.delete(fn); };
export function resetDemo() { state = seed(); commit(); }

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
const fmt = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const round = (n: number) => Math.round(n * 100) / 100;

export function log(tool: string, args: any, ok: boolean, summary: string, by: LogEntry['by'] = 'agent') {
  state.log.unshift({ id: ++state.logSeq, at: Date.now(), tool, args, ok, summary, by });
  state.log = state.log.slice(0, 200);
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
    const rows = state.suppliers.map((s) => {
      const covered = its.filter((i) => s.prices[i.id] != null);
      const cost = covered.reduce((a, i) => a + s.prices[i.id] * Math.max(0, i.par - i.qty), 0);
      return { s, covered, cost };
    });
    const best = (id: string) => Math.min(...state.suppliers.filter((x) => x.prices[id] != null).map((x) => x.prices[id]));
    const out = rows.map(({ s, covered, cost }) => {
      const rate = onTimeRate(s);
      const coverage = its.length ? covered.length / its.length : 0;
      // price score: how close this supplier is to the cheapest rate, averaged over the items it stocks (1 = cheapest everywhere)
      const priceScore = covered.length ? covered.reduce((a, i) => a + best(i.id) / s.prices[i.id], 0) / covered.length : 0;
      const score = Math.round((0.6 * rate + 0.4 * priceScore) * coverage * 100);
      return {
        supplier: s.id, name: s.name, covers_all: covered.length === its.length,
        missing: its.filter((i) => !covered.includes(i)).map((i) => i.name),
        rates: Object.fromEntries(covered.map((i) => [i.name, `₹${s.prices[i.id]}/${i.unit}`])),
        estimated_total: fmt(cost), distance_km: distanceKm(s), typical_delivery_minutes: etaMin(s), on_time: `${Math.round(rate * 10)} of last 10`, late_this_month: lateThisMonth(s), score,
      };
    }).sort((a, b) => b.score - a.score);
    log('compare_suppliers', args, true, out.length ? `Best: ${out[0].name.split(' ')[0]} (score ${out[0].score})` : 'No items');
    commit();
    return { ranking: out, recommended: out[0]?.supplier, rule: 'score = 60% on-time record + 40% price, scaled by how many items they stock' };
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

  approve_order(args: { po_id: string; spoken_by_owner: string }, by: LogEntry['by'] = 'agent') {
    const o = findOrder(args?.po_id);
    if (!o) { log('approve_order', args, false, `No order ${args?.po_id}`, by); commit(); return { ok: false, error: 'No such order' }; }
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

  place_order(args: { po_id: string }, by: LogEntry['by'] = 'agent') {
    const o = findOrder(args?.po_id);
    if (!o) { log('place_order', args, false, `No order ${args?.po_id}`, by); commit(); return { ok: false, error: 'No such order' }; }
    if (o.status === 'placed' || o.status === 'delivered') { log('place_order', args, true, `${o.id} was already sent — not sent twice`, by); commit(); return { ok: true, po_id: o.id, status: o.status, note: 'Already sent earlier; not sent again.' }; }
    if (o.status !== 'approved') {
      log('place_order', args, false, `BLOCKED ${o.id}: needs owner approval`, by); commit();
      return { ok: false, error: 'Refused: this order is not approved. Ask the owner to approve on the manager panel or say "haan, bhej do".' };
    }
    const s = state.suppliers.find((x) => x.id === o.supplier)!;
    o.message = whatsappText(o, s);
    o.status = 'placed'; o.placedAt = Date.now();
    log('place_order', args, true, `${o.id} sent on WhatsApp to ${s.owner}`, by);
    commit();
    return { ok: true, po_id: o.id, status: 'placed', sent_to: `${s.owner} (${s.name}) on WhatsApp` };
  },

  mark_delivered(args: { po_id: string; on_time: boolean }, by: LogEntry['by'] = 'agent') {
    const o = findOrder(args?.po_id);
    if (!o) { log('mark_delivered', args, false, `No order ${args?.po_id}`, by); commit(); return { ok: false, error: 'No such order' }; }
    const s = state.suppliers.find((x) => x.id === o.supplier)!;
    if (o.status === 'delivered') { log('mark_delivered', args, true, `${o.id} already marked`, by); commit(); return { ok: true, po_id: o.id, note: 'Already recorded.' }; }
    if (o.status !== 'placed') { log('mark_delivered', args, false, `${o.id} was never sent`, by); commit(); return { ok: false, error: `Order is ${o.status}, not placed.` }; }
    const before = onTimeRate(s);
    o.status = 'delivered'; o.deliveredAt = Date.now(); o.onTime = !!args.on_time;
    s.history.push({ po: o.id, date: new Date().toISOString().slice(0, 10), onTime: !!args.on_time });
    for (const l of o.lines) { const it = state.items.find((i) => i.id === l.item); if (it) it.qty = round(it.qty + l.qty); }
    log('mark_delivered', args, true, `${o.id} ${args.on_time ? 'on time ✓' : 'LATE ✗'} · ${s.name.split(' ')[0]} ${Math.round(before * 10)}/10 → ${Math.round(onTimeRate(s) * 10)}/10 · stock added`, by);
    commit();
    return { ok: true, supplier: s.name, on_time_before: `${Math.round(before * 10)}/10`, on_time_now: `${Math.round(onTimeRate(s) * 10)}/10`, stock_added: o.lines.map((l) => `${l.name} +${l.qty}${l.unit}`) };
  },

  list_orders() {
    const res = state.orders.slice(0, 8).map((o) => ({ po_id: o.id, supplier: o.supplier, status: o.status, total: fmt(o.total) }));
    log('list_orders', {}, true, `${res.length} orders`);
    commit();
    return { orders: res };
  },
};

export function whatsappText(o: Order, s: Supplier) {
  const first = s.owner.split(' ')[1] || s.owner;
  return `Namaste ${first} ji 🙏\n${CAFE} se order *${o.id}*:\n` +
    o.lines.map((l) => `• ${l.name.split(' (')[0]} — ${l.qty} ${l.unit} @ ₹${l.rate}`).join('\n') +
    `\n*Total: ${fmt(o.total)}*\nKal subah 9 baje tak delivery chahiye. Please confirm 👍`;
}
export { fmt };
