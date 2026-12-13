import { getState, subscribe, resetDemo, tools, isLow, onTimeRate, lateThisMonth, fmt, distanceKm, etaMin, CAFE_POS, avgMins, scorecards, WEIGHTS, findItem, type Item, type State, type Order } from './store';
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
    el.innerHTML = `<span class="who">${who === 'cook' ? 'Cook' : 'StockBolo'}</span><p></p>`;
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
  if (s === 'live') applyMode();
  if (s !== 'live') mic.live = false;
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
    if (waitingFirstAudio) { waitingFirstAudio = false; const ms = Math.round(performance.now() - releasedAt); if (ms > 0 && ms < 8000) setLatency(ms); }
    speaker?.play(b);
  },
  interrupted: () => { speaker?.stop(); if (mode === 'auto') sysNote('↯ interrupted', 'cut'); },
  turnDone: () => { cur = null; if (mode === 'auto') waitingFirstAudio = true; setTimeout(refreshCredits, 1500); },
  toolEvent: (name, args, result) => {
    if (name === 'draft_purchase_order' && result?.ok) switchTab('orders');
    if (name === 'place_order' && result?.ok) switchTab('orders');
    if (name === 'mark_delivered' && result?.ok) switchTab('suppliers');
    if (name === 'place_order' && !result?.ok) toast('Order blocked: needs the owner\'s approval', 'bad');
  },
});

// ---------------- talk modes: push-to-talk or always on ----------------
const ptt = $('ptt'); const pttLabel = $('pttLabel'); const hint = $('hint');
let talking = false, muted = false, gatedUntil = 0;
const BARGE_IN = 0.3;
const SILENCE = btoa(String.fromCharCode(...new Uint8Array(3200))); // 100 ms of 16 kHz silence keeps the voice detector's clock running
let mode: 'ptt' | 'auto' = (localStorage.getItem('bhandar-mode') as any) || 'ptt';
type PttState = 'idle' | 'connecting' | 'ready' | 'talking' | 'auto' | 'muted';
function setPtt(st: 'idle' | 'connecting' | 'ready' | 'talking') {
  const s2: PttState = st === 'ready' && mode === 'auto' ? (muted ? 'muted' : 'auto') : st;
  ptt.dataset.state = s2;
  pttLabel.textContent = { idle: 'Tap to start', connecting: 'Connecting…', ready: 'Hold to talk', talking: 'Listening…', auto: 'Listening', muted: 'Muted' }[s2];
  hint.textContent = { idle: 'Tap the mascot to start', connecting: 'Opening Gemini Live…', ready: 'Hold the mascot to talk', talking: 'Release when done', auto: 'Always on · just talk', muted: 'Muted · tap the mascot' }[s2];
  document.querySelector('.keyhint')!.innerHTML = mode === 'auto'
    ? 'Always listening. Tap the mascot to mute.'
    : 'Hold the mascot or <kbd>Space</kbd> and speak.';
}
function applyMode() {
  document.querySelectorAll('#modeSwitch button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.mode === mode));
  mic.live = agent.connected && mode === 'auto' && !muted;
  if (mic.live) waitingFirstAudio = true;
  setPtt(agent.connected ? 'ready' : 'idle');
}
async function startShift() {
  setPtt('connecting');
  try {
    speaker = speaker || new Speaker();
    speaker.ctx.resume();
    await mic.init();
    // Always-on echo gate: while the agent's own voice is coming out of the speaker, only clearly
    // louder, close-up speech gets through (a barge-in); quieter sound is its own echo or the kitchen.
    mic.onChunk = (b, peak) => {
      if (mode === 'auto' && speaker?.echoing && peak < BARGE_IN) { gatedUntil = performance.now() + 250; agent.audio(SILENCE); return; }
      if (mode === 'auto' && performance.now() < gatedUntil && peak < BARGE_IN) { agent.audio(SILENCE); return; }
      agent.audio(b);
    };
    agent.mode = mode;
    await agent.connect();
    sysNote(`Shift started · Gemini Live connected · ${mode === 'auto' ? 'always on' : 'push-to-talk'}`);
    applyMode();
  } catch (e: any) {
    setPtt('idle');
    if (String(e?.name) === 'NotAllowedError') toast('Microphone permission is needed', 'bad');
  }
}
$('modeSwitch').addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return;
  const m = b.dataset.mode as 'ptt' | 'auto'; if (m === mode) return;
  mode = m; localStorage.setItem('bhandar-mode', m); muted = false; talking = false;
  mic.live = false; speaker?.stop();
  applyMode();
  if (agent.connected) { setPtt('connecting'); await agent.setMode(m).catch(() => {}); sysNote(m === 'auto' ? 'Switched to always on' : 'Switched to push-to-talk'); applyMode(); }
});
function down() {
  if (!agent.connected) { if (ptt.dataset.state === 'idle') startShift(); return; }
  if (mode === 'auto') { muted = !muted; mic.live = !muted; setPtt('ready'); return; }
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
ptt.addEventListener('pointerdown', (e) => { e.preventDefault(); if (mode === 'ptt') ptt.setPointerCapture(e.pointerId); down(); });
ptt.addEventListener('pointerup', up);
ptt.addEventListener('pointercancel', up);
window.addEventListener('keydown', (e) => { if (e.code === 'Space' && mode === 'ptt' && !e.repeat && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); down(); } });
window.addEventListener('keyup', (e) => { if (e.code === 'Space' && mode === 'ptt') { e.preventDefault(); up(); } });

