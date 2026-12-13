// Owner dashboard (/owner): inventory, suppliers and orders for the signed-in owner's café.
import { themes, isVenue, type Venue } from './world/themes';
import { ledgerHeader } from './ledger';
import type { createCafe } from './cafe';
import { signIn, signOut, api, esc, when, returning } from './gauth';
import { mountNearby, placeSupplierCard } from './nearby';

// Decide how much 3D this device can take before downloading the 3D code at all.
// 'none': no WebGL, a software renderer, or the owner chose the simple view.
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


const main = document.getElementById('main')!;
const whoEl = document.getElementById('who')!;
let D: { items: any[]; suppliers: any[]; orders: any[] } = { items: [], suppliers: [], orders: [] };
let editing: string | null = null;
// Who is signed in, their role in the active café, and the team (loaded when the Team station opens).
let ME: any = null;
let T: { members: any[]; invites: any[] } | null = null;
let lastInvite: { email: string; link: string } | null = null;
const can = (need: 'staff' | 'manager' | 'owner') => ({ staff: 1, manager: 2, owner: 3 } as any)[ME?.role] >= ({ staff: 1, manager: 2, owner: 3 } as any)[need];
const ROLE_LABEL: Record<string, string> = { owner: 'Owner', manager: 'Manager', staff: 'Staff' };
const ROLE_HELP: Record<string, string> = {
  owner: 'Everything, including the team and café settings',
  manager: 'Approve orders, receive deliveries, edit inventory',
  staff: 'View everything and record stock counts',
};
const inviteLink = (token: string) => `${location.origin}/owner?invite=${encodeURIComponent(token)}`;

function gate(html: string) { main.innerHTML = `<section class="panel gate">${html}</section>`; }

const MARK = '<svg viewBox="0 0 32 32"><path d="M6 13h20l-2.2 10.6A3.5 3.5 0 0 1 20.4 26.5h-8.8a3.5 3.5 0 0 1-3.4-2.9z"/><rect x="12" y="7" width="8" height="4" rx="2"/></svg>';

function signInScreen() {
  document.body.classList.add('signin');
  main.innerHTML = `<div class="split">
    <aside class="brandside">
      <div class="bs-top"><div class="mark">${MARK}</div><div class="name">StockBolo</div></div>
      <div class="bs-body">
        <h1>Just say it. We’ll stock it.</h1>
        <p class="bs-sub">Your cook counts stock out loud. You approve the order.</p>
        <figure class="shot"><img src="/signin-app.jpg" alt="StockBolo showing kitchen stock and an approved supplier order"></figure>
      </div>
    </aside>
    <section class="signside">
      <div class="sbox">
        <h2 class="sh">Welcome to StockBolo</h2>
        <p class="ssub">Sign in to manage your café’s stock, suppliers and orders.</p>
        <div id="gbtn" class="gbtn"></div>
        <p class="legal">By continuing you agree to our <a href="/privacy.html">Privacy policy</a>.</p>
        <a class="demo" href="/">Try the voice demo without signing in →</a>
      </div>
    </section>
  </div>`;
}

function skeleton() {
  main.innerHTML = '<div class="opening" role="status">Opening your restaurant…</div>';
}

