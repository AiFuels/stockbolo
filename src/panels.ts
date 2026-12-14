// The station books' contents: orders, suppliers (map + scorecard), actions and activity. Each renders
// into its element if that book is open, and does nothing otherwise. Leaflet (the map fallback when
// Google Maps is unavailable) loads only when it is needed.
import type * as Leaflet from 'leaflet';
import { esc } from '../shared/text';
import { getState, onTimeRate, lateThisMonth, fmt, distanceKm, avgMins, scorecards, WEIGHTS, findItem, isLow, type Item, type State, type Order, type Supplier } from './store';
import { convo } from './convo';
import { labelFor, toolCards, VOICE_TOOLS } from './domain/tools';
import { maybe, patchKeyed, setHtml } from './ui/dom';
import { ICON, TOOL_ICON } from './ui/icons';
import { GMAPS_KEY, renderGoogleMap, onGoogleMapFail, placed, cafePin } from './gmap';

const time = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

const STEPS: [Order['status'], string][] = [['pending', 'Drafted'], ['approved', 'Approved'], ['placed', 'Sent'], ['delivered', 'Delivered']];
// Approvals shows only orders waiting for a yes; Orders shows every order and where it stands.
export function renderOrders(s: State, opts: { onlyPending?: boolean; canApprove?: boolean } = {}) {
  const el = maybe('tab-orders');
  if (!el) return;
  const canApprove = opts.canApprove !== false;
  s = { ...s, orders: opts.onlyPending ? s.orders.filter((o) => o.status === 'pending') : s.orders };
  if (!s.orders.length) { el.innerHTML = `<div class="blank"><div class="ic">${ICON.check}</div><b>${opts.onlyPending ? 'Nothing to approve' : 'No orders yet'}</b><p>When stock runs low, StockBolo drafts an order here. Nothing goes to a supplier until you approve.</p></div>`; return; }
  el.querySelector('.blank')?.remove();
  const rows = s.orders.map((o) => {
    const sup = s.suppliers.find((x) => x.id === o.supplier)!;
    const idx = STEPS.findIndex(([k]) => k === o.status);
    const html = `<article class="order ${esc(o.status)}" data-id="${esc(o.id)}">
      <header><div><span class="po">${esc(o.id)}</span><h3>${esc(sup.name)}</h3><small>${esc(sup.owner)} · on time ${Math.round(onTimeRate(sup) * 10)}/10</small></div><div class="total">${fmt(o.total)}</div></header>
      ${o.status === 'rejected' ? '<div class="rej">Rejected by owner</div>' : `<ol class="steps">${STEPS.map(([k, l], i) => `<li class="${i <= idx ? 'done' : ''} ${i === idx ? 'cur' : ''}">${l}</li>`).join('')}</ol>`}
      <ul class="lines">${o.lines.map((l) => `<li><span>${esc(l.name)}</span><span>${esc(l.qty)} ${esc(l.unit)} × ₹${esc(l.rate)}</span><b>${fmt(l.qty * l.rate)}</b></li>`).join('')}</ul>
      ${o.reason ? `<p class="why">“${esc(o.reason)}”</p>` : ''}
      ${o.status === 'pending' ? (canApprove ? `<div class="gate"><span>Needs your approval</span><div><button class="no" data-act="reject">Reject</button><button class="yes" data-act="approve">Approve & send</button></div></div>` : '<div class="gate"><span>Waiting for a manager or the owner to approve</span></div>') : ''}
      ${o.approvedBy && o.status !== 'pending' ? `<div class="by">${ICON.check} ${esc(o.approvedBy)} · ${time(o.approvedAt!)}</div>` : ''}
      ${o.message ? `<div class="wa"><div class="wa-h"><span class="wa-av">${esc(sup.owner[0])}</span><div><b>Message preview (not sent)</b><small>To ${esc(sup.owner)} · ${esc(sup.phone)}</small></div></div><div class="wa-body"><div class="bubble">${waFormat(o.message)}<span class="meta">${time(o.placedAt!).slice(0, 5)}</span></div></div></div>` : ''}
      ${o.status === 'placed' && canApprove ? `<div class="deliv"><span>Delivery arrived?</span><div><button class="late" data-act="late">Late</button><button class="ontime" data-act="ontime">On time</button></div></div>` : ''}
      ${o.status === 'delivered' ? `<div class="done-note ${o.onTime ? 'ok' : 'bad'}">${o.onTime ? 'Delivered on time' : 'Delivered late'} · punctuality record updated</div>` : ''}
    </article>`;
    return { key: o.id, html };
  });
  // Patch instead of re-rendering: only cards whose content changed are replaced, so nothing flickers.
  patchKeyed(el, rows, undefined, true);
}
const waFormat = (t: string) => esc(t).replace(/\*(.+?)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

type L = typeof Leaflet;
let leaflet: Promise<L> | undefined;
// Leaflet and its CSS (about 145 kB) download only for the fallback map, never with the books.
const loadLeaflet = () => (leaflet ??= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([m]) => (m.default ?? m) as L));
let map: Leaflet.Map | undefined;
let mapEl: HTMLElement | undefined;
const pins: Record<string, Leaflet.Marker> = {};
let useGoogle = !!GMAPS_KEY;
// Any Google Maps failure (bad key, blocked domain, network) swaps in the Leaflet map.
onGoogleMapFail((e) => {
  console.warn(e.message, '- using OpenStreetMap');
  useGoogle = false;
  const old = maybe('map');
  if (old) { const fresh = old.cloneNode(false) as HTMLElement; fresh.classList.remove('gmap'); old.replaceWith(fresh); }
  resetMap();
  renderMap(getState());
});
const pinClass = (sp: Supplier) => { const r = onTimeRate(sp); return r >= 0.85 ? 'ok' : r >= 0.7 ? 'mid' : 'bad'; };
function renderMap(s: State) {
  const el = maybe('map');
  if (!el) return;
  if (useGoogle) {
    renderGoogleMap(el, s).catch(() => {}); // failures go to onGoogleMapFail
    return;
  }
  loadLeaflet().then((L) => { if (el.isConnected) drawLeaflet(L, el, getState()); }).catch((e) => console.warn('map unavailable', e));
}
function drawLeaflet(L: L, el: HTMLElement, s: State) {
  const pinIcon = (cls: string, label: string) => L.divIcon({ className: '', html: `<div class="pin ${cls}"><span>${label}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] });
  const here = cafePin();
  const sups = placed(s.suppliers);
  if (!map || mapEl !== el) {
    map?.remove(); for (const k in pins) delete pins[k];
    mapEl = el;
    map = L.map(el, { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
    if (here) {
      L.marker([here.lat, here.lng], { icon: pinIcon('cafe', ICON.cafe), title: here.label }).addTo(map).bindTooltip(esc(here.label), { direction: 'top', offset: [0, -28] });
      for (const sp of sups) {
        L.polyline([[here.lat, here.lng], [sp.lat, sp.lng]], { color: '#1f1a13', weight: 2, opacity: .35, dashArray: '4 6' }).addTo(map)
          .bindTooltip(`${distanceKm(sp)} km · ~${avgMins(sp)} min`, { permanent: true, direction: 'center', className: 'dist' });
      }
    }
    const points = [...(here ? [[here.lat, here.lng] as [number, number]] : []), ...sups.map((x) => [x.lat, x.lng] as [number, number])];
    if (points.length) map.fitBounds(L.latLngBounds(points).pad(0.18));
    else map.setView([20.6, 78.9], 4); // India, until the café or a supplier has a position
  }
  for (const sp of sups) {
    const icon = pinIcon(pinClass(sp), esc(sp.name[0] || '?'));
    const title = `${sp.name} · on time ${Math.round(onTimeRate(sp) * 10)}/10`;
    if (pins[sp.id]) pins[sp.id].setIcon(icon);
    else pins[sp.id] = L.marker([sp.lat, sp.lng], { icon, title }).addTo(map).bindTooltip(esc(title), { direction: 'top', offset: [0, -28] });
  }
  map.invalidateSize();
}

function renderScorecard(s: State) {
  const box = maybe('scorecard');
  if (!box) return;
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
  setHtml(box, `<div class="sc-h"><b>Supplier scorecard</b><span>for ${esc(label)}: ${esc(its.slice(0, 4).map((i) => i.name.split(' (')[0]).join(', '))}${its.length > 4 ? ` +${its.length - 4}` : ''}</span></div>
    <table><thead><tr><th><span class="sr-only">Measure</span></th>${sup.map((c) => `<th class="${c === cards[0] ? 'win' : ''}">${esc(c.s.name.split(' ')[0])}${c === cards[0] ? '<i>pick</i>' : ''}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(([n, w, f, txt]) => `<tr><td>${n}<small>${w}</small></td>${sup.map((c) => `<td class="${f(c) >= best(f) - 1e-9 ? 'best' : ''}"><div class="cell">${txt(c)}</div><div class="bar"><span style="width:${Math.round(f(c) * 100)}%"></span></div></td>`).join('')}</tr>`).join('')}
    <tr class="total"><td>Score</td>${sup.map((c) => `<td class="${c === cards[0] ? 'best' : ''}"><b>${c.score}</b></td>`).join('')}</tr>
    </tbody></table>`);
}

export function renderSuppliers(s: State) {
  const list = maybe('supList');
  if (!list) return;
  renderScorecard(s);
  const ranked = [...s.suppliers].sort((a, b) => onTimeRate(b) - onTimeRate(a));
  setHtml(list, ranked.map((sp) => {
    const r = onTimeRate(sp); const last = sp.history.slice(-10);
    const sample = ['paneer', 'doodh', 'tamatar'].map((k) => sp.prices[k] ? `<span>${k} ₹${esc(sp.prices[k])}</span>` : `<span class="na">${k} —</span>`).join('');
    return `<article class="sup" id="sup-${esc(sp.id)}">
      <header><div><h3>${esc(sp.name)}</h3><small>${esc(sp.owner)} · ${esc(sp.area)}</small></div>
      <div class="ring" style="--p:${r * 100}"><b>${Math.round(r * 10)}<small>/10</small></b></div></header>
      <div class="dots">${last.map((h) => `<i class="${h.onTime ? 'ok' : 'bad'}" title="${esc(h.date)}${h.po ? ' · ' + esc(h.po) : ''}: ${h.onTime ? 'on time' : 'late'}"></i>`).join('')}<span>last 10 deliveries</span></div>
      <div class="facts"><span class="km">${distanceKm(sp)} km · avg ${avgMins(sp)} min</span>${sp.outToday.length ? `<span class="bad">Out today: ${sp.outToday.map((x) => esc(getState().items.find((i) => i.id === x)?.name.split(' (')[0])).join(', ')}</span>` : ''}<span class="${lateThisMonth(sp) ? 'bad' : 'ok'}">${lateThisMonth(sp)} late this month</span>${sample}</div>
    </article>`;
  }).join(''));
  renderMap(s);
}

let lastLogId = 0;
export function renderLog(s: State) {
  const box = maybe('tab-log');
  if (!box) return;
  // Actions and the conversation, newest first.
  const rows = [
    ...s.log.map((l) => ({ at: l.at, html: `<div class="le ${l.ok ? '' : 'err'} ${l.id > lastLogId ? 'new' : ''}"><time>${time(l.at)}</time><div><b class="le-n">${esc(actionName(l.tool))}</b>${l.by !== 'agent' ? `<em>${esc(l.by)}</em>` : ''}<p>${esc(l.summary)}</p></div></div>` })),
    ...convo.filter((c) => c.text.trim()).map((c) => ({ at: c.at, html: `<div class="le said ${c.who}"><time>${time(c.at)}</time><div><b class="le-n">${c.who === 'you' ? 'You said' : 'StockBolo said'}</b><p>${esc(c.text)}</p></div></div>` })),
  ].sort((a, b) => b.at - a.at);
  setHtml(box, rows.length ? rows.map((r) => r.html).join('')
    : `<div class="blank"><div class="ic">⌁</div><b>Nothing yet</b><p>Everything StockBolo does shows up here as it happens.</p></div>`);
  lastLogId = s.log[0]?.id || 0;
}

// The Actions book reads the tool registry (src/domain/tools.ts): one card per voice tool.
const TOOLS = toolCards().filter((t) => VOICE_TOOLS.includes(t.name));
export const actionName = labelFor;
const lastCounts: Record<string, number> = {};
export function renderTools(s: State) {
  const box = maybe('tab-tools');
  if (!box) return;
  const counts: Record<string, number> = {}, blocked: Record<string, number> = {}, last: Record<string, number> = {};
  for (const l of s.log) { if (l.by !== 'agent') continue; counts[l.tool] = (counts[l.tool] || 0) + 1; if (!l.ok) blocked[l.tool] = (blocked[l.tool] || 0) + 1; last[l.tool] = Math.max(last[l.tool] || 0, l.at); }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  setHtml(box, `<p class="lead"><b>${TOOLS.length} things</b> StockBolo can do on its own · <b>${total}</b> done this session. Changes are read back first; sending needs the owner’s yes.</p>
    <div class="tgrid">${TOOLS.map(({ name: n, label: name, blurb: what, kind, rule: guard }) => `<div class="tool ${kind} ${(counts[n] || 0) > (lastCounts[n] ?? (counts[n] || 0)) ? 'hit' : ''}">
      <div class="t-top"><span class="t-ic">${TOOL_ICON[n] || ICON.list}</span><span class="t-kind">${kind === 'read' ? 'Looks up' : kind === 'write' ? 'Changes' : 'Needs owner'}</span><b class="t-n">${counts[n] || 0}<small>×</small></b></div>
      <b class="t-name">${name}</b><p>${what}</p>${guard ? `<small class="t-guard">${guard}</small>` : ''}
      ${last[n] ? `<small class="t-last">Last at ${time(last[n])}${blocked[n] ? ` · <em>${blocked[n]} refused</em>` : ''}</small>` : ''}</div>`).join('')}</div>`);
  for (const { name: n } of TOOLS) lastCounts[n] = counts[n] || 0;
}


// The map element is recreated each time the Suppliers book opens.
export function resetMap() { map?.remove(); map = undefined; mapEl = undefined; for (const k in pins) delete pins[k]; }