// ---------------- waveform ----------------
const cv = $<HTMLCanvasElement>('wave'); const g = cv.getContext('2d')!;
const micBuf = new Uint8Array(512), spkBuf = new Uint8Array(512);
let smooth = new Array(72).fill(0);
function draw() {
  const r = cv.getBoundingClientRect(); const dpr = devicePixelRatio || 1;
  if (cv.width !== r.width * dpr) { cv.width = r.width * dpr; cv.height = r.height * dpr; }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height);
  const cx = r.width / 2, cy = r.height / 2, base = Math.min(cx, cy) * 0.76;
  const micOn = (talking || (mode === 'auto' && mic.live && !speaker?.speaking)) && !!mic.analyser;
  const src = micOn && mic.analyser ? (mic.analyser.getByteTimeDomainData(micBuf), micBuf) : speaker?.speaking ? (speaker.analyser.getByteTimeDomainData(spkBuf), spkBuf) : null;
  const color = micOn ? '224,138,0' : '18,160,102';
  if (micOn && mode === 'auto' && src) { let pk = 0; for (let k = 0; k < src.length; k += 8) pk = Math.max(pk, Math.abs(src[k] - 128)); if (pk > 14) releasedAt = performance.now(); }
  const n = smooth.length;
  for (let i = 0; i < n; i++) {
    let v = 0;
    if (src) { const seg = Math.floor(src.length / n); for (let k = 0; k < seg; k++) v = Math.max(v, Math.abs(src[i * seg + k] - 128) / 128); }
    smooth[i] = smooth[i] * 0.72 + Math.min(1, v * 2.6) * 0.28;
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const len = 2 + smooth[i] * base * 0.28 + (agent.connected ? 2 + Math.sin(performance.now() / 600 + i / 3) * 1.5 : 0);
    g.strokeStyle = `rgba(${color},${0.25 + smooth[i] * 0.75})`; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx + Math.cos(a) * base, cy + Math.sin(a) * base); g.lineTo(cx + Math.cos(a) * (base + len), cy + Math.sin(a) * (base + len)); g.stroke();
  }
  // mascot mouth follows the agent's voice
  let lv = 0; if (speaker?.speaking) { speaker.analyser.getByteTimeDomainData(spkBuf); for (let k = 0; k < spkBuf.length; k += 4) lv = Math.max(lv, Math.abs(spkBuf[k] - 128) / 128); }
  mouthLv = mouthLv * 0.6 + Math.min(1, lv * 3) * 0.4;
  mouthEl.setAttribute('ry', String(3 + mouthLv * 9)); mouthEl.setAttribute('rx', String(8 + mouthLv * 2));
  requestAnimationFrame(draw);
}
const mouthEl = document.getElementById('mouth')!; let mouthLv = 0;
requestAnimationFrame(draw);

