// StockBolo is one page: the 3D café is always the background and everything else floats over it.
// Signed out, the café runs the demo kitchen (saved in this browser). Signed in, it is the owner's
// café from Firestore (cloud.ts), with the role rules enforced by /api/account.
import { themes, isVenue, type Venue } from './world/themes';
import { ledgerHeader } from './ledger';
import type { createCafe } from './cafe';
import { signIn, signOut, api, esc, when, returning, token } from './gauth';
import { getState, subscribe, tools, isLow, resetDemo, countItem, fmt, type State } from './store';
import { loadCloud, cloudActive, can as canCloud } from './cloud';
import { voiceHooks, noteToAgent, voiceAgent, mountVoiceLazily } from './voice/hooks';
import { mountNearby } from './nearby';
import { venueSelects } from './dropdown';
import { convoHooks } from './convo';

performance.mark('app-start');

// ---------- 3D: decide and start downloading before anything else ----------
// 'none': no WebGL, a software renderer, or the person chose the simple view.
function gpuTier(): 'none' | 'low' | 'high' {
  try { if (localStorage.getItem('stockbolo:3d') === 'off') return 'none'; } catch { /* private browsing */ }
  const c = document.createElement('canvas');
  const gl = (c.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) || c.getContext('webgl', { failIfMajorPerformanceCaveat: true })) as WebGLRenderingContext | null;
  if (!gl) return 'none';
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (/swiftshader|llvmpipe|softpipe|basic render|software/.test(name)) return 'none';
  const nav = navigator as any;
  const weak = (nav.deviceMemory && nav.deviceMemory <= 4) || (navigator.hardwareConcurrency || 8) <= 4 || nav.connection?.saveData
    || matchMedia('(pointer: coarse)').matches || /intel\(r\) (hd|uhd) graphics [2-6]\d\d\b|mali-[gt][0-7]\d\b|adreno \(tm\) [3-5]\d\d/.test(name);
  return weak ? 'low' : 'high';
}
const tier = gpuTier();
// The renderer and three.js download while the still picture is already on screen and sign-in runs.
const cafeModule = tier === 'none' ? null : import('./cafe');

// ---------- who is here ----------
let ME: any = null; // signed-in account (null = demo kitchen)
let T: { members: any[]; invites: any[] } | null = null;
let lastInvite: { email: string; link: string } | null = null;
const signedIn = () => !!ME?.org && cloudActive();
const can = (need: 'staff' | 'manager' | 'owner') => !signedIn() || canCloud(need);
const ROLE_LABEL: Record<string, string> = { owner: 'Owner', manager: 'Manager', staff: 'Staff' };
const ROLE_HELP: Record<string, string> = {
  owner: 'Everything, including the team and café settings',
  manager: 'Approve orders, receive deliveries, edit inventory',
  staff: 'View everything and record stock counts',
};
const inviteLink = (t: string) => `${location.origin}/?invite=${encodeURIComponent(t)}`;
const cafeName = () => ME?.org?.name || 'Kesar Café';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const floor = document.querySelector<HTMLElement>('.floor')!;
const canvas = $<HTMLCanvasElement>('restaurant');
const status = floor.querySelector<HTMLElement>('.floor-status')!;
const picker = $<HTMLDialogElement>('themes');
const trigger = $<HTMLButtonElement>('venue');
const guide = $('guide');

// ---------- small UI helpers ----------
let toastT = 0;
function toast(msg: string, kind = '') {
  const t = $('toast'); t.textContent = msg; t.className = `toast show ${kind}`;
  clearTimeout(toastT); toastT = window.setTimeout(() => t.classList.remove('show'), 3400);
}
let noticeT = 0;
function announce(text: string) {
  const n = $('notice'); n.textContent = text; n.hidden = false;
  clearTimeout(noticeT); noticeT = window.setTimeout(() => n.hidden = true, 3500);
}
voiceHooks.toast = toast;

const svg = (d: string) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
const NAV_IC: Record<string, string> = {
  approvals: svg('M4 12.5 9.5 18 20 6'),
  inventory: '<svg viewBox="0 0 24 24"><path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>',
  orders: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/></svg>',
  suppliers: '<svg viewBox="0 0 24 24"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  actions: svg('M13 2 4 14h7l-1 8 9-12h-7z'),
  activity: svg('M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01'),
  team: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 6 4.8"/></svg>',
};
const LABEL: Record<string, string> = { approvals: 'Approvals', inventory: 'Inventory', orders: 'Orders', suppliers: 'Suppliers', actions: 'Actions', activity: 'Activity', team: 'Team' };
// Which 3D station the camera frames for each book.
const SCENE_STATION: Record<string, string> = { approvals: 'orders', inventory: 'inventory', orders: 'orders', suppliers: 'suppliers', team: 'team', actions: 'overview', activity: 'overview' };
const PEN = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg>';
const BIN = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
const initials = (n: string) => esc((n || '?').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase());
const KNOWN = new Set(['paneer', 'doodh', 'dahi', 'butter', 'ghee', 'cream', 'atta', 'maida', 'chawal', 'tamatar', 'pyaaz', 'aloo', 'adrak', 'mirchi', 'tel', 'cheeni']);
const itemIcon = (i: { id: string; name: string }) => KNOWN.has(i.id) ? `<img src="/items/${i.id}.png" alt="">` : `<span class="ini">${esc((i.name || '?')[0])}</span>`;

// ---------- the 3D café ----------
let game: ReturnType<typeof createCafe> | undefined;
let showItem = '';
let deliveriesFirst = false;
let flat = false;

