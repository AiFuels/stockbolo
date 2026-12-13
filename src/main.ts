import { getState, subscribe, resetDemo, tools, isLow, onTimeRate, lateThisMonth, fmt, distanceKm, etaMin, CAFE_POS, type State, type Order } from './store';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Mic, Speaker, KitchenNoise } from './audio';
import { Agent } from './live';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const time = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

const mic = new Mic();
let speaker: Speaker | undefined;
const noise = new KitchenNoise();

// ---------------- transcript ----------------
const tEl = $('transcript');
let cur: { who: 'cook' | 'agent'; el: HTMLElement } | null = null;
function say(who: 'cook' | 'agent', text: string) {
  tEl.querySelector('.empty')?.remove();
  if (!cur || cur.who !== who) {
    const el = document.createElement('div');
    el.className = `msg ${who}`;
    el.innerHTML = `<span class="who">${who === 'cook' ? 'Cook' : 'Bhandar'}</span><p></p>`;
    tEl.appendChild(el);
    cur = { who, el };
  }
  const p = cur.el.querySelector('p')!;
  p.textContent = (p.textContent + text).replace(/\s+/g, ' ').replace(/^\s/, '');
  tEl.scrollTop = tEl.scrollHeight;
}
function sysNote(text: string, kind = '') {
  tEl.querySelector('.empty')?.remove();
  const el = document.createElement('div'); el.className = `sys ${kind}`; el.textContent = text; tEl.appendChild(el);
  cur = null; tEl.scrollTop = tEl.scrollHeight;
}

// ---------------- status + latency ----------------
let releasedAt = 0, waitingFirstAudio = false;
function setStatus(s: string, detail?: string) {
  const el = $('status'); el.className = `pill ${s}`;
  el.querySelector('span')!.textContent = s === 'live' ? `Live · ${shortModel(detail)}` : s === 'connecting' ? (detail || 'Connecting…') : s === 'error' ? 'Error' : 'Offline';
  el.title = detail || '';
  if (s === 'error') { toast(detail || 'Connection error', 'bad'); setPtt('idle'); }
  if (s === 'live') setPtt('ready');
  if (s === 'offline') setPtt('idle');
}
const shortModel = (m?: string) => (m || '').replace(/^models\//, '').replace(/-preview(-\d\d-\d{4})?/, '').replace('gemini-live-', 'Gemini Live ').replace('-flash-native-audio', ' Flash').replace(/^gemini-(\d[\d.]*)-live/, 'Gemini $1 Live').replace(/^gemini-/, 'Gemini ');
function setLatency(ms: number) {
  const el = $('latency'); el.querySelector('span')!.textContent = `${ms} ms to first word`;
  el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  el.classList.toggle('slow', ms > 1500);
}

// ---------------- agent ----------------
const agent = new Agent({
  status: setStatus,
  inText: (t) => say('cook', t),
  outText: (t) => say('agent', t),
  audio: (b) => {
    if (waitingFirstAudio) { waitingFirstAudio = false; setLatency(Math.round(performance.now() - releasedAt)); }
    speaker?.play(b);
  },
  interrupted: () => { speaker?.stop(); },
  turnDone: () => { cur = null; },
  toolEvent: (name, args, result) => {
    if (name === 'draft_purchase_order' && result?.ok) switchTab('orders');
    if (name === 'place_order' && result?.ok) switchTab('orders');
    if (name === 'mark_delivered' && result?.ok) switchTab('suppliers');
    if (name === 'place_order' && !result?.ok) toast('Order blocked: needs the owner\'s approval', 'bad');
  },
});

// ---------------- push to talk ----------------
const ptt = $('ptt'); const pttLabel = $('pttLabel'); const hint = $('hint');
let talking = false;
function setPtt(s: 'idle' | 'connecting' | 'ready' | 'talking') {
  ptt.dataset.state = s;
  pttLabel.textContent = { idle: 'Start shift', connecting: 'Connecting…', ready: 'Hold to talk', talking: 'Listening…' }[s];
  hint.textContent = { idle: 'Tap to start the shift', connecting: 'Opening Gemini Live…', ready: 'Hold to talk · release to send', talking: 'Release when done' }[s];
}
async function startShift() {
  setPtt('connecting');
  try {
    speaker = speaker || new Speaker();
    speaker.ctx.resume();
    await mic.init();
    mic.onChunk = (b) => agent.audio(b);
    await agent.connect();
    sysNote('Shift started · Gemini Live connected');
  } catch (e: any) {
    setPtt('idle');
    if (String(e?.name) === 'NotAllowedError') toast('Microphone permission is needed', 'bad');
  }
}
function down() {
  if (!agent.connected) { if (ptt.dataset.state === 'idle') startShift(); return; }
  if (talking) return;
  talking = true;
  if (speaker?.speaking) { speaker.stop(); sysNote('↯ interrupted', 'cut'); }
  cur = null;
  mic.ctx?.resume();
  agent.startTalking();
  mic.live = true;
  setPtt('talking');
}
function up() {
  if (!talking) return;
  talking = false;
  setTimeout(() => { mic.live = false; agent.stopTalking(); releasedAt = performance.now(); waitingFirstAudio = true; }, 180); // keep the tail of the last word
  setPtt('ready');
}
ptt.addEventListener('pointerdown', (e) => { e.preventDefault(); ptt.setPointerCapture(e.pointerId); down(); });
ptt.addEventListener('pointerup', up);
ptt.addEventListener('pointercancel', up);
window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); down(); } });
window.addEventListener('keyup', (e) => { if (e.code === 'Space') { e.preventDefault(); up(); } });