async function boot() {
  // A returning owner is signed in by Google within a second or two: show a quiet loader, not the full sign-in page.
  const quiet = returning();
  if (quiet) skeleton();
  else signInScreen();
  await signIn(() => { if (!document.getElementById('gbtn')) signInScreen(); return document.getElementById('gbtn')!; }, { quiet });
  document.body.classList.remove('signin');
  skeleton();
  let me;
  const inviteToken = new URLSearchParams(location.search).get('invite');
  let inviteNote = '';
  if (inviteToken) {
    try { await api('/api/account?op=acceptInvite', { method: 'POST', body: JSON.stringify({ token: inviteToken }) }); inviteNote = 'You joined the café. Welcome to the team.'; }
    catch (e: any) { inviteNote = e.message; }
    history.replaceState(null, '', location.pathname + location.hash);
  }
  try { me = await api('/api/account?op=me'); ME = me; } catch (e: any) { return gate(`<p class="acc-err">${esc(e.message)}</p><button class="btn" onclick="location.reload()">Try again</button>`); }
  const av = me.user.picture ? `<img src="${esc(me.user.picture)}" referrerpolicy="no-referrer" alt="">` : `<span class="av sm">${esc((me.user.name || me.user.email || '?')[0].toUpperCase())}</span>`;
  whoEl.innerHTML = `<div class="pm"><button class="pm-btn" id="pmBtn" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu">${av}</button>
    <div class="pm-menu" id="pmMenu" role="menu" hidden>
      <div class="pm-id">${av}<div><b>${esc(me.user.name || me.org?.name || '')}</b><small>${esc(me.user.email)}</small></div></div>
      ${me.org && me.role ? `<div class="pm-sec">${esc(me.org.name)} · ${ROLE_LABEL[me.role]}</div>` : ''}
      ${(me.orgs || []).filter((o: any) => o.id !== me.org?.id).map((o: any) => `<button role="menuitem" data-switch="${esc(o.id)}">Switch to ${esc(o.name || 'café')}</button>`).join('')}
      ${(me.invites || []).map((i: any) => `<button role="menuitem" class="pm-join" data-join="${esc(i.token)}">Join ${esc(i.orgName)} as ${ROLE_LABEL[i.role] || i.role}</button>`).join('')}
      ${me.isAdmin ? '<a role="menuitem" href="/admin">Admin</a>' : ''}
      <button role="menuitem" id="out">Sign out</button>
    </div></div>`;
  const btn = document.getElementById('pmBtn')!, menu = document.getElementById('pmMenu')!;
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', (e) => { if (!menu.contains(e.target as Node)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.getElementById('out')!.onclick = signOut;
  menu.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((b) => b.onclick = async () => {
    await api('/api/account?op=switch', { method: 'POST', body: JSON.stringify({ orgId: b.dataset.switch }) }); location.hash = ''; location.reload();
  });
  menu.querySelectorAll<HTMLButtonElement>('[data-join]').forEach((b) => b.onclick = async () => {
    try { await api('/api/account?op=acceptInvite', { method: 'POST', body: JSON.stringify({ token: b.dataset.join }) }); location.hash = ''; location.reload(); }
    catch (e: any) { alert(e.message); }
  });
  if (!me.org) { onboard(me.user.name, inviteNote); return; }
  document.getElementById('subtitle')!.textContent = `${me.org.name} · ${ROLE_LABEL[me.role] || ''}`;
  document.body.dataset.role = me.role;
  try {
    D = await api('/api/account?op=data');
    mountFloor(me.org.id);
    render();
    const waiting = (me.invites || [])[0];
    if (inviteNote) announce(inviteNote);
    else if (waiting) announce(`${waiting.orgName} invited you as ${ROLE_LABEL[waiting.role]}. Open your profile menu to join.`);
  } catch (error) {
    gate(`<p class="acc-err">${esc((error as Error).message)}</p><button class="btn" onclick="location.reload()">Try again</button>`);
    return;
  }
  window.addEventListener('hashchange', navigate);
}

function onboard(name: string, note = '') {
  gate(`${note ? `<p class="acc-err">${esc(note)}</p>` : ''}<h1>Welcome, ${esc(name.split(' ')[0])}</h1><p>What's your café called? We'll set it up with a starter kitchen you can edit.</p>
    <input id="cafe" placeholder="e.g. Kesar Café" maxlength="80" autofocus><button class="btn saffron" id="go">Create my café</button><p class="acc-err" id="err"></p>`);
  const go = async () => {
    const cafe = (document.getElementById('cafe') as HTMLInputElement).value.trim();
    if (!cafe) return;
    try { await api('/api/account?op=onboard', { method: 'POST', body: JSON.stringify({ cafe }) }); boot(); }
    catch (e: any) { document.getElementById('err')!.textContent = e.message; }
  };
  document.getElementById('go')!.onclick = go;
  document.getElementById('cafe')!.onkeydown = (e) => { if ((e as KeyboardEvent).key === 'Enter') go(); };
}

async function load() { D = await api('/api/account?op=data'); render(); }

const supName = (id: string) => D.suppliers.find((s) => s.id === id)?.name || id || '—';
const isLow = (i: any) => Number(i.stock) <= Number(i.reorder);

