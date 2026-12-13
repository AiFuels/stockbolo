// The station books' contents that came from the voice screen: orders, suppliers (map + scorecard),
// actions and activity. Each renders into its element if that book is open, and does nothing otherwise.
import { getState, onTimeRate, lateThisMonth, fmt, distanceKm, CAFE_POS, avgMins, scorecards, WEIGHTS, findItem, isLow, type Item, type State, type Order } from './store';
import { convo } from './convo';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { GMAPS_KEY, renderGoogleMap, onGoogleMapFail } from './gmap';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const time = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

const STEPS: [Order['status'], string][] = [['pending', 'Drafted'], ['approved', 'Approved'], ['placed', 'Sent'], ['delivered', 'Delivered']];
// Approvals shows only orders waiting for a yes; Orders shows every order and where it stands.
export function renderOrders(s: State, opts: { onlyPending?: boolean; canApprove?: boolean } = {}) {
  const el = $('tab-orders');
  if (!el) return;
  const canApprove = opts.canApprove !== false;
  s = { ...s, orders: opts.onlyPending ? s.orders.filter((o) => o.status === 'pending') : s.orders };
  if (!s.orders.length) { el.innerHTML = `<div class="blank"><div class="ic">${ICON.check}</div><b>${opts.onlyPending ? 'Nothing to approve' : 'No orders yet'}</b><p>When stock runs low, StockBolo drafts an order here. Nothing goes to a supplier until you approve.</p></div>`; return; }
  el.querySelector('.blank')?.remove();
  const html = s.orders.map((o) => {
    const sup = s.suppliers.find((x) => x.id === o.supplier)!;
    const idx = STEPS.findIndex(([k]) => k === o.status);
    return `<article class="order ${o.status}" data-id="${o.id}">
      <header><div><span class="po">${o.id}</span><h3>${esc(sup.name)}</h3><small>${esc(sup.owner)} · on time ${Math.round(onTimeRate(sup) * 10)}/10</small></div><div class="total">${fmt(o.total)}</div></header>
      ${o.status === 'rejected' ? '<div class="rej">Rejected by owner</div>' : `<ol class="steps">${STEPS.map(([k, l], i) => `<li class="${i <= idx ? 'done' : ''} ${i === idx ? 'cur' : ''}">${l}</li>`).join('')}</ol>`}
      <ul class="lines">${o.lines.map((l) => `<li><span>${esc(l.name)}</span><span>${l.qty} ${l.unit} × ₹${l.rate}</span><b>${fmt(l.qty * l.rate)}</b></li>`).join('')}</ul>
      ${o.reason ? `<p class="why">“${esc(o.reason)}”</p>` : ''}
      ${o.status === 'pending' ? (canApprove ? `<div class="gate"><span>Needs your approval</span><div><button class="no" data-act="reject">Reject</button><button class="yes" data-act="approve">Approve & send</button></div></div>` : '<div class="gate"><span>Waiting for a manager or the owner to approve</span></div>') : ''}
      ${o.approvedBy && o.status !== 'pending' ? `<div class="by">${ICON.check} ${esc(o.approvedBy)} · ${time(o.approvedAt!)}</div>` : ''}
      ${o.message ? `<div class="wa"><div class="wa-h"><span class="wa-av">${esc(sup.owner[0])}</span><div><b>Message preview (not sent)</b><small>To ${esc(sup.owner)} · ${esc(sup.phone)}</small></div></div><div class="wa-body"><div class="bubble">${waFormat(o.message)}<span class="meta">${time(o.placedAt!).slice(0, 5)}</span></div></div></div>` : ''}
      ${o.status === 'placed' && canApprove ? `<div class="deliv"><span>Delivery arrived?</span><div><button class="late" data-act="late">Late</button><button class="ontime" data-act="ontime">On time</button></div></div>` : ''}
      ${o.status === 'delivered' ? `<div class="done-note ${o.onTime ? 'ok' : 'bad'}">${o.onTime ? 'Delivered on time' : 'Delivered late'} · punctuality record updated</div>` : ''}
    </article>`;
  });
  // Patch instead of re-rendering: only cards whose content changed are replaced, so nothing flickers.
  const want = new Set(s.orders.map((o) => o.id));
  el.querySelectorAll('article.order').forEach((a) => { if (!want.has((a as HTMLElement).dataset.id!)) a.remove(); });
  s.orders.forEach((o, k) => {
    const cur = el.querySelector(`article.order[data-id="${o.id}"]`) as HTMLElement | null;
    if (cur && orderHtml.get(o.id) === html[k]) { if (el.children[k] !== cur) el.insertBefore(cur, el.children[k] || null); return; }
    const t = document.createElement('template'); t.innerHTML = html[k].trim();
    const node = t.content.firstElementChild as HTMLElement;
    if (!cur) node.classList.add('new');
    if (cur) cur.replaceWith(node); else el.insertBefore(node, el.children[k] || null);
    orderHtml.set(o.id, html[k]);
  });
}
export const orderHtml = new Map<string, string>();
const waFormat = (t: string) => esc(t).replace(/\*(.+?)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

let map: L.Map | undefined;
const pins: Record<string, L.Marker> = {};
const pinIcon = (cls: string, label: string) => L.divIcon({ className: '', html: `<div class="pin ${cls}"><span>${label}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] });
let useGoogle = !!GMAPS_KEY;
// Any Google Maps failure (bad key, blocked domain, network) swaps in the Leaflet map.
onGoogleMapFail((e) => {
  console.warn(e.message, '- using OpenStreetMap');
  useGoogle = false;
  const old = $('map'); const fresh = old.cloneNode(false) as HTMLElement; fresh.classList.remove('gmap'); old.replaceWith(fresh);
  map = undefined; for (const k in pins) delete pins[k];
  renderMap(getState());
});
function renderMap(s: State) {
  if (!$('map')) return;
  if (useGoogle) {
    renderGoogleMap($('map'), s).catch(() => {}); // failures go to onGoogleMapFail
    return;
  }
  if (!map) {
    map = L.map('map', { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
    L.marker([CAFE_POS.lat, CAFE_POS.lng], { icon: pinIcon('cafe', ICON.cafe) }).addTo(map).bindTooltip('Kesar Café (you)', { direction: 'top', offset: [0, -28] });
    for (const sp of s.suppliers) {
      L.polyline([[CAFE_POS.lat, CAFE_POS.lng], [sp.lat, sp.lng]], { color: '#1f1a13', weight: 2, opacity: .35, dashArray: '4 6' }).addTo(map)
        .bindTooltip(`${distanceKm(sp)} km · ~${avgMins(sp)} min`, { permanent: true, direction: 'center', className: 'dist' });
    }
    map.fitBounds(L.latLngBounds([[CAFE_POS.lat, CAFE_POS.lng], ...s.suppliers.map((x) => [x.lat, x.lng] as [number, number])]).pad(0.18));
  }
  for (const sp of s.suppliers) {
    const r = onTimeRate(sp); const cls = r >= 0.85 ? 'ok' : r >= 0.7 ? 'mid' : 'bad';
    const icon = pinIcon(cls, sp.name[0]);
    if (pins[sp.id]) pins[sp.id].setIcon(icon);
    else pins[sp.id] = L.marker([sp.lat, sp.lng], { icon }).addTo(map).bindTooltip(`${sp.name} · on time ${Math.round(r * 10)}/10`, { direction: 'top', offset: [0, -28] });
  }
}

function renderScorecard(s: State) {
  if (!$('scorecard')) return;
  const lastCmp = s.log.find((l) => l.tool === 'compare_suppliers');
  let its = (lastCmp?.args?.items || []).map((x: string) => findItem(x)).filter(Boolean) as Item[];
  let label = 'last comparison';
  if (!its.length) { its = s.items.filter(isLow); label = 'items low now'; }
  if (!its.length) { its = s.items; label = 'all items'; }
  const cards = scorecards(its);
  const sup = [...cards].sort((a, b) => a.s.name.localeCompare(b.s.name));
  type Row = [string, string, (c: typeof cards[number]) => number, (c: typeof cards[number]) => string];
  const rows: Row[] = [
    ['On time', `${WEIGHTS.onTime * 100}%`, (c) => c.rate, (c) => `${Math.round(c.rate * 10)}/10${c.late ? ` <em>${c.late} late</em>` : ''}`],
    ['Price', `${WEIGHTS.price * 100}%`, (c) => c.price, (c) => c.available.length ? (c.price > 0.999 ? 'cheapest' : `+${Math.round((1 / c.price - 1) * 100)}%`) : '—'],
    ['Delivery time', `${WEIGHTS.speed * 100}%`, (c) => c.speed, (c) => `${c.avgMins} min <span class="sub">${c.km} km</span>`],
    ['Available today', `${WEIGHTS.availability * 100}%`, (c) => c.availability, (c) => `${c.available.length}/${its.length}`],
  ];
  const best = (f: Row[2]) => Math.max(...cards.map(f));
  $('scorecard').innerHTML = `<div class="sc-h"><b>Supplier scorecard</b><span>for ${esc(label)}: ${esc(its.slice(0, 4).map((i) => i.name.split(' (')[0]).join(', '))}${its.length > 4 ? ` +${its.length - 4}` : ''}</span></div>
    <table><thead><tr><th></th>${sup.map((c) => `<th class="${c === cards[0] ? 'win' : ''}">${esc(c.s.name.split(' ')[0])}${c === cards[0] ? '<i>pick</i>' : ''}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(([n, w, f, txt]) => `<tr><td>${n}<small>${w}</small></td>${sup.map((c) => `<td class="${f(c) >= best(f) - 1e-9 ? 'best' : ''}"><div class="cell">${txt(c)}</div><div class="bar"><span style="width:${Math.round(f(c) * 100)}%"></span></div></td>`).join('')}</tr>`).join('')}
    <tr class="total"><td>Score</td>${sup.map((c) => `<td class="${c === cards[0] ? 'best' : ''}"><b>${c.score}</b></td>`).join('')}</tr>
    </tbody></table>`;
}

export function renderSuppliers(s: State) {
  if (!$('supList')) return;
  renderScorecard(s);
  const ranked = [...s.suppliers].sort((a, b) => onTimeRate(b) - onTimeRate(a));
  $('supList').innerHTML = ranked.map((sp) => {
    const r = onTimeRate(sp); const last = sp.history.slice(-10);
    const sample = ['paneer', 'doodh', 'tamatar'].map((k) => sp.prices[k] ? `<span>${k} ₹${sp.prices[k]}</span>` : `<span class="na">${k} —</span>`).join('');
    return `<article class="sup" id="sup-${sp.id}">
      <header><div><h3>${esc(sp.name)}</h3><small>${esc(sp.owner)} · ${esc(sp.area)}</small></div>
      <div class="ring" style="--p:${r * 100}"><b>${Math.round(r * 10)}<small>/10</small></b></div></header>
      <div class="dots">${last.map((h) => `<i class="${h.onTime ? 'ok' : 'bad'}" title="${h.date}${h.po ? ' · ' + h.po : ''}: ${h.onTime ? 'on time' : 'late'}"></i>`).join('')}<span>last 10 deliveries</span></div>
      <div class="facts"><span class="km">${distanceKm(sp)} km · avg ${avgMins(sp)} min</span>${sp.outToday.length ? `<span class="bad">Out today: ${sp.outToday.map((x) => getState().items.find((i) => i.id === x)?.name.split(' (')[0]).join(', ')}</span>` : ''}<span class="${lateThisMonth(sp) ? 'bad' : 'ok'}">${lateThisMonth(sp)} late this month</span>${sample}</div>
    </article>`;
  }).join('');
  renderMap(s); map?.invalidateSize();
}

let lastLogId = 0;
export function renderLog(s: State) {
  if (!$('tab-log')) return;
  // Actions and the conversation, newest first.
  const rows = [
    ...s.log.map((l) => ({ at: l.at, html: `<div class="le ${l.ok ? '' : 'err'} ${l.id > lastLogId ? 'new' : ''}"><time>${time(l.at)}</time><div><b class="le-n">${esc(actionName(l.tool))}</b>${l.by !== 'agent' ? `<em>${l.by}</em>` : ''}<p>${esc(l.summary)}</p></div></div>` })),
    ...convo.filter((c) => c.text.trim()).map((c) => ({ at: c.at, html: `<div class="le said ${c.who}"><time>${time(c.at)}</time><div><b class="le-n">${c.who === 'you' ? 'You said' : 'StockBolo said'}</b><p>${esc(c.text)}</p></div></div>` })),
  ].sort((a, b) => b.at - a.at);
  $('tab-log').innerHTML = rows.length ? rows.map((r) => r.html).join('')
    : `<div class="blank"><div class="ic">⌁</div><b>Nothing yet</b><p>Everything StockBolo does shows up here as it happens.</p></div>`;
  lastLogId = s.log[0]?.id || 0;
}

// Small line icons (stroke uses currentColor), used instead of emoji.
const svg = (d: string) => `<svg class="icn" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICON: Record<string, string> = {
  box: svg('<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>'),
  pen: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  alert: svg('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>'),
  scale: svg('<path d="M12 3v18M5 21h14M4 8h16"/><path d="M4 8l-2.5 6a3 3 0 0 0 5 0zM20 8l-2.5 6a3 3 0 0 0 5 0z"/>'),
  doc: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h6M9 16h6M14 3v5h5"/>'),
  check: svg('<path d="M4 12.5 9.5 18 20 6"/>'),
  send: svg('<path d="M3 11.5 21 3l-8.5 18-2-7.5z"/>'),
  truck: svg('<path d="M2 6h11v10H2zM13 10h4l4 4v2h-8z"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  inbox: svg('<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/>'),
  chart: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  list: svg('<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'),
  cafe: svg('<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/>'),
};
const TOOLS: [string, string, string, string, 'read' | 'write' | 'gate', string][] = [
  ['get_stock', ICON.box, 'Check stock', 'Looks up any item by its name, in any language', 'read', ''],
  ['update_stock', ICON.pen, 'Update stock', 'Saves the count you just said', 'write', 'Reads it back to you first'],
  ['get_low_stock', ICON.alert, 'Find what’s running low', 'Anything at or below its reorder level', 'read', ''],
  ['compare_suppliers', ICON.scale, 'Pick a supplier', 'Ranks suppliers on punctuality, price, delivery time and stock', 'read', ''],
  ['draft_purchase_order', ICON.doc, 'Draft an order', 'Prepares an order for one supplier', 'write', 'Waits for the owner'],
  ['approve_order', ICON.check, 'Approve an order', 'Records the owner’s yes, in their own words', 'gate', 'Only on a clear yes'],
  ['place_order', ICON.send, 'Send an order', 'Sends the approved order to the supplier', 'gate', 'Never without approval, never twice'],
  ['mark_delivered', ICON.truck, 'Log a delivery', 'Marks it on time or late and updates the supplier’s score', 'write', ''],
  ['log_wastage', ICON.trash, 'Log wastage', 'Takes spoiled or spilled stock off and records why and what it cost', 'write', 'Reads it back to you first'],
  ['receive_goods', ICON.inbox, 'Receive goods', 'Adds what actually arrived and flags anything short', 'write', ''],
  ['daily_summary', ICON.chart, 'Daily summary', 'Spend, wastage, late or short deliveries and what’s low today', 'read', ''],
  ['list_orders', ICON.list, 'Show orders', 'Recent orders and where each one stands', 'read', ''],
];
const ACTION_NAME: Record<string, string> = Object.fromEntries(TOOLS.map((t) => [t[0], t[2]]));
export const actionName = (tool: string) => ACTION_NAME[tool] || tool.replace(/_/g, ' ');
const lastCounts: Record<string, number> = {};
export function renderTools(s: State) {
  if (!$('tab-tools')) return;
  const counts: Record<string, number> = {}, blocked: Record<string, number> = {}, last: Record<string, number> = {};
  for (const l of s.log) { if (l.by !== 'agent') continue; counts[l.tool] = (counts[l.tool] || 0) + 1; if (!l.ok) blocked[l.tool] = (blocked[l.tool] || 0) + 1; last[l.tool] = Math.max(last[l.tool] || 0, l.at); }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  $('tab-tools').innerHTML = `<p class="lead"><b>${TOOLS.length} things</b> StockBolo can do on its own · <b>${total}</b> done this session. Changes are read back first; sending needs the owner’s yes.</p>
    <div class="tgrid">${TOOLS.map(([n, ic, name, what, kind, guard]) => `<div class="tool ${kind} ${(counts[n] || 0) > (lastCounts[n] ?? (counts[n] || 0)) ? 'hit' : ''}">
      <div class="t-top"><span class="t-ic">${ic}</span><span class="t-kind">${kind === 'read' ? 'Looks up' : kind === 'write' ? 'Changes' : 'Needs owner'}</span><b class="t-n">${counts[n] || 0}<small>×</small></b></div>
      <b class="t-name">${name}</b><p>${what}</p>${guard ? `<small class="t-guard">${guard}</small>` : ''}
      ${last[n] ? `<small class="t-last">Last at ${time(last[n])}${blocked[n] ? ` · <em>${blocked[n]} refused</em>` : ''}</small>` : ''}</div>`).join('')}</div>`;
  for (const [n] of TOOLS) lastCounts[n] = counts[n] || 0;
}


// The map element is recreated each time the Suppliers book opens.
export function resetMap() { map?.remove(); map = undefined; for (const k in pins) delete pins[k]; }
export function renderBooks(s: State, opts: { canApprove: boolean }) {
  const pendingOnly = document.querySelector('dialog.ledger')?.getAttribute('data-book') === 'approvals';
  renderOrders(s, { onlyPending: pendingOnly, canApprove: opts.canApprove }); renderSuppliers(s); renderTools(s); renderLog(s);
}