// ---------------- waveform ----------------
const cv = $<HTMLCanvasElement>('wave'); const g = cv.getContext('2d')!;
const micBuf = new Uint8Array(512), spkBuf = new Uint8Array(512);
let smooth = new Array(72).fill(0);
function draw() {
  const r = cv.getBoundingClientRect(); const dpr = devicePixelRatio || 1;
  if (cv.width !== r.width * dpr) { cv.width = r.width * dpr; cv.height = r.height * dpr; }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height);
  const cx = r.width / 2, cy = r.height / 2, base = Math.min(cx, cy) * 0.62;
  const src = talking && mic.analyser ? (mic.analyser.getByteTimeDomainData(micBuf), micBuf) : speaker?.speaking ? (speaker.analyser.getByteTimeDomainData(spkBuf), spkBuf) : null;
  const color = talking ? '224,138,0' : '18,160,102';
  const n = smooth.length;
  for (let i = 0; i < n; i++) {
    let v = 0;
    if (src) { const seg = Math.floor(src.length / n); for (let k = 0; k < seg; k++) v = Math.max(v, Math.abs(src[i * seg + k] - 128) / 128); }
    smooth[i] = smooth[i] * 0.72 + Math.min(1, v * 2.6) * 0.28;
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const len = 4 + smooth[i] * base * 0.55 + (agent.connected ? 2 + Math.sin(performance.now() / 600 + i / 3) * 1.5 : 0);
    g.strokeStyle = `rgba(${color},${0.25 + smooth[i] * 0.75})`; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx + Math.cos(a) * base, cy + Math.sin(a) * base); g.lineTo(cx + Math.cos(a) * (base + len), cy + Math.sin(a) * (base + len)); g.stroke();
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