const PEN = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg>';
const BIN = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
const NAV_IC: Record<string, string> = {
  inventory: '<svg viewBox="0 0 24 24"><path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>',
  orders: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/></svg>',
  suppliers: '<svg viewBox="0 0 24 24"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  team: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 6 4.8"/></svg>',
};
// Same pictures the kitchen screen uses, matched on the item's name.
const ICONS: [RegExp, string][] = [[/paneer/i, 'paneer'], [/doodh|milk/i, 'doodh'], [/dahi|curd/i, 'dahi'], [/butter|makhan/i, 'butter'], [/ghee/i, 'ghee'], [/cream|malai/i, 'cream'],
  [/atta|flour/i, 'atta'], [/maida/i, 'maida'], [/chawal|rice/i, 'chawal'], [/tamatar|tomato/i, 'tamatar'], [/pyaaz|onion/i, 'pyaaz'], [/aloo|potato/i, 'aloo'],
  [/adrak|ginger/i, 'adrak'], [/mirch|chil/i, 'mirchi'], [/oil|tel/i, 'tel'], [/cheeni|sugar/i, 'cheeni']];
const itemIcon = (name: string) => { const m = ICONS.find(([r]) => r.test(name)); return m ? `<img src="/items/${m[1]}.png" alt="">` : `<span class="ini">${esc((name || '?')[0])}</span>`; };
const initials = (n: string) => esc((n || '?').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase());
const rs = (n: number) => '₹' + (n || 0).toLocaleString('en-IN');
const lines = (o: any) => (o.lines || []).map((l: any) =>
  `<span>${esc(l.name)} <strong>${esc(l.qty)} ${esc(l.unit)}</strong></span>`).join('');
function currentStation() {
  const name = location.hash.slice(1);
  return Object.hasOwn(NAV_IC, name) ? name : 'overview';
}

let tab = currentStation();
let previousStation = 'orders';

function navigate() {
  if (tab !== 'overview') previousStation = tab;
  tab = currentStation();
  editing = null;
  if (tab === 'team') T = null;
  render();
  if (tab === 'overview') {
    document.getElementById('station-' + previousStation)?.focus({ preventScroll: true });
  }
}