function venueKey() { return 'stockbolo:theme:' + (ME?.org?.id || 'demo'); }
function savedVenue(): Venue {
  let saved: string | null = null;
  try { saved = localStorage.getItem(venueKey()); } catch { /* private browsing */ }
  return isVenue(saved) ? saved : 'courtyard';
}
function choose(theme: Venue) {
  game?.style(theme);
  document.body.dataset.venue = theme;
  // Until the 3D is up (or without 3D), the matching still picture stands in for the café.
  if (!document.body.classList.contains('live3d')) $<HTMLImageElement>('still').src = theme === 'courtyard' ? '/cafe-still.webp' : `/venues/${theme}.webp`;
  trigger.querySelector('span')!.textContent = themes[theme].name;
  trigger.setAttribute('aria-label', 'Change restaurant theme, currently ' + themes[theme].name);
  picker.querySelectorAll<HTMLElement>('[data-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === theme)));
  if (picker.open) picker.close();
}

function fallback(why = '3D is turned off on this device') {
  game?.stop(); game = undefined; flat = true;
  floor.classList.add('flat');
  document.body.classList.add('flat');
  status.hidden = false;
  status.innerHTML = `${why}. Everything still works from the buttons.${tier !== 'none' || why.startsWith('3D is turned off') ? ' <button class="link" id="try3d">Show 3D</button>' : ''}`;
  $('try3d')?.addEventListener('click', () => { try { localStorage.removeItem('stockbolo:3d'); } catch {} location.reload(); });
  floor.querySelector<HTMLElement>('.camera')!.hidden = true;
  guide.hidden = true; $('tip').hidden = true;
  window.setTimeout(() => { status.hidden = true; }, 6000);
}

function mountScene() {
  const icons: Record<string, string> = {
    'Rotate left': 'M4 5v6h6 M4 11a8 8 0 1 1 1 6', 'Rotate right': 'M20 5v6h-6 M20 11a8 8 0 1 0-1 6',
    'Zoom in': 'M5 12h14M12 5v14', 'Zoom out': 'M5 12h14',
    'Reset view': 'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6M10 12h4M12 10v4',
    'Evening': 'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
    'How to play': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9a2.5 2.5 0 1 1 4 2l-1.5 1.5v.5M12 16.5h.01',
    'Simple view': 'M4 5h16v14H4zM4 9h16M9 9v10',
  };
  const cam = floor.querySelector<HTMLElement>('.camera')!;
  cam.innerHTML = Object.entries(icons).map(([label, path]) => `<button title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></button>`).join('');
  const button = (name: string) => cam.querySelector<HTMLButtonElement>(`button[title="${name}"]`)!;
  picker.innerHTML = `<div class="chooser">
      <div class="chooser-head"><h2 id="theme-title">Restaurant themes</h2><button aria-label="Close themes">×</button></div>
      <div class="venues">${Object.entries(themes).map(([id, style]) => `<button data-theme="${id}">
          <img width="448" height="252" loading="lazy" src="/venues/${id}.webp" alt=""><strong>${style.name}</strong><small>${style.description}</small></button>`).join('')}
      </div></div>`;
  picker.querySelector<HTMLButtonElement>('.chooser-head button')!.onclick = () => picker.close();
  picker.onclick = (e) => { if (e.target === picker) picker.close(); };
  picker.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach((b) => b.onclick = () => {
    const theme = b.dataset.theme ?? null;
    if (!isVenue(theme)) return;
    try { choose(theme); } catch (error) { console.error(error); fallback(); return; }
    try { localStorage.setItem(venueKey(), theme); } catch { /* private browsing */ }
  });
  trigger.onclick = () => { guide.hidden = true; picker.showModal(); picker.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus(); };
  button('How to play').onclick = () => guide.hidden = !guide.hidden;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') guide.hidden = true; });
  floor.addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest('#guide, button[title="How to play"]')) guide.hidden = true; });
  canvas.addEventListener('webglcontextlost', () => fallback('3D stopped on this device'));
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  button('Simple view').onclick = () => { try { localStorage.setItem('stockbolo:3d', 'off'); } catch {} fallback(); };
  choose(savedVenue());
  if (!cafeModule) {
    let off = false;
    try { off = localStorage.getItem('stockbolo:3d') === 'off'; } catch {}
    fallback(off ? '3D is turned off on this device' : 'This device can’t show the 3D café');
    return;
  }
  cafeModule.then(({ createCafe }) => {
    game = createCafe(canvas, $('tip'), {
      announce,
      lighting: (evening) => button('Evening').setAttribute('aria-pressed', String(evening)),
      tooSlow: () => fallback('3D was too slow on this device'),
      navigate(action) {
        if (action === 'theme') return trigger.click();
        if (action === 'team' && !signedIn()) return openSignIn('Sign in to manage your team.');
        if (action.startsWith('item:')) { showItem = action.slice(5); go('inventory'); }
        else if (action === 'deliveries') { deliveriesFirst = true; go('orders'); }
        else go(action);
      },
    }, tier as 'high' | 'low');
    choose(savedVenue());
    button('Rotate left').onclick = () => game?.orbit(-.34, 0);
    button('Rotate right').onclick = () => game?.orbit(.34, 0);
    button('Zoom in').onclick = () => game?.zoom(1.24);
    button('Zoom out').onclick = () => game?.zoom(1 / 1.24);
    button('Reset view').onclick = () => game?.reset();
    button('Evening').onclick = () => game?.timeOfDay();
    syncScene(false, true);
    game.start();
    cam.hidden = false;
    // Fade the 3D in over the still picture once the venue is built, compiled and drawn.
    // A venue that fails to build rejects ready, which lands in the fallback below.
    return game.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!game) return;
      document.body.classList.add('live3d');
      performance.mark('cafe-3d');
    })));
  }).catch((error) => { console.error(error); fallback('This device can’t show the 3D café'); });
}