// ---------------- rendering ----------------
const prevQty = new Map<string, number>();
function renderStock(s: State) {
  const low = s.items.filter(isLow).length;
  $('stockMeta').innerHTML = `${s.items.length} items · <b class="${low ? 'bad' : ''}">${low} low</b>`;
  const list = $('stockList');
  if (!list.children.length) {
    list.innerHTML = s.items.map((i) => `
      <div class="row" id="row-${i.id}">
        <div class="pic"><img src="/items/${i.id}.png" alt="" loading="lazy"></div>
        <div class="nm"><b>${esc(i.name)}</b><small>${esc(i.hi)}</small></div>
        <div class="meter"><div class="fill"></div><div class="tick" style="left:${(i.reorder / i.par) * 100}%"></div></div>
        <div class="qty"><span class="n"></span><small>${esc(i.unit)}</small></div>
        <div class="chip"></div>
      </div>`).join('');
  }
  for (const i of s.items) {
    const row = $(`row-${i.id}`); if (!row) continue;
    const before = prevQty.get(i.id);
    const pct = Math.min(100, (i.qty / i.par) * 100);
    (row.querySelector('.fill') as HTMLElement).style.width = pct + '%';
    row.classList.toggle('low', isLow(i)); row.classList.toggle('zero', i.qty === 0);
    row.querySelector('.chip')!.textContent = i.qty === 0 ? 'Out' : isLow(i) ? 'Low' : 'OK';
    const n = row.querySelector('.n') as HTMLElement;
    if (before === undefined) n.textContent = String(i.qty);
    else if (before !== i.qty) {
      countUp(n, before, i.qty);
      row.classList.remove('flash', 'up', 'down'); void row.offsetWidth; row.classList.add('flash', i.qty > before ? 'up' : 'down');
      row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    prevQty.set(i.id, i.qty);
  }
  $('ticker').innerHTML = s.log.slice(0, 3).map(logLine).join('') || '<div class="tick-empty">Tool calls appear here as the agent works</div>';
}
function countUp(el: HTMLElement, a: number, b: number) {
  const t0 = performance.now(), dur = 700;
  const step = (t: number) => { const k = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - k, 3); const v = a + (b - a) * e; el.textContent = String(k < 1 ? Math.round(v * 10) / 10 : b); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
const logLine = (l: State['log'][number]) => `<div class="ll ${l.ok ? '' : 'err'}"><time>${time(l.at)}</time><code>${esc(l.tool)}</code><span>${esc(l.summary)}</span>${l.by !== 'agent' ? `<em>${l.by}</em>` : ''}</div>`;

const STEPS: [Order['status'], string][] = [['pending', 'Drafted'], ['approved', 'Approved'], ['placed', 'Sent'], ['delivered', 'Delivered']];
function renderOrders(s: State) {
  const pending = s.orders.filter((o) => o.status === 'pending').length;
  $('pendingCount').textContent = pending ? String(pending) : '';
  const el = $('tab-orders');
  if (!s.orders.length) { el.innerHTML = `<div class="blank"><div class="ic">✓</div><b>No orders yet</b><p>When stock runs low, Bhandar drafts an order here. Nothing goes to a supplier until you approve.</p></div>`; return; }
  el.innerHTML = s.orders.map((o) => {
    const sup = s.suppliers.find((x) => x.id === o.supplier)!;
    const idx = STEPS.findIndex(([k]) => k === o.status);
    return `<article class="order ${o.status}" data-id="${o.id}">
      <header><div><span class="po">${o.id}</span><h3>${esc(sup.name)}</h3><small>${esc(sup.owner)} · on time ${Math.round(onTimeRate(sup) * 10)}/10</small></div><div class="total">${fmt(o.total)}</div></header>
      ${o.status === 'rejected' ? '<div class="rej">Rejected by owner</div>' : `<ol class="steps">${STEPS.map(([k, l], i) => `<li class="${i <= idx ? 'done' : ''} ${i === idx ? 'cur' : ''}">${l}</li>`).join('')}</ol>`}
      <ul class="lines">${o.lines.map((l) => `<li><span>${esc(l.name)}</span><span>${l.qty} ${l.unit} × ₹${l.rate}</span><b>${fmt(l.qty * l.rate)}</b></li>`).join('')}</ul>
      ${o.reason ? `<p class="why">“${esc(o.reason)}”</p>` : ''}
      ${o.status === 'pending' ? `<div class="gate"><span>Needs your approval</span><div><button class="no" data-act="reject">Reject</button><button class="yes" data-act="approve">Approve & send on WhatsApp</button></div></div>` : ''}
      ${o.approvedBy && o.status !== 'pending' ? `<div class="by">✓ ${esc(o.approvedBy)} · ${time(o.approvedAt!)}</div>` : ''}
      ${o.message ? `<div class="wa"><div class="wa-h"><span class="wa-av">${esc(sup.owner[0])}</span><div><b>${esc(sup.owner)}</b><small>WhatsApp · ${esc(sup.phone)}</small></div></div><div class="wa-body"><div class="bubble">${waFormat(o.message)}<span class="meta">${time(o.placedAt!).slice(0, 5)} <i class="ticks ${o.status === 'delivered' ? 'read' : ''}">✓✓</i></span></div></div></div>` : ''}
      ${o.status === 'placed' ? `<div class="deliv"><span>Delivery arrived?</span><div><button class="late" data-act="late">Late</button><button class="ontime" data-act="ontime">On time</button></div></div>` : ''}
      ${o.status === 'delivered' ? `<div class="done-note ${o.onTime ? 'ok' : 'bad'}">${o.onTime ? 'Delivered on time' : 'Delivered late'} · punctuality record updated</div>` : ''}
    </article>`;
  }).join('');
}
const waFormat = (t: string) => esc(t).replace(/\*(.+?)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

let map: L.Map | undefined;
const pins: Record<string, L.Marker> = {};
const pinIcon = (cls: string, label: string) => L.divIcon({ className: '', html: `<div class="pin ${cls}"><span>${label}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] });
function renderMap(s: State) {
  if (!map) {
    map = L.map('map', { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
    L.marker([CAFE_POS.lat, CAFE_POS.lng], { icon: pinIcon('cafe', '☕') }).addTo(map).bindTooltip('Kesar Café (you)', { direction: 'top', offset: [0, -28] });
    for (const sp of s.suppliers) {
      L.polyline([[CAFE_POS.lat, CAFE_POS.lng], [sp.lat, sp.lng]], { color: '#1f1a13', weight: 2, opacity: .35, dashArray: '4 6' }).addTo(map)
        .bindTooltip(`${distanceKm(sp)} km · ~${etaMin(sp)} min`, { permanent: true, direction: 'center', className: 'dist' });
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

function renderSuppliers(s: State) {
  const ranked = [...s.suppliers].sort((a, b) => onTimeRate(b) - onTimeRate(a));
  $('supList').innerHTML = ranked.map((sp) => {
    const r = onTimeRate(sp); const last = sp.history.slice(-10);
    const sample = ['paneer', 'doodh', 'tamatar'].map((k) => sp.prices[k] ? `<span>${k} ₹${sp.prices[k]}</span>` : `<span class="na">${k} —</span>`).join('');
    return `<article class="sup" id="sup-${sp.id}">
      <header><div><h3>${esc(sp.name)}</h3><small>${esc(sp.owner)} · ${esc(sp.area)}</small></div>
      <div class="ring" style="--p:${r * 100}"><b>${Math.round(r * 10)}<small>/10</small></b></div></header>
      <div class="dots">${last.map((h) => `<i class="${h.onTime ? 'ok' : 'bad'}" title="${h.date}${h.po ? ' · ' + h.po : ''}: ${h.onTime ? 'on time' : 'late'}"></i>`).join('')}<span>last 10 deliveries</span></div>
      <div class="facts"><span class="km">${distanceKm(sp)} km · ~${etaMin(sp)} min</span><span class="${lateThisMonth(sp) ? 'bad' : 'ok'}">${lateThisMonth(sp)} late this month</span>${sample}</div>
    </article>`;
  }).join('');
  if ($('tab-suppliers').classList.contains('on')) { renderMap(s); map?.invalidateSize(); }
}

let lastLogId = 0;
function renderLog(s: State) {
  $('tab-log').innerHTML = s.log.length ? s.log.map((l) => `<div class="le ${l.ok ? '' : 'err'} ${l.id > lastLogId ? 'new' : ''}"><time>${time(l.at)}</time><div><code>${esc(l.tool)}</code>${l.by !== 'agent' ? `<em>${l.by}</em>` : ''}<p>${esc(l.summary)}</p>${Object.keys(l.args || {}).length ? `<pre>${esc(JSON.stringify(l.args))}</pre>` : ''}</div></div>`).join('')
    : `<div class="blank"><div class="ic">⌁</div><b>No tool calls yet</b><p>Every function Gemini calls is logged here with a timestamp.</p></div>`;
  lastLogId = s.log[0]?.id || 0;
}

function render(s: State) { renderStock(s); renderOrders(s); renderSuppliers(s); renderLog(s); }
subscribe(render);
render(getState());

// ---------------- manager actions ----------------
$('tab-orders').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button[data-act]') as HTMLElement | null; if (!b) return;
  const id = (b.closest('.order') as HTMLElement).dataset.id!;
  const act = b.dataset.act;
  const sup = () => getState().suppliers.find((x) => x.id === getState().orders.find((o) => o.id === id)?.supplier);
  if (act === 'approve') {
    tools.approve_order({ po_id: id, spoken_by_owner: '' }, 'manager');
    tools.place_order({ po_id: id }, 'manager');
    toast(`${id} approved · sent to ${sup()?.owner} on WhatsApp`, 'good');
    if (agent.connected) agent.note(`[Manager panel] Owner approved ${id} and it was sent on WhatsApp to ${sup()?.owner}.`);
  } else if (act === 'reject') {
    tools.reject_order({ po_id: id }, 'manager');
    if (agent.connected) agent.note(`[Manager panel] Owner rejected ${id}.`);
  } else if (act === 'ontime' || act === 'late') {
    const r: any = tools.mark_delivered({ po_id: id, on_time: act === 'ontime' }, 'manager');
    toast(`${sup()?.name.split(' ')[0]} on-time record: ${r.on_time_before} → ${r.on_time_now}`, act === 'ontime' ? 'good' : 'bad');
    if (agent.connected) agent.note(`[Manager panel] ${id} delivered ${act === 'ontime' ? 'on time' : 'late'}. ${sup()?.name} on-time record now ${r.on_time_now}.`);
    setTimeout(() => switchTab('suppliers'), 900);
  }
});

// ---------------- tabs, noise, reset, toast ----------------
function switchTab(t: string) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.tab === t));
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x.id === `tab-${t}`));
  if (t === 'suppliers') requestAnimationFrame(() => { renderMap(getState()); map!.invalidateSize(); });
}
$('tabs').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b) switchTab(b.dataset.tab!); });
$('noise').addEventListener('click', () => {
  const b = $('noise'); const on = b.getAttribute('aria-pressed') !== 'true';
  b.setAttribute('aria-pressed', String(on)); on ? noise.start() : noise.stop();
  document.body.classList.toggle('noisy', on);
});
$('reset').addEventListener('click', () => { if (confirm('Reset stock, orders and supplier records to the starting demo data?')) { prevQty.clear(); $('stockList').innerHTML = ''; resetDemo(); tEl.innerHTML = ''; cur = null; sysNote('Demo kitchen reset'); } });
let toastT = 0;
function toast(msg: string, kind = '') {
  const t = $('toast'); t.textContent = msg; t.className = `toast show ${kind}`;
  clearTimeout(toastT); toastT = window.setTimeout(() => t.classList.remove('show'), 3200);
}
setPtt('idle');
(window as any).bhandar = { tools, getState, agent };