function itemCard(i: any) {
  if (editing === i.id) return editCard(i);
  if (editing === 'count:' + i.id) return `<div id="item-${esc(i.id)}" class="ic edit" data-count-id="${esc(i.id)}">
    <div class="ic-top"><div class="ic-pic">${itemIcon(i.name)}</div><div class="ic-nm"><b>${esc(i.name)}</b><small>Now ${esc(i.stock)} ${esc(i.unit)}</small></div></div>
    <label>Counted (${esc(i.unit)})<input name="count" type="number" step="any" min="0" value="${esc(i.stock)}"></label>
    <div class="row-actions"><button class="btn small line" data-cancel>Cancel</button><button class="btn small saffron" data-savecount>Save count</button></div></div>`;
  const low = isLow(i);
  const pct = Math.max(4, Math.min(100, Math.round((Number(i.stock) / Math.max(1, Number(i.reorder) * 2)) * 100)));
  return `<div id="item-${esc(i.id)}" class="ic ${low ? 'low' : ''}">
    <div class="ic-top"><div class="ic-pic">${itemIcon(i.name)}</div><div class="ic-nm"><b>${esc(i.name)}</b><small>${esc(supName(i.supplier))}</small></div></div>
    <div class="ic-q"><b>${esc(i.stock)}</b><span>${esc(i.unit)}</span>${low ? '<em>Reorder</em>' : ''}</div>
    <div class="ic-bar"><i style="width:${pct}%"></i></div>
    <div class="ic-foot ic-row"><span>Reorder at ${esc(i.reorder)} ${esc(i.unit)}</span><div class="ic-act">${can('manager') ? `<button class="ib" title="Edit" aria-label="Edit ${esc(i.name)}" data-edit="${esc(i.id)}">${PEN}</button><button class="ib" title="Delete" aria-label="Delete ${esc(i.name)}" data-del="${esc(i.id)}">${BIN}</button>` : `<button class="btn small line" data-count="${esc(i.id)}">Count</button>`}</div></div>
  </div>`;
}
function editCard(i: any = {}) {
  const opts = D.suppliers.map((s) => `<option value="${esc(s.id)}" ${s.id === i.supplier ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  return `<div class="ic edit" data-id="${esc(i.id || '')}">
    <label>Item<input name="name" value="${esc(i.name || '')}" placeholder="e.g. Paneer"></label>
    <div class="ed2"><label>In stock<input name="stock" type="number" step="any" value="${esc(i.stock ?? '')}"></label><label>Unit<input name="unit" value="${esc(i.unit || 'kg')}"></label></div>
    <label>Reorder at<input name="reorder" type="number" step="any" value="${esc(i.reorder ?? '')}"></label>
    <label>Supplier<select name="supplier"><option value="">None</option>${opts}</select></label>
    <div class="row-actions"><button class="btn small line" data-cancel>Cancel</button><button class="btn small saffron" data-save>Save</button></div>
  </div>`;
}
function supCard(s: any) {
  if (s.source === 'google_places') return placeSupplierCard(s);
  const p = Math.round((s.onTime || 0) * 100);
  return `<div class="sc2"><div class="sc2-top"><div class="av">${initials(s.name)}</div><div class="ic-nm"><b>${esc(s.name)}</b><small>${esc(s.area || '')}</small></div><div class="pct ${p >= 90 ? 'ok' : p >= 80 ? 'mid' : 'neg'}">${p}%</div></div>
    <div class="ic-bar ok"><i style="width:${p}%"></i></div>
    <div class="ic-foot">On time across ${esc(s.deliveries || 0)} deliveries</div><div class="ic-foot">${esc(s.priceNote || '')}</div></div>`;
}
function orderRow(o: any) {
  const mgr = can('manager');
  const receive = mgr ? `<button class="btn small" data-receive="${esc(o.id)}">Receive delivery</button>` : '<span class="st">On its way</span>';
  const st = o.status === 'approved' ? receive : o.status === 'pending' ? (mgr ? `<div class="row-actions"><button class="btn small" data-approve="${esc(o.id)}">Approve</button><button class="btn small line" data-reject="${esc(o.id)}">Reject</button></div>` : '<span class="st">Awaiting approval</span>')
    : `<span class="st ${o.status === 'delivered' ? 'ok' : 'low'}">${esc(o.status[0].toUpperCase() + o.status.slice(1))}</span>`;
  const first = o.lines?.[0]?.name;
  return `<article class="or order-slip">
    <div class="ic-pic" aria-hidden="true">${first ? itemIcon(first) : NAV_IC.orders}</div>
    <div class="ic-nm">
      <b>${esc(supName(o.supplier))}</b>
      <div class="order-lines">${lines(o)}</div>
      <small>${when(o.createdAt)}</small>
    </div>
    <div class="or-amt">${rs(o.total)}</div>
    <div class="order-action">${st}</div>
  </article>`;
}

let game: ReturnType<typeof createCafe> | undefined;
let showItem = '';
let deliveriesFirst = false;
let toastTimer = 0;

function announce(text: string) {
  const toast = document.getElementById('notice')!;
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.hidden = true, 3500);
}

function mountFloor(org: string) {
  const icons: Record<string, string> = {
    'Rotate left': 'M4 5v6h6 M4 11a8 8 0 1 1 1 6',
    'Rotate right': 'M20 5v6h-6 M20 11a8 8 0 1 0-1 6',
    'Zoom in': 'M5 12h14M12 5v14',
    'Zoom out': 'M5 12h14',
    'Reset view': 'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6M10 12h4M12 10v4',
    'Evening': 'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
    'How to play': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9a2.5 2.5 0 1 1 4 2l-1.5 1.5v.5M12 16.5h.01',
    'Simple view': 'M4 5h16v14H4zM4 9h16M9 9v10',
  };
  main.innerHTML = `<div class="floor">
    <canvas id="restaurant" tabindex="0" aria-label="Explore the café. Arrow keys rotate, plus and minus zoom, Home resets the camera."></canvas>
    <div id="tip" hidden></div><div id="notice" role="status" hidden></div>
    <div class="camera" role="group" aria-label="View controls">${Object.entries(icons).map(([label,path]) =>
      `<button title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></button>`).join('')}
    </div>
    <button id="venue" title="Themes" aria-haspopup="dialog" aria-controls="themes" hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10 5 4h14l2 6M4 13v7h16v-7M9 20v-6h6v6M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M9 10l1-6m5 6-1-6"/></svg>
      <span></span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
    </button>
    <div id="guide" hidden>
      <b>Explore your café</b>
      <p>Pick an item on a shelf to check stock, the register to review orders, or the driver to receive a delivery.</p>
      <p>Tap the floor to call the cat. Try the bell, equipment and lights, too.</p>
      <p class="mouse-help">Drag to rotate. Shift-drag to move. Scroll to zoom.</p>
      <p class="touch-help">Pinch to zoom. Pan with two fingers or swipe in portrait. Use the arrows to rotate.</p>
    </div>
    <dialog id="themes" aria-labelledby="theme-title">
      <div class="chooser">
        <div class="chooser-head"><h2 id="theme-title">Restaurant themes</h2><button aria-label="Close themes">×</button></div>
        <div class="venues">${Object.entries(themes).map(([id,style]) =>
          `<button data-theme="${id}">
            <img width="448" height="252" src="/venues/${id}.webp" alt="">
            <strong>${style.name}</strong><small>${style.description}</small>
          </button>`).join('')}
        </div>
      </div>
    </dialog>
    <a href="#orders" class="spend"></a>
    <nav class="stations" aria-label="Restaurant stations"></nav>
    <div class="floor-status" role="status">Setting the tables…</div>
  </div>`;
  const status = main.querySelector<HTMLElement>('.floor-status')!;
  const picker = main.querySelector<HTMLDialogElement>('#themes')!;
  const trigger = main.querySelector<HTMLButtonElement>('#venue')!;
  const button = (name: string) => main.querySelector<HTMLButtonElement>(`button[title="${name}"]`)!;
  const key = 'stockbolo:theme:' + org;
  const choose = (theme: Venue) => {
    game?.style(theme);
    document.body.dataset.venue = theme;
    trigger.querySelector('span')!.textContent = themes[theme].name;
    trigger.setAttribute('aria-label', 'Change restaurant theme, currently ' + themes[theme].name);
    trigger.hidden = false;
    picker.querySelectorAll<HTMLElement>('[data-theme]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.theme === theme)));
    picker.close();
  };
  const guide = document.getElementById('guide')!;
  const showThemes = () => {
    guide.hidden = true;
    picker.showModal();
    picker.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
  };
  button('How to play').onclick = () => guide.hidden = !guide.hidden;
  picker.querySelector<HTMLButtonElement>('.chooser-head button')!.onclick = () => picker.close();
  picker.onclick = event => { if (event.target === picker) picker.close(); };
  picker.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach(b => b.onclick = () => {
    const theme = b.dataset.theme ?? null;
    if (!isVenue(theme)) return;
    clearTimeout(toastTimer);
    document.getElementById('notice')!.hidden = true;
    try { choose(theme); } catch (error) { console.error(error); fallback(); return; }
    try { localStorage.setItem(key,theme); } catch { /* private browsing */ }
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') guide.hidden = true; });
  main.addEventListener('pointerdown', e => {
    if (!(e.target as Element).closest('#guide, button[title="How to play"]')) guide.hidden = true;
  });
  const canvas = document.getElementById('restaurant') as HTMLCanvasElement;
  let saved: string | null = null;
  try { saved = localStorage.getItem(key); } catch { /* private browsing */ }
  const initial = isVenue(saved) ? saved : 'courtyard';
  // Deep links can open a station before the lazy-loaded renderer is ready.
  document.body.dataset.venue = initial;
  trigger.onclick = showThemes;
  const tier = gpuTier();
  const fallback = (why = '3D is turned off on this device') => {
    game?.stop();
    game = undefined;
    main.querySelector('.floor')!.classList.add('flat');
    status.hidden = false;
    status.innerHTML = `${why}. Use the stations below to manage your café.${tier !== 'none' || why.startsWith('3D is turned off') ? ' <button class="link" id="try3d">Show 3D</button>' : ''}`;
    document.getElementById('try3d')?.addEventListener('click', () => { try { localStorage.removeItem('stockbolo:3d'); } catch {} location.reload(); });
    main.querySelector<HTMLElement>('.camera')!.hidden = true;
    guide.hidden = true;
    document.getElementById('tip')!.hidden = true;
    const current = document.body.dataset.venue ?? null;
    choose(isVenue(current) ? current : initial);
  };
  canvas.addEventListener('webglcontextlost', () => fallback('3D stopped on this device'));
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  button('Simple view').onclick = () => { try { localStorage.setItem('stockbolo:3d', 'off'); } catch {} fallback(); };
  if (tier === 'none') {
    let off = false;
    try { off = localStorage.getItem('stockbolo:3d') === 'off'; } catch {}
    fallback(off ? '3D is turned off on this device' : 'This device can’t show the 3D café');
    return;
  }
  import('./cafe').then(({createCafe}) => {
    if (!canvas.isConnected) return;
    game = createCafe(canvas,document.getElementById('tip')!,{
      announce,
      lighting: evening => button('Evening').setAttribute('aria-pressed',String(evening)),
      tooSlow: () => fallback('3D was too slow on this device'),
      navigate(action) {
        if (action === 'theme') return showThemes();
        if (action.startsWith('item:')) {
          showItem = action.slice(5);
          location.hash = 'inventory';
        } else if (action === 'deliveries') {
          deliveriesFirst = true;
          location.hash = 'orders';
        } else location.hash = action;
      },
    }, tier);
    choose(initial);
    button('Rotate left').onclick = () => game?.orbit(-.34,0);
    button('Rotate right').onclick = () => game?.orbit(.34,0);
    button('Zoom in').onclick = () => game?.zoom(1.24);
    button('Zoom out').onclick = () => game?.zoom(1/1.24);
    button('Reset view').onclick = () => game?.reset();
    button('Evening').onclick = () => game?.timeOfDay();
    game.sync(D.items,D.orders.filter(o => o.status === 'approved').length,tab,false);
    game.start();
    status.hidden = true;
  }).catch(error => { console.error(error); fallback('This device can’t show the 3D café'); });
}

async function loadTeam() {
  try { T = await api('/api/account?op=team'); }
  catch (e: any) { T = { members: [], invites: [] }; announce(e.message); }
  render();
}

function teamBody() {
  const owner = can('owner');
  const owners = T!.members.filter((m) => m.role === 'owner').length;
  const roleSel = (m: any) => {
    const lastOwner = m.role === 'owner' && owners <= 1;
    return `<select data-role="${esc(m.email)}" aria-label="Role for ${esc(m.email)}" ${lastOwner ? 'disabled title="A café needs at least one owner"' : ''}>
      ${['owner', 'manager', 'staff'].map((r) => `<option value="${r}" ${r === m.role ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>`;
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
      <select name="role" aria-label="Role">${['staff', 'manager', 'owner'].map((r) => `<option value="${r}">${ROLE_LABEL[r]}</option>`).join('')}</select>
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

function render(receipt?: string) {
  const low = D.items.filter(isLow);
  const pending = D.orders.filter((o) => o.status === 'pending');
  const incoming = D.orders.filter(o => o.status === 'approved');
  const spend = D.orders.filter(o => ['approved', 'delivered'].includes(o.status)).reduce((a, o) => a + (o.total || 0), 0);
  const stations = [
    { key: 'inventory', label: 'Inventory', detail: low.length ? `${low.length} low · ${D.items.length} total` : `${D.items.length} items`, alert: low.length },
    { key: 'orders', label: 'Orders', detail: pending.length ? `${pending.length} to approve` : incoming.length ? `${incoming.length} to receive` : `${D.orders.length} orders`, alert: pending.length },
    { key: 'suppliers', label: 'Suppliers', detail: `${D.suppliers.length} listed`, alert: 0 },
    { key: 'team', label: 'Team', detail: T ? `${T.members.length} ${T.members.length === 1 ? 'person' : 'people'}` : ROLE_LABEL[ME?.role] || 'Members', alert: 0 },
  ];
  main.querySelector('.spend')!.innerHTML = `<span>Approved </span>spend <b>${rs(spend)}</b>`;
  const nav = main.querySelector('.stations')!;
  nav.innerHTML = stations.map(({key,label,detail,alert}) =>
    `<a class="station" href="#${key}" id="station-${key}" aria-haspopup="dialog">
      ${NAV_IC[key]}<span>${label}<small class="${alert ? 'attention' : ''}">${detail}</small></span>
    </a>`).join('');
  if (tab !== 'orders') deliveriesFirst = false;
  const active = deliveriesFirst ? [...incoming,...pending] : [...pending,...incoming];
  const items = [...D.items].sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || String(a.name).localeCompare(b.name));
  const sups = [...D.suppliers].sort((a, b) => (b.onTime || 0) - (a.onTime || 0));
  let body = '';
  let summary = '';
  if (tab === 'inventory') {
    summary = `<span><b>${D.items.length}</b> ${D.items.length === 1 ? 'item' : 'items'} · <b>${low.length}</b> low</span>
      ${can('manager') ? '<button class="btn saffron small" id="add">Add item</button>' : '<span>Tap Count to update stock</span>'}`;
    body = `<div class="grid">${editing === 'new' ? editCard() : ''}${items.map(itemCard).join('') || (editing ? '' : '<p class="muted">No items yet.</p>')}</div>`;
  }
  if (tab === 'orders') {
    summary = `<span><b>${pending.length}</b> awaiting approval</span><span><b>${incoming.length}</b> to receive</span>
      <span><b>${rs(spend)}</b> approved</span>`;
    const archive = D.orders.filter(o => !['pending', 'approved'].includes(o.status));
    body = `<div class="list">${[...active, ...archive].map(orderRow).join('') || '<p class="muted">No orders yet.</p>'}</div>`;
  }
  if (tab === 'suppliers') {
    summary = '<span>Ranked by on-time deliveries</span>';
    body = `<div class="grid">${sups.map(supCard).join('') || '<p class="muted">No suppliers yet.</p>'}</div><section class="nearby" id="nearby"></section>`;
  }
  if (tab === 'team') {
    if (!T) {
      body = '<p class="muted">Loading the team…</p>';
      loadTeam();
    } else {
      summary = `<span><b>${T.members.length}</b> ${T.members.length === 1 ? 'member' : 'members'}${can('owner') ? '' : ' · only owners can change the team'}</span>`;
      body = teamBody();
    }
  }
  const oldDialog = main.querySelector('dialog.ledger');
  // A modal makes outside status messages inert. Keep the live region with
  // whichever surface is active, including when the book is re-rendered.
  const notice = document.getElementById('notice')!;
  if (oldDialog) main.querySelector('.floor')!.append(notice);
  const sameStation = oldDialog?.getAttribute('data-book') === tab;
  const scroll = sameStation ? oldDialog?.querySelector('.dash')?.scrollTop : 0;
  oldDialog?.remove();
  game?.sync(D.items, incoming.length, tab, !!receipt, showItem);
  if (receipt) announce(receipt);
  if (!body) return;
  const entering = !sameStation;
  const venue = document.body.dataset.venue ?? null;
  const station = stations.find(s => s.key === tab)!;
  const dialog = document.createElement('dialog');
  dialog.className = entering ? 'ledger arriving' : 'ledger';
  dialog.setAttribute('aria-labelledby', 'stationTitle');
  dialog.dataset.book = station.key;
  dialog.innerHTML = `${ledgerHeader(isVenue(venue) ? venue : 'courtyard', ME.org.name, station.label, summary)}
    <div class="dash">${body}</div>`;
  dialog.append(notice);
  main.append(dialog);
  const leave = () => {
    history.replaceState(null, '', '#overview');
    navigate();
  };
  dialog.querySelector('button.leave')!.addEventListener('click', leave);
  dialog.oncancel = leave;
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) leave();
  };
  dialog.showModal();
  const page = dialog.querySelector('.dash')!;
  page.scrollTop = scroll ?? 0;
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
  wire();
  const nearby = dialog.querySelector<HTMLElement>('#nearby');
  if (nearby) mountNearby(nearby, { role: ME.role, known: D.suppliers.map((s) => s.id), onAdded: async (name) => { D = await api('/api/account?op=data'); render(`${name} added as a supplier`); } });
}

function wire() {
  const $ = (s: string) => main.querySelectorAll<HTMLElement>(s);
  const add = document.getElementById('add'); if (add) add.onclick = () => { editing = 'new'; render(); };
  $('[data-edit]').forEach((b) => b.onclick = () => { editing = b.dataset.edit!; render(); });
  $('[data-cancel]').forEach((b) => b.onclick = () => { editing = null; render(); });
  $('[data-count]').forEach((b) => b.onclick = () => { editing = 'count:' + b.dataset.count; render(); });
  $('[data-savecount]').forEach((b) => b.onclick = async () => {
    const card = b.closest<HTMLElement>('[data-count-id]')!;
    const stock = (card.querySelector('[name=count]') as HTMLInputElement).value;
    try { await api('/api/account?op=count', { method: 'POST', body: JSON.stringify({ id: card.dataset.countId, stock }) }); editing = null; await load(); announce('Stock count saved'); }
    catch (e: any) { alert(e.message); }
  });
  const post = async (op: string, payload: any, done?: string) => {
    try { await api(`/api/account?op=${op}`, { method: 'POST', body: JSON.stringify(payload) }); T = null; if (done) announce(done); render(); }
    catch (e: any) { alert(e.message); render(); }
  };
  const form = document.getElementById('inviteForm') as HTMLFormElement | null;
  if (form) form.onsubmit = async (e) => {
    e.preventDefault();
    const email = (form.elements.namedItem('email') as HTMLInputElement).value.trim();
    const role = (form.elements.namedItem('role') as HTMLSelectElement).value;
    try {
      const r = await api('/api/account?op=invite', { method: 'POST', body: JSON.stringify({ email, role }) });
      lastInvite = { email, link: inviteLink(r.token) }; T = null; render();
    } catch (err: any) { alert(err.message); }
  };
  $('[data-copy]').forEach((b) => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy!); b.textContent = 'Copied'; }
    catch { prompt('Copy this invite link', b.dataset.copy!); }
  });
  $('[data-revoke]').forEach((b) => b.onclick = () => { if (confirm('Revoke this invite? The link will stop working.')) post('revokeInvite', { token: b.dataset.revoke }, 'Invite revoked'); });
  main.querySelectorAll<HTMLSelectElement>('[data-role]').forEach((sel) => sel.onchange = () => {
    const self = sel.dataset.role === ME.user.email;
    if (self && sel.value !== 'owner' && !confirm('Give up owner rights? Only another owner can give them back.')) { sel.value = 'owner'; return; }
    post('setRole', { email: sel.dataset.role, role: sel.value }, 'Role updated').then(() => { if (self) location.reload(); });
  });
  $('[data-remove]').forEach((b) => b.onclick = () => {
    const self = b.dataset.remove === ME.user.email;
    if (!confirm(self ? 'Leave this café? You will lose access.' : `Remove ${b.dataset.remove} from the café?`)) return;
    post('removeMember', { email: b.dataset.remove }, 'Removed from the team').then(() => { if (self) location.reload(); });
  });
  const rename = document.getElementById('rename');
  if (rename) rename.onclick = async () => {
    const name = (main.querySelector('[name=orgName]') as HTMLInputElement).value.trim();
    await post('renameOrg', { name }, 'Café renamed'); ME.org.name = name;
    document.getElementById('subtitle')!.textContent = `${name} · ${ROLE_LABEL[ME.role]}`;
    const heading = main.querySelector('.book-name span');
    if (heading) heading.textContent = name;
  };
  const del = document.getElementById('delOrg');
  if (del) del.onclick = async () => {
    const typed = prompt(`This deletes ${ME.org.name} for everyone. Type the café name to confirm.`);
    if (typed === null) return;
    try { await api('/api/account?op=deleteOrg', { method: 'POST', body: JSON.stringify({ confirm: typed }) }); location.hash = ''; location.reload(); }
    catch (e: any) { alert(e.message); }
  };
  $('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this item?')) return;
    await api('/api/account?op=delItem', { method: 'POST', body: JSON.stringify({ id: b.dataset.del }) }); load();
  });
  $('[data-save]').forEach((b) => b.onclick = async () => {
    const tr = b.closest<HTMLElement>('[data-id]')!;
    const v = (n: string) => (tr.querySelector(`[name=${n}]`) as HTMLInputElement).value;
    try {
      await api('/api/account?op=item', { method: 'POST', body: JSON.stringify({ id: tr.dataset.id || undefined, name: v('name'), unit: v('unit'), stock: v('stock'), reorder: v('reorder'), supplier: v('supplier') }) });
      editing = null; load();
    } catch (e: any) { alert(e.message); }
  });
  main.querySelectorAll<HTMLButtonElement>('[data-receive]').forEach(button => {
    button.onclick = async () => {
      const order = D.orders.find(o => o.id === button.dataset.receive);
      const supplier = supName(order.supplier);
      if (!confirm(`Receive all items from ${supplier} and add them to inventory?`)) return;
      button.disabled = true;
      try {
        await api('/api/account?op=receive', { method: 'POST', body: JSON.stringify({ id: order.id }) });
        D = await api('/api/account?op=data');
        if (button.isConnected) {
          history.replaceState(null, '', '#overview');
          previousStation = 'suppliers';
          tab = 'overview';
          render(`${supplier} · Delivery received and stock updated`);
        } else render();
      } catch (error) {
        button.disabled = false;
        alert((error as Error).message);
      }
    };
  });
  for (const st of ['approve', 'reject'] as const) $(`[data-${st}]`).forEach((b) => b.onclick = async () => {
    try {
      await api('/api/account?op=order', { method: 'POST', body: JSON.stringify({ id: b.dataset[st], status: st === 'approve' ? 'approved' : 'rejected' }) });
      await load();
    } catch (error) {
      alert((error as Error).message);
    }
  });
}

boot();