// The scene follows the kitchen: shelf stock, order slips at the register, the delivery driver.
let sceneKey = '';
function syncScene(receipt = false, force = false) {
  if (!game) return;
  const s = getState();
  const items = s.items.map((i) => ({ id: i.id, name: i.name.split(' (')[0], stock: i.qty, unit: i.unit, reorder: i.reorder }));
  const incoming = s.orders.filter((o) => o.status === 'placed').length;
  const station = SCENE_STATION[tab] || 'overview';
  const key = JSON.stringify([items, incoming, station, showItem]);
  if (!force && !receipt && key === sceneKey) return;
  sceneKey = key;
  game.sync(items, incoming, station, receipt, showItem);
}

// ---------- stations (the buttons floating over the café) and books (their dialogs) ----------
function currentStation() {
  const name = location.hash.slice(1);
  return Object.hasOwn(LABEL, name) ? name : 'overview';
}
let tab = currentStation();
let previousStation = 'orders';
let editing: string | null = null;
function go(station: string) { location.hash = station; }

function navigate() {
  if (tab !== 'overview') previousStation = tab;
  tab = currentStation();
  if (tab === 'team' && !signedIn()) { history.replaceState(null, '', '#overview'); tab = 'overview'; openSignIn('Sign in to manage your team.'); }
  editing = null;
  if (tab === 'team') T = null;
  render();
  if (tab === 'overview') document.getElementById('station-' + previousStation)?.focus({ preventScroll: true });
}

function stationsHtml(s: State) {
  const low = s.items.filter(isLow).length;
  const pending = s.orders.filter((o) => o.status === 'pending').length;
  const incoming = s.orders.filter((o) => o.status === 'placed').length;
  const done = s.log.filter((l) => l.by === 'agent').length;
  const list = [
    { key: 'approvals', detail: pending ? `${pending} waiting` : 'All clear', alert: pending },
    { key: 'inventory', detail: low ? `${low} low · ${s.items.length} items` : `${s.items.length} items`, alert: low },
    { key: 'orders', detail: incoming ? `${incoming} on the way` : `${s.orders.length} orders`, alert: 0 },
    { key: 'suppliers', detail: `${s.suppliers.length} on the map`, alert: 0 },
    { key: 'actions', detail: done ? `${done} by voice` : 'What it can do', alert: 0 },
    { key: 'activity', detail: s.log.length ? `${s.log.length} events` : 'Nothing yet', alert: 0 },
    ...(signedIn() ? [{ key: 'team', detail: T ? `${T.members.length} ${T.members.length === 1 ? 'person' : 'people'}` : ROLE_LABEL[ME.role] || 'Members', alert: 0 }] : []),
  ];
  return list.map(({ key, detail, alert }) => `<a class="station${(pinged[key] || 0) > Date.now() ? ' ping' : ''}" href="#${key}" id="station-${key}" aria-haspopup="dialog">
      ${NAV_IC[key]}<span>${LABEL[key]}<small class="${alert ? 'attention' : ''}">${detail}</small></span></a>`).join('');
}