// ---------------- rendering ----------------
const prevQty = new Map<string, number>();
// How each item is actually kept in the store room: one icon per pack, filled to how full it is.
const PACKS: Record<string, [number, string]> = {
  paneer: [1, '1 kg block'], doodh: [5, '5 L can'], dahi: [2, '2 kg tub'], butter: [1, '1 kg pack'], ghee: [1, '1 kg tin'],
  cream: [1, '1 L pack'], atta: [10, '10 kg bag'], maida: [5, '5 kg bag'], chawal: [10, '10 kg bag'], tamatar: [5, '5 kg crate'],
  pyaaz: [5, '5 kg sack'], aloo: [5, '5 kg sack'], adrak: [0.5, '½ kg bag'], mirchi: [0.5, '½ kg bag'], tel: [5, '5 L tin'], cheeni: [5, '5 kg bag'],
};
let stockView: 'list' | 'cards' = (localStorage.getItem('bhandar-view') as any) || 'cards';
function applyView() {
  document.querySelectorAll('#viewSwitch button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.view === stockView));
  $('stockList').style.display = stockView === 'list' ? '' : 'none';
  $('stockCards').style.display = stockView === 'cards' ? '' : 'none';
}
$('viewSwitch').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return;
  stockView = b.dataset.view as any; localStorage.setItem('bhandar-view', stockView); applyView();
});
function renderPacks(el: HTMLElement, i: Item) {
  const [size] = PACKS[i.id] || [1, ''];
  const n = Math.min(10, Math.max(1, Math.ceil(Math.max(i.par, i.qty) / size)));
  if (el.children.length !== n) el.innerHTML = Array.from({ length: n }, () => `<span class="slot"><img class="base" src="/items/${i.id}.png" alt=""><img class="full" src="/items/${i.id}.png" alt=""></span>`).join('');
  [...el.children].forEach((sl, k) => {
    const f = Math.max(0, Math.min(1, i.qty / size - k));
    (sl.querySelector('.full') as HTMLElement).style.clipPath = `inset(${Math.round((1 - f) * 100)}% 0 0 0)`;
    sl.classList.toggle('part', f > 0 && f < 1);
  });
}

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
  const cardsEl = $('stockCards');
  if (!cardsEl.children.length) {
    cardsEl.innerHTML = s.items.map((i) => `
      <div class="scard" id="card-${i.id}">
        <div class="sc-top"><img src="/items/${i.id}.png" alt=""><div class="nm"><b>${esc(i.name)}</b><small>${esc(i.hi)}</small></div><div class="chip"></div></div>
        <div class="qty"><span class="n"></span><small>${esc(i.unit)}</small></div>
        <div class="packs"></div>
        <div class="sc-foot"><span>${esc((PACKS[i.id] || [0, ''])[1])} each</span><span>reorder at ${i.reorder} ${esc(i.unit)}</span></div>
      </div>`).join('');
  }
  for (const i of s.items) {
    const card = $(`card-${i.id}`);
    if (card) {
      const before = prevQty.get(i.id);
      card.classList.toggle('low', isLow(i)); card.classList.toggle('zero', i.qty === 0);
      card.querySelector('.chip')!.textContent = i.qty === 0 ? 'Out' : isLow(i) ? 'Low' : 'OK';
      const n = card.querySelector('.n') as HTMLElement;
      if (before === undefined) n.textContent = String(i.qty);
      else if (before !== i.qty) { countUp(n, before, i.qty); card.classList.remove('flash', 'up', 'down'); void card.offsetWidth; card.classList.add('flash', i.qty > before ? 'up' : 'down'); if (stockView === 'cards') card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      renderPacks(card.querySelector('.packs') as HTMLElement, i);
    }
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
      if (stockView === 'list') row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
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
  if (!s.orders.length) { el.innerHTML = `<div class="blank"><div class="ic">✓</div><b>No orders yet</b><p>When stock runs low, StockBolo drafts an order here. Nothing goes to a supplier until you approve.</p></div>`; return; }
  el.querySelector('.blank')?.remove();
  const html = s.orders.map((o) => {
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
const orderHtml = new Map<string, string>();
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

function renderSuppliers(s: State) {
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
  if ($('tab-suppliers').classList.contains('on')) { renderMap(s); map?.invalidateSize(); }
}

let lastLogId = 0;
function renderLog(s: State) {
  $('tab-log').innerHTML = s.log.length ? s.log.map((l) => `<div class="le ${l.ok ? '' : 'err'} ${l.id > lastLogId ? 'new' : ''}"><time>${time(l.at)}</time><div><code>${esc(l.tool)}</code>${l.by !== 'agent' ? `<em>${l.by}</em>` : ''}<p>${esc(l.summary)}</p>${Object.keys(l.args || {}).length ? `<pre>${esc(JSON.stringify(l.args))}</pre>` : ''}</div></div>`).join('')
    : `<div class="blank"><div class="ic">⌁</div><b>No tool calls yet</b><p>Every function Gemini calls is logged here with a timestamp.</p></div>`;
  lastLogId = s.log[0]?.id || 0;
}

const TOOLS: [string, string, string, 'read' | 'write' | 'gate', string][] = [
  ['get_stock', '📦', 'Read stock for any item, in Hindi, Marathi or English names', 'read', 'Read only'],
  ['update_stock', '✍️', 'Save the counted stock', 'write', 'Only after read-back + “haan” · repeat-safe'],
  ['get_low_stock', '⚠️', 'Find what is at or below reorder level', 'read', 'Read only'],
  ['compare_suppliers', '⚖️', 'Rank suppliers on punctuality, price, delivery time and availability', 'read', 'Read only'],
  ['draft_purchase_order', '📝', 'Draft an order for one supplier', 'write', 'Stays pending · no duplicates'],
  ['approve_order', '✅', 'Record the owner’s spoken approval', 'gate', 'Only on the owner’s clear yes · exact words kept'],
  ['place_order', '💬', 'Send the order to the supplier on WhatsApp', 'gate', 'Refused unless approved · never sends twice'],
  ['mark_delivered', '🚚', 'Record a delivery as on time or late', 'write', 'Updates punctuality, delivery time and stock'],
  ['list_orders', '📋', 'Recent orders and their status', 'read', 'Read only'],
];
const lastCounts: Record<string, number> = {};
function renderTools(s: State) {
  const counts: Record<string, number> = {}, blocked: Record<string, number> = {}, last: Record<string, number> = {};
  for (const l of s.log) { if (l.by !== 'agent') continue; counts[l.tool] = (counts[l.tool] || 0) + 1; if (!l.ok) blocked[l.tool] = (blocked[l.tool] || 0) + 1; last[l.tool] = Math.max(last[l.tool] || 0, l.at); }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  $('tab-tools').innerHTML = `<p class="lead"><b>${TOOLS.length} tools</b> Gemini can call by itself · <b>${total}</b> calls this shift. Writes need a read-back; sending needs the owner.</p>
    <div class="tgrid">${TOOLS.map(([n, ic, what, kind, guard]) => `<div class="tool ${kind} ${(counts[n] || 0) > (lastCounts[n] ?? (counts[n] || 0)) ? 'hit' : ''}">
      <div class="t-top"><span class="t-ic">${ic}</span><span class="t-kind">${kind === 'read' ? 'Read' : kind === 'write' ? 'Write' : 'Approval gate'}</span><b class="t-n">${counts[n] || 0}<small>×</small></b></div>
      <code>${n}</code><p>${what}</p><small class="t-guard">${guard}</small>
      ${last[n] ? `<small class="t-last">last ${time(last[n])}${blocked[n] ? ` · <em>${blocked[n]} refused</em>` : ''}</small>` : ''}</div>`).join('')}</div>`;
  for (const [n] of TOOLS) lastCounts[n] = counts[n] || 0;
}

function render(s: State) { renderStock(s); renderOrders(s); renderSuppliers(s); renderTools(s); renderLog(s); }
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
$('reset').addEventListener('click', () => { if (confirm('Reset stock, orders and supplier records to the starting demo data?')) { prevQty.clear(); orderHtml.clear(); $('tab-orders').innerHTML = ''; $('stockList').innerHTML = ''; $('stockCards').innerHTML = ''; resetDemo(); tEl.innerHTML = ''; cur = null; sysNote('Demo kitchen reset'); } });
let toastT = 0;
function toast(msg: string, kind = '') {
  const t = $('toast'); t.textContent = msg; t.className = `toast show ${kind}`;
  clearTimeout(toastT); toastT = window.setTimeout(() => t.classList.remove('show'), 3200);
}
// Things to ask: tap one to send it as text (handy for demos); speaking it works the same.
const ASKS = [
  'Paneer kitna bacha hai?', 'Kya kya kam hai?', 'Sabse fast supplier kaun hai?', 'Gupta se kyun nahi?',
  'Ghee kahan se mangaye?', 'Kaunse orders pending hain?', 'Sharma ka maal kitni der mein aayega?',
  'Atta 8 kilo bacha hai', 'Kal subah ke liye kya order karein?', 'Sharma ka maal aa gaya, time pe',
];
$('asks').innerHTML = `<span>Ask</span>` + ASKS.map((q) => `<button>${esc(q)}</button>`).join('');
$('asks').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return;
  if (!agent.connected) { toast('Start the shift first', 'bad'); return; }
  speaker?.stop(); cur = null; say('cook', b.textContent!); cur = null;
  releasedAt = performance.now(); waitingFirstAudio = true;
  agent.note(b.textContent!);
});

// Credits left out of the $100 Google Cloud credit (metered by the proxy from Gemini's token counts).
async function refreshCredits() {
  try {
    const u = await (await fetch('/api/usage')).json();
    if (u.spent == null) return;
    const left = Math.max(0, u.budget - u.spent);
    const el = $('credits');
    el.querySelector('b')!.textContent = '$' + (left >= 99.995 ? left.toFixed(0) : left.toFixed(2));
    el.querySelector('small')!.textContent = `of $${u.budget}`;
    (el.querySelector('.c-bar i') as HTMLElement).style.width = (left / u.budget) * 100 + '%';
    el.title = `About $${u.spent.toFixed(4)} used over ${u.turns} turns (${u.tokens.toLocaleString('en-IN')} tokens), estimated at list prices`;
    el.classList.toggle('low', left / u.budget < 0.2);
  } catch {}
}
refreshCredits(); setInterval(refreshCredits, 20000);

applyMode();
applyView();
(window as any).bhandar = { tools, getState, agent };