function itemCard(i: State['items'][number]) {
  const counting = editing === 'count:' + i.id;
  if (editing === i.id) return editCard(i);
  if (counting) return `<div id="item-${esc(i.id)}" class="ic edit" data-count-id="${esc(i.id)}">
    <div class="ic-top"><div class="ic-pic">${itemIcon(i)}</div><div class="ic-nm"><b>${esc(i.name)}</b><small>Now ${esc(i.qty)} ${esc(i.unit)}</small></div></div>
    <label>Counted (${esc(i.unit)})<input name="count" type="number" step="any" min="0" value="${esc(i.qty)}"></label>
    <div class="row-actions"><button class="btn small line" data-cancel>Cancel</button><button class="btn small saffron" data-savecount>Save count</button></div></div>`;
  const low = isLow(i);
  const pct = Math.max(4, Math.min(100, Math.round((i.qty / Math.max(1, i.reorder * 2)) * 100)));
  const sup = getState().suppliers.find((s) => s.id === i.supplier)?.name || (i.hi ? i.hi : '');
  const editable = signedIn() && can('manager');
  return `<div id="item-${esc(i.id)}" class="ic ${low ? 'low' : ''}">
    <div class="ic-top"><div class="ic-pic">${itemIcon(i)}</div><div class="ic-nm"><b>${esc(i.name)}</b><small>${esc(sup)}</small></div></div>
    <div class="ic-q"><b>${esc(i.qty)}</b><span>${esc(i.unit)}</span>${low ? '<em>Reorder</em>' : ''}</div>
    <div class="ic-bar"><i style="width:${pct}%"></i></div>
    <div class="ic-foot ic-row"><span>Reorder at ${esc(i.reorder)} ${esc(i.unit)}</span><div class="ic-act">
      <button class="btn small line" data-count="${esc(i.id)}">Count</button>
      ${editable ? `<button class="ib" title="Edit" aria-label="Edit ${esc(i.name)}" data-edit="${esc(i.id)}">${PEN}</button><button class="ib" title="Delete" aria-label="Delete ${esc(i.name)}" data-del="${esc(i.id)}">${BIN}</button>` : ''}</div></div>
  </div>`;
}
function editCard(i: Partial<State['items'][number]> = {}) {
  const opts = getState().suppliers.map((s) => `<option value="${esc(s.id)}" ${s.id === i.supplier ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  return `<div class="ic edit" data-id="${esc(i.rid || '')}">
    <label>Item<input name="name" value="${esc(i.name || '')}" placeholder="e.g. Paneer"></label>
    <div class="ed2"><label>In stock<input name="stock" type="number" step="any" value="${esc(i.qty ?? '')}"></label><label>Unit<input name="unit" value="${esc(i.unit || 'kg')}"></label></div>
    <label>Reorder at<input name="reorder" type="number" step="any" value="${esc(i.reorder ?? '')}"></label>
    <label>Supplier<select name="supplier"><option value="">None</option>${opts}</select></label>
    <div class="row-actions"><button class="btn small line" data-cancel>Cancel</button><button class="btn small saffron" data-save>Save</button></div>
  </div>`;
}

function bookBody(s: State): { summary: string; body: string } | null {
  const low = s.items.filter(isLow);
  const pending = s.orders.filter((o) => o.status === 'pending');
  const incoming = s.orders.filter((o) => o.status === 'placed');
  const spend = s.orders.filter((o) => ['placed', 'delivered'].includes(o.status)).reduce((a, o) => a + (o.total || 0), 0);
  if (tab === 'inventory') {
    const items = [...s.items].sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || a.name.localeCompare(b.name));
    return {
      summary: `<span><b>${s.items.length}</b> items · <b>${low.length}</b> low</span>${signedIn() && can('manager') ? '<button class="btn saffron small" id="add">Add item</button>' : '<span>Say a count, or tap Count</span>'}`,
      body: `<div class="grid">${editing === 'new' ? editCard() : ''}${items.map(itemCard).join('') || '<p class="muted">No items yet.</p>'}</div>`,
    };
  }
  if (tab === 'approvals') return {
    summary: `<span><b>${pending.length}</b> waiting for a yes</span><span>Nothing goes to a supplier without approval</span>`,
    body: '<div class="tab orders on" id="tab-orders"></div>',
  };
  if (tab === 'orders') return {
    summary: `<span><b>${pending.length}</b> to approve</span><span><b>${incoming.length}</b> on the way</span><span><b>${fmt(spend)}</b> approved</span>`,
    body: '<div class="tab orders on" id="tab-orders"></div>',
  };
  if (tab === 'suppliers') return {
    summary: '<span>Ranked on punctuality, price, delivery time and stock</span>',
    body: '<div class="tab suppliers on" id="tab-suppliers"><div class="map" id="map"></div><div class="scorecard" id="scorecard"></div><div class="sup-list" id="supList"></div></div>' + (signedIn() ? '<section class="nearby" id="nearby"></section>' : ''),
  };
  if (tab === 'actions') return { summary: '<span>What the voice agent can do on its own</span>', body: '<div class="tab tools on" id="tab-tools"></div>' };
  if (tab === 'activity') return { summary: `<span><b>${s.log.length}</b> events</span><span>Voice and on-screen changes, newest first</span>`, body: '<div class="tab log on" id="tab-log"></div>' };
  if (tab === 'team') {
    if (!T) { loadTeam(); return { summary: '', body: '<p class="muted">Loading the team…</p>' }; }
    return { summary: `<span><b>${T.members.length}</b> ${T.members.length === 1 ? 'member' : 'members'}${can('owner') ? '' : ' · only owners can change the team'}</span>`, body: teamBody() };
  }
  return null;
}

// The order, supplier, action and activity books come with Leaflet; they load on first open.
let panels: typeof import('./panels') | undefined;
const panelsReady = () => panels ? Promise.resolve(panels) : import('./panels').then((m) => (panels = m));
const PANEL_BOOKS = new Set(['approvals', 'orders', 'suppliers', 'actions', 'activity']);

function render(receipt?: string) {
  const s = getState();
  const spend = s.orders.filter((o) => ['placed', 'delivered'].includes(o.status)).reduce((a, o) => a + (o.total || 0), 0);
  floor.querySelector('.spend')!.innerHTML = `<span>Approved </span>spend <b>${fmt(spend)}</b>`;
  floor.querySelector('.stations')!.innerHTML = stationsHtml(s);
  if (tab !== 'orders') deliveriesFirst = false;
  const oldDialog = document.querySelector<HTMLDialogElement>('dialog.ledger[data-book]');
  const notice = $('notice');
  if (oldDialog) floor.append(notice);
  const sameStation = oldDialog?.getAttribute('data-book') === tab;
  const scroll = sameStation ? oldDialog?.querySelector('.dash')?.scrollTop : 0;
  syncScene();
  if (receipt) announce(receipt);
  const book = bookBody(s);
  if (!book) { oldDialog?.remove(); return; }
  if (sameStation && PANEL_BOOKS.has(tab)) {
    // Live books update in place, so an open Approvals or Activity book follows the conversation.
    oldDialog!.querySelector('.book-summary')?.replaceChildren(...(() => { const t = document.createElement('template'); t.innerHTML = book.summary; return [...t.content.childNodes]; })());
    oldDialog!.append(notice);
    panels?.renderBooks(s, { canApprove: can('manager') });
    return;
  }
  oldDialog?.remove();
  if (!sameStation) panels?.resetMap();
  const venue = document.body.dataset.venue ?? null;
  const dialog = document.createElement('dialog');
  dialog.className = sameStation ? 'ledger' : 'ledger arriving';
  dialog.setAttribute('aria-labelledby', 'stationTitle');
  dialog.dataset.book = tab;
  dialog.innerHTML = `${ledgerHeader(isVenue(venue) ? venue : 'courtyard', cafeName(), LABEL[tab], book.summary)}<div class="dash">${book.body}</div>`;
  dialog.append(notice);
  $('main').append(dialog); // outside .floor, which is hidden behind an open book
  const leave = () => { history.replaceState(null, '', '#overview'); navigate(); };
  dialog.querySelector('button.leave')!.addEventListener('click', leave);
  dialog.oncancel = leave;
  dialog.onclick = (event) => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) leave();
  };
  dialog.showModal();
  const page = dialog.querySelector<HTMLElement>('.dash')!;
  page.scrollTop = scroll ?? 0;
  if (PANEL_BOOKS.has(tab)) panelsReady().then((p) => {
    if (!dialog.isConnected) return;
    if (!sameStation) p.orderHtml.clear();
    p.renderBooks(getState(), { canApprove: can('manager') });
    if (tab === 'orders' && deliveriesFirst) page.querySelector('.order.placed')?.scrollIntoView({ block: 'start' });
  });
  if (showItem) {
    const selected = document.getElementById('item-' + showItem);
    selected?.classList.add('selected');
    selected?.scrollIntoView({ block: 'center' });
    showItem = '';
  }
  if (editing) {
    page.querySelector('.edit')?.scrollIntoView({ block: 'center' });
    page.querySelector<HTMLInputElement>('[name=name], [name=count]')?.focus({ preventScroll: true });
  }
  // Nearby suppliers (Google Places) need a signed-in café; adding one reloads the café's suppliers.
  const nearby = dialog.querySelector<HTMLElement>('#nearby');
  if (nearby) mountNearby(nearby, { role: ME.role, known: getState().suppliers.map((s) => s.id), onAdded: async (name) => { await reloadCafe(); announce(`${name} added as a supplier`); } });
  wire(dialog);
  venueSelects(dialog);
}

// Buttons inside the books.
// The Activity book shows the conversation too; refresh it (at most twice a second) while it is open.
let convoTimer = 0;
convoHooks.changed = () => {
  if (convoTimer || !document.getElementById('tab-log')) return;
  convoTimer = window.setTimeout(() => { convoTimer = 0; panelsReady().then((p) => p.renderLog(getState())); }, 500);
};

function wire(root: HTMLElement) {
  const all = (sel: string) => root.querySelectorAll<HTMLElement>(sel);
  const add = root.querySelector<HTMLElement>('#add'); if (add) add.onclick = () => { editing = 'new'; render(); };
  all('[data-edit]').forEach((b) => b.onclick = () => { editing = b.dataset.edit!; render(); });
  all('[data-cancel]').forEach((b) => b.onclick = () => { editing = null; render(); });
  all('[data-count]').forEach((b) => b.onclick = () => { editing = 'count:' + b.dataset.count; render(); });
  all('[data-savecount]').forEach((b) => b.onclick = () => {
    const card = b.closest<HTMLElement>('[data-count-id]')!;
    const qty = Number((card.querySelector('[name=count]') as HTMLInputElement).value);
    const it = getState().items.find((i) => i.id === card.dataset.countId);
    editing = null;
    countItem(card.dataset.countId!, qty);
    announce('Stock count saved');
    if (it) noteToAgent(`[Inventory book] ${it.name} counted at ${qty} ${it.unit}.`);
  });
  const cloudEdit = async (op: string, body: any, done: string) => {
    try { await api(`/api/account?op=${op}`, { method: 'POST', body: JSON.stringify(body) }); editing = null; await reloadCafe(); announce(done); }
    catch (e: any) { toast(e.message, 'bad'); }
  };
  all('[data-del]').forEach((b) => b.onclick = () => {
    const it = getState().items.find((i) => i.id === b.dataset.del);
    if (it?.rid && confirm(`Delete ${it.name}?`)) cloudEdit('delItem', { id: it.rid }, 'Item deleted');
  });
  all('[data-save]').forEach((b) => b.onclick = () => {
    const card = b.closest<HTMLElement>('[data-id]')!;
    const v = (n: string) => (card.querySelector(`[name=${n}]`) as HTMLInputElement).value;
    cloudEdit('item', { id: card.dataset.id || undefined, name: v('name'), unit: v('unit'), stock: v('stock'), reorder: v('reorder'), supplier: v('supplier') }, 'Item saved');
  });
  // Orders: approve, reject and log deliveries from the book (the same tools the voice agent uses).
  root.querySelector('#tab-orders')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button[data-act]') as HTMLElement | null; if (!b) return;
    const id = (b.closest('.order') as HTMLElement).dataset.id!;
    const act = b.dataset.act;
    const sup = () => getState().suppliers.find((x) => x.id === getState().orders.find((o) => o.id === id)?.supplier);
    if (act === 'approve') {
      const r: any = tools.approve_order({ po_id: id, spoken_by_owner: '' }, 'manager');
      if (!r.ok) return toast(r.error, 'bad');
      tools.place_order({ po_id: id }, 'manager');
      announce(`${id} approved · on its way from ${sup()?.name.split(' ')[0]}`);
      noteToAgent(`[Approvals] ${id} was approved on screen and sent to ${sup()?.owner}.`);
    } else if (act === 'reject') {
      tools.reject_order({ po_id: id }, 'manager');
      noteToAgent(`[Approvals] ${id} was rejected on screen.`);
    } else if (act === 'ontime' || act === 'late') {
      const r: any = tools.mark_delivered({ po_id: id, on_time: act === 'ontime' }, 'manager');
      if (!r.ok) return toast(r.error, 'bad');
      toast(`${sup()?.name.split(' ')[0]} on-time record: ${r.on_time_before} → ${r.on_time_now}`, act === 'ontime' ? 'good' : 'bad');
      noteToAgent(`[Orders] ${id} delivered ${act === 'ontime' ? 'on time' : 'late'}.`);
    }
  });
  wireTeam(root);
}

// ---------- team (signed-in owners and their staff) ----------
async function loadTeam() {
  try { T = { members: [], invites: [], ...(await api('/api/account?op=team')) }; }
  catch (e: any) { T = { members: [], invites: [] }; announce(e.message); }
  render();
}
function teamBody() {
  const owner = can('owner');
  const owners = T!.members.filter((m) => m.role === 'owner').length;
  const roleSel = (m: any) => {
    const lastOwner = m.role === 'owner' && owners <= 1;
    return `<select data-role="${esc(m.email)}" aria-label="Role for ${esc(m.email)}" ${lastOwner ? 'disabled title="A café needs at least one owner"' : ''}>
      ${['owner', 'manager', 'staff'].map((r) => `<option value="${r}" data-desc="${ROLE_HELP[r]}" ${r === m.role ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>`;
  };
  const member = (m: any) => {
    const you = m.email === ME.user.email;
    const pic = m.picture ? `<img class="av" src="${esc(m.picture)}" referrerpolicy="no-referrer" alt="">` : `<div class="av">${initials(m.name || m.email)}</div>`;
    const lastOwner = m.role === 'owner' && owners <= 1;
    return `<div class="or tm"><div>${pic}</div><div class="ic-nm"><b>${esc(m.name || m.email)}${you ? ' <span class="you">You</span>' : ''}</b><small>${esc(m.email)} · active ${when(m.lastActive)}</small></div>
      ${owner ? `${roleSel(m)}<button class="ib" title="Remove" aria-label="Remove ${esc(m.email)}" data-remove="${esc(m.email)}" ${lastOwner ? 'disabled' : ''}>${BIN}</button>` : `<span class="role-tag ${esc(m.role)}">${ROLE_LABEL[m.role]}</span>`}</div>`;
  };
  const invite = (i: any) => `<div class="or tm inv"><div class="av">${esc(i.email[0].toUpperCase())}</div><div class="ic-nm"><b>${esc(i.email)}</b>
      <small>${ROLE_LABEL[i.role]} · ${i.expired ? '<span class="neg">expired</span>' : `expires ${when(i.expiresAt)}`}</small></div>
      <div class="row-actions">${i.expired ? '' : `<button class="btn small line" data-copy="${esc(inviteLink(i.token))}">Copy link</button>`}<button class="btn small line" data-revoke="${esc(i.token)}">${i.expired ? 'Remove' : 'Revoke'}</button></div></div>`;
  return `<section class="blk team-book">
    ${owner ? `<form class="invite" id="inviteForm">
      <input type="email" name="email" placeholder="Email address" required autocomplete="off" aria-label="Email to invite">
      <select name="role" aria-label="Role">${['staff', 'manager', 'owner'].map((r) => `<option value="${r}" data-desc="${ROLE_HELP[r]}">${ROLE_LABEL[r]}</option>`).join('')}</select>
      <button class="btn saffron small" type="submit">Invite</button>
    </form>
    <p class="hint role-help">${['owner', 'manager', 'staff'].map((r) => `<b>${ROLE_LABEL[r]}</b> ${ROLE_HELP[r].toLowerCase()}`).join(' · ')}</p>
    ${lastInvite ? `<div class="newlink"><div><b>Invite ready for ${esc(lastInvite.email)}</b><small>We don’t send email yet. Share this link with them; it works when they sign in with that Google account, for 7 days.</small></div>
      <input readonly value="${esc(lastInvite.link)}" aria-label="Invite link"><button class="btn small" data-copy="${esc(lastInvite.link)}">Copy link</button></div>` : ''}` : ''}
    <div class="list">${T!.members.map(member).join('')}</div>
    ${owner && T!.invites.length ? `<h3 class="sub-h">Pending invites</h3><div class="list">${T!.invites.map(invite).join('')}</div>` : ''}
    ${owner ? `<details class="danger"><summary>Café settings</summary>
      <div class="set-row"><input name="orgName" value="${esc(ME.org.name)}" aria-label="Café name"><button class="btn small line" id="rename">Rename café</button></div>
      <div class="set-row"><button class="btn small bad" id="delOrg">Delete café</button><small>Deletes all stock, orders, suppliers and members. This cannot be undone.</small></div>
    </details>` : ''}
  </section>`;
}
function wireTeam(root: HTMLElement) {
  const all = (sel: string) => root.querySelectorAll<HTMLElement>(sel);
  const post = async (op: string, payload: any, done?: string) => {
    try { await api(`/api/account?op=${op}`, { method: 'POST', body: JSON.stringify(payload) }); T = null; if (done) announce(done); render(); }
    catch (e: any) { toast(e.message, 'bad'); render(); }
  };
  const form = root.querySelector<HTMLFormElement>('#inviteForm');
  if (form) form.onsubmit = async (e) => {
    e.preventDefault();
    const email = (form.elements.namedItem('email') as HTMLInputElement).value.trim();
    const role = (form.elements.namedItem('role') as HTMLSelectElement).value;
    try { const r = await api('/api/account?op=invite', { method: 'POST', body: JSON.stringify({ email, role }) }); lastInvite = { email, link: inviteLink(r.token) }; T = null; render(); }
    catch (err: any) { toast(err.message, 'bad'); }
  };
  all('[data-copy]').forEach((b) => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy!); b.textContent = 'Copied'; } catch { prompt('Copy this invite link', b.dataset.copy!); }
  });
  all('[data-revoke]').forEach((b) => b.onclick = () => { if (confirm('Revoke this invite? The link will stop working.')) post('revokeInvite', { token: b.dataset.revoke }, 'Invite revoked'); });
  root.querySelectorAll<HTMLSelectElement>('[data-role]').forEach((sel) => sel.onchange = () => {
    const self = sel.dataset.role === ME.user.email;
    if (self && sel.value !== 'owner' && !confirm('Give up owner rights? Only another owner can give them back.')) { sel.value = 'owner'; return; }
    post('setRole', { email: sel.dataset.role, role: sel.value }, 'Role updated').then(() => { if (self) location.reload(); });
  });
  all('[data-remove]').forEach((b) => b.onclick = () => {
    const self = b.dataset.remove === ME.user.email;
    if (!confirm(self ? 'Leave this café? You will lose access.' : `Remove ${b.dataset.remove} from the café?`)) return;
    post('removeMember', { email: b.dataset.remove }, 'Removed from the team').then(() => { if (self) location.reload(); });
  });
  const rename = root.querySelector<HTMLElement>('#rename');
  if (rename) rename.onclick = async () => {
    const name = (root.querySelector('[name=orgName]') as HTMLInputElement).value.trim();
    await post('renameOrg', { name }, 'Café renamed'); ME.org.name = name; setSubtitle();
  };
  const del = root.querySelector<HTMLElement>('#delOrg');
  if (del) del.onclick = async () => {
    const typed = prompt(`This deletes ${ME.org.name} for everyone. Type the café name to confirm.`);
    if (typed === null) return;
    try { await api('/api/account?op=deleteOrg', { method: 'POST', body: JSON.stringify({ confirm: typed }) }); location.hash = ''; location.reload(); }
    catch (e: any) { toast(e.message, 'bad'); }
  };
}

// ---------- sign-in, profile menu, onboarding ----------
const signinDlg = $<HTMLDialogElement>('signin');
function setSubtitle(text?: string) {
  $('subtitle').textContent = text || (signedIn() ? `${ME.org.name} · ${ROLE_LABEL[ME.role] || ''}` : 'Kesar Café · demo kitchen');
}
function signinBook(inner: string, title = 'Sign in') {
  const venue = document.body.dataset.venue ?? null;
  signinDlg.innerHTML = `${ledgerHeader(isVenue(venue) ? venue : 'courtyard', 'StockBolo', title, '<span>Your café’s own stock, suppliers, orders and team</span>')}<div class="dash">${inner}</div>`;
  signinDlg.querySelector('button.leave')!.addEventListener('click', () => signinDlg.close());
  signinDlg.onclick = (e) => { if (e.target === signinDlg) signinDlg.close(); };
  if (!signinDlg.open) signinDlg.showModal();
}
let signingIn: Promise<void> | null = null;
function openSignIn(reason = '') {
  signinBook(`<div class="sbox">
      ${reason ? `<p class="ssub">${esc(reason)}</p>` : ''}
      <p class="ssub">Sign in with Google to run your own café here. The demo kitchen stays in this browser.</p>
      <div id="gbtn" class="gbtn"></div>
      <p class="legal">By continuing you agree to our <a href="/privacy.html">Privacy policy</a>.</p></div>`);
  const g = (window as any).google;
  // A quiet sign-in may already be waiting on Google: give it the button instead of starting again.
  if (signingIn && g?.accounts) g.accounts.id.renderButton($('gbtn'), { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', width: 300, logo_alignment: 'left' });
  signingIn ||= signIn(() => $('gbtn') || document.createElement('div')).then(enterCloud).finally(() => { signingIn = null; });
}
function onboard(name: string, note = '') {
  signinBook(`<div class="sbox">${note ? `<p class="acc-err">${esc(note)}</p>` : ''}<h3>Welcome, ${esc(String(name || '').split(' ')[0])}</h3>
    <p class="ssub">What's your café called? We'll set it up with a starter kitchen you can edit.</p>
    <input id="cafeName" placeholder="e.g. Kesar Café" maxlength="80"><button class="btn saffron" id="createCafe">Create my café</button><p class="acc-err" id="err"></p></div>`, 'Your café');
  const create = async () => {
    const cafe = ($('cafeName') as HTMLInputElement).value.trim();
    if (!cafe) return;
    try { await api('/api/account?op=onboard', { method: 'POST', body: JSON.stringify({ cafe }) }); signinDlg.close(); enterCloud(); }
    catch (e: any) { $('err').textContent = e.message; }
  };
  $('createCafe').onclick = create;
  $('cafeName').onkeydown = (e) => { if ((e as KeyboardEvent).key === 'Enter') create(); };
  $('cafeName').focus();
}

function profileMenu() {
  const who = $('who');
  if (!ME) {
    who.innerHTML = `<button class="signin-btn" id="signinBtn">Sign in</button>
      <div class="pm"><button class="pm-btn more" id="pmBtn" aria-haspopup="menu" aria-expanded="false" aria-label="More">⋯</button>
      <div class="pm-menu" id="pmMenu" role="menu" hidden>
        <div class="pm-sec">Demo kitchen · saved in this browser</div>
        <button role="menuitem" id="resetDemo">Reset the demo kitchen</button>
      </div></div>`;
    $('signinBtn').onclick = () => openSignIn();
  } else {
    const me = ME;
    const av = me.user.picture ? `<img src="${esc(me.user.picture)}" referrerpolicy="no-referrer" alt="">` : `<span class="av sm">${esc((me.user.name || me.user.email || '?')[0].toUpperCase())}</span>`;
    who.innerHTML = `<div class="pm"><button class="pm-btn" id="pmBtn" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu">${av}</button>
      <div class="pm-menu" id="pmMenu" role="menu" hidden>
        <div class="pm-id">${av}<div><b>${esc(me.user.name || me.org?.name || '')}</b><small>${esc(me.user.email)}</small></div></div>
        ${me.org && me.role ? `<div class="pm-sec">${esc(me.org.name)} · ${ROLE_LABEL[me.role]}</div>` : ''}
        ${(me.orgs || []).filter((o: any) => o.id !== me.org?.id).map((o: any) => `<button role="menuitem" data-switch="${esc(o.id)}">Switch to ${esc(o.name || 'café')}</button>`).join('')}
        ${(me.invites || []).map((i: any) => `<button role="menuitem" class="pm-join" data-join="${esc(i.token)}">Join ${esc(i.orgName)} as ${ROLE_LABEL[i.role] || i.role}</button>`).join('')}
        ${me.isAdmin ? '<a role="menuitem" href="/admin">Admin</a>' : ''}
        <button role="menuitem" id="out">Sign out</button>
      </div></div>`;
    $('out').onclick = signOut;
  }
  const btn = $('pmBtn'), menu = $('pmMenu');
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', (e) => { if (!menu.contains(e.target as Node)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const reset = document.getElementById('resetDemo');
  if (reset) reset.onclick = () => { if (confirm('Reset stock, orders and supplier records to the starting demo data?')) { resetDemo(); panels?.orderHtml.clear(); close(); announce('Demo kitchen reset'); } };
  menu.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((b) => b.onclick = async () => {
    await api('/api/account?op=switch', { method: 'POST', body: JSON.stringify({ orgId: b.dataset.switch }) }); location.hash = ''; location.reload();
  });
  menu.querySelectorAll<HTMLButtonElement>('[data-join]').forEach((b) => b.onclick = async () => {
    try { await api('/api/account?op=acceptInvite', { method: 'POST', body: JSON.stringify({ token: b.dataset.join }) }); location.hash = ''; location.reload(); }
    catch (e: any) { toast(e.message, 'bad'); }
  });
}

async function reloadCafe() {
  await loadCloud({ org: ME.org.id, role: ME.role, error: (m) => toast(m, 'bad') });
}

// Runs once Google has given us a token: invite, account, café data. The café stays usable throughout.
async function enterCloud() {
  if (signinDlg.open && !document.getElementById('cafeName')) signinDlg.close();
  setSubtitle('Opening your café…');
  let note = '';
  const invite = new URLSearchParams(location.search).get('invite');
  if (invite) {
    try { await api('/api/account?op=acceptInvite', { method: 'POST', body: JSON.stringify({ token: invite }) }); note = 'You joined the café. Welcome to the team.'; }
    catch (e: any) { note = e.message; }
    history.replaceState(null, '', location.pathname + location.hash);
  }
  try { ME = await api('/api/account?op=me'); }
  catch (e: any) { ME = null; setSubtitle(); profileMenu(); if (e.status !== 401) toast(e.message, 'bad'); return; }
  profileMenu();
  if (!ME.org) { setSubtitle('Signed in · set up your café'); onboard(ME.user.name, note); return; }
  document.body.dataset.role = ME.role;
  try { await reloadCafe(); }
  catch (e: any) { toast(e.message, 'bad'); setSubtitle(); return; }
  panels?.orderHtml.clear();
  choose(savedVenue());
  setSubtitle();
  render();
  const waiting = (ME.invites || [])[0];
  if (note) announce(note);
  else if (waiting) announce(`${waiting.orgName} invited you as ${ROLE_LABEL[waiting.role]}. Open your profile menu to join.`);
  else announce(`Welcome back to ${ME.org.name}`);
}

// ---------- the voice agent drives the scene and the books ----------
let delivered = getState().orders.filter((o) => o.status === 'delivered').length;
let placed = getState().orders.filter((o) => o.status === 'placed').length;
subscribe((s) => {
  const nowDelivered = s.orders.filter((o) => o.status === 'delivered').length;
  const nowPlaced = s.orders.filter((o) => o.status === 'placed').length;
  const receipt = nowDelivered > delivered;
  if (nowPlaced > placed && !receipt) announce('Order sent · the slip is at the register');
  delivered = nowDelivered; placed = nowPlaced;
  if (receipt) {
    const o = s.orders.find((x) => x.status === 'delivered');
    const sup = s.suppliers.find((x) => x.id === o?.supplier);
    syncScene(true);
    announce(`${sup?.name.split(' ')[0] || 'Supplier'} · delivery received and stock updated`);
  }
  render();
});
// The agent never opens a book over the conversation; the station it touched lights up instead.
const TOOL_STATION: Record<string, string> = {
  update_stock: 'inventory', log_wastage: 'inventory', get_low_stock: 'inventory', get_stock: 'inventory',
  draft_purchase_order: 'approvals', approve_order: 'orders', place_order: 'orders', reject_order: 'approvals',
  mark_delivered: 'orders', receive_goods: 'orders', compare_suppliers: 'suppliers', list_orders: 'orders', daily_summary: 'activity',
};
const pinged: Record<string, number> = {};
// Voice activity (speaking, tools, status) keeps the idle 3D scene drawing.
voiceHooks.activity = () => game?.wake();
voiceHooks.tool = (name, _args, result) => {
  const station = TOOL_STATION[name];
  if (!result?.ok || !station) return;
  pinged[station] = Date.now() + 2600;
  render();
  window.setTimeout(render, 2700);
};

// ---------- start ----------
window.addEventListener('hashchange', navigate);
mountScene();
profileMenu();
setSubtitle();
render();
// Signed in before (or arriving from an invite)? Sign in quietly in the background; the café is already up.
const params = new URLSearchParams(location.search);
if (token() || returning() || params.get('invite')) {
  setSubtitle('Signing you in…');
  signingIn = signIn(() => {
    if (params.get('invite')) { openSignIn('Sign in with the Google account the invite was sent to.'); return $('gbtn'); }
    return document.createElement('div'); // quiet: don't push the button in front of a returning owner
  }, { quiet: !params.get('invite') }).then(enterCloud).finally(() => { signingIn = null; });
  // If Google doesn't sign them in quietly, fall back to the demo label.
  window.setTimeout(() => { if (!ME) setSubtitle(); }, 6000);
}
(window as any).stockbolo = { tools, getState, get agent() { return voiceAgent(); } };
mountVoiceLazily();
