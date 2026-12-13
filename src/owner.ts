// Owner dashboard (/owner): inventory, suppliers and orders for the signed-in owner's café.
import { signIn, signOut, api, esc, when, returning } from './gauth';

const main = document.getElementById('main')!;
const whoEl = document.getElementById('who')!;
let D: { items: any[]; suppliers: any[]; orders: any[] } = { items: [], suppliers: [], orders: [] };
let editing: string | null = null;

function gate(html: string) { main.innerHTML = `<section class="panel gate">${html}</section>`; }

const ICON = {
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  truck: '<svg viewBox="0 0 24 24"><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
};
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

// Placeholder in the dashboard's own shape while Google signs the owner in and the data loads.
function skeleton() {
  const bar = (w: string, h = 12) => `<i class="sk" style="width:${w};height:${h}px"></i>`;
  const card = () => `<div class="ic"><div class="ic-top">${bar('44px', 44)}<div class="ic-nm">${bar('70%', 14)}${bar('50%')}</div></div>${bar('40%', 24)}${bar('100%', 6)}</div>`;
  main.innerHTML = `<div class="shell" aria-busy="true" aria-label="Loading your dashboard"><nav class="side">${[0, 1, 2, 3].map(() => `<a>${bar('80%', 16)}</a>`).join('')}</nav>
    <div class="dash"><div class="kpis">${[0, 1, 2, 3].map(() => `<div>${bar('48px', 26)}${bar('100px')}</div>`).join('')}</div>
    <section class="blk">${bar('120px', 18)}<div class="grid">${[0, 1, 2].map(card).join('')}</div></section></div></div>`;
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
  try { me = await api('/api/account?op=me'); } catch (e: any) { return gate(`<p class="acc-err">${esc(e.message)}</p><button class="btn" onclick="location.reload()">Try again</button>`); }
  const av = me.user.picture ? `<img src="${esc(me.user.picture)}" referrerpolicy="no-referrer" alt="">` : `<span class="av sm">${esc((me.user.name || me.user.email || '?')[0].toUpperCase())}</span>`;
  whoEl.innerHTML = `<div class="pm"><button class="pm-btn" id="pmBtn" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu">${av}</button>
    <div class="pm-menu" id="pmMenu" role="menu" hidden>
      <div class="pm-id">${av}<div><b>${esc(me.user.name || me.org.name || '')}</b><small>${esc(me.user.email)}</small></div></div>
      ${me.isAdmin ? '<a role="menuitem" href="/admin">Admin</a>' : ''}
      <button role="menuitem" id="out">Sign out</button>
    </div></div>`;
  const btn = document.getElementById('pmBtn')!, menu = document.getElementById('pmMenu')!;
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', (e) => { if (!menu.contains(e.target as Node)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.getElementById('out')!.onclick = signOut;
  if (!me.org) return onboard(me.user.name);
  document.getElementById('subtitle')!.textContent = `Owner dashboard · ${me.org.name}`;
  await load();
}

function onboard(name: string) {
  gate(`<h1>Welcome, ${esc(name.split(' ')[0])}</h1><p>What's your café called? We'll set it up with a starter kitchen you can edit.</p>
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
  overview: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/></svg>',
  inventory: '<svg viewBox="0 0 24 24"><path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>',
  orders: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/></svg>',
  suppliers: '<svg viewBox="0 0 24 24"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
};
// Same pictures the kitchen screen uses, matched on the item's name.
const ICONS: [RegExp, string][] = [[/paneer/i, 'paneer'], [/doodh|milk/i, 'doodh'], [/dahi|curd/i, 'dahi'], [/butter|makhan/i, 'butter'], [/ghee/i, 'ghee'], [/cream|malai/i, 'cream'],
  [/atta|flour/i, 'atta'], [/maida/i, 'maida'], [/chawal|rice/i, 'chawal'], [/tamatar|tomato/i, 'tamatar'], [/pyaaz|onion/i, 'pyaaz'], [/aloo|potato/i, 'aloo'],
  [/adrak|ginger/i, 'adrak'], [/mirch|chil/i, 'mirchi'], [/oil|tel/i, 'tel'], [/cheeni|sugar/i, 'cheeni']];
const itemIcon = (name: string) => { const m = ICONS.find(([r]) => r.test(name)); return m ? `<img src="/items/${m[1]}.png" alt="">` : `<span class="ini">${esc((name || '?')[0])}</span>`; };
const initials = (n: string) => esc((n || '?').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase());
const rs = (n: number) => '₹' + (n || 0).toLocaleString('en-IN');
const lines = (o: any) => (o.lines || []).map((l: any) => `${esc(l.name)} ${esc(l.qty)} ${esc(l.unit)}`).join(', ');
let tab = (location.hash.slice(1) || 'overview');
if (!NAV_IC[tab]) tab = 'overview';

function itemCard(i: any) {
  if (editing === i.id) return editCard(i);
  const low = isLow(i);
  const pct = Math.max(4, Math.min(100, Math.round((Number(i.stock) / Math.max(1, Number(i.reorder) * 2)) * 100)));
  return `<div class="ic ${low ? 'low' : ''}">
    <div class="ic-top"><div class="ic-pic">${itemIcon(i.name)}</div><div class="ic-nm"><b>${esc(i.name)}</b><small>${esc(supName(i.supplier))}</small></div></div>
    <div class="ic-q"><b>${esc(i.stock)}</b><span>${esc(i.unit)}</span>${low ? '<em>Reorder</em>' : ''}</div>
    <div class="ic-bar"><i style="width:${pct}%"></i></div>
    <div class="ic-foot ic-row"><span>Reorder at ${esc(i.reorder)} ${esc(i.unit)}</span><div class="ic-act"><button class="ib" title="Edit" aria-label="Edit ${esc(i.name)}" data-edit="${i.id}">${PEN}</button><button class="ib" title="Delete" aria-label="Delete ${esc(i.name)}" data-del="${i.id}">${BIN}</button></div></div>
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
  const p = Math.round((s.onTime || 0) * 100);
  return `<div class="sc2"><div class="sc2-top"><div class="av">${initials(s.name)}</div><div class="ic-nm"><b>${esc(s.name)}</b><small>${esc(s.area || '')}</small></div><div class="pct ${p >= 90 ? 'ok' : p >= 80 ? 'mid' : 'neg'}">${p}%</div></div>
    <div class="ic-bar ok"><i style="width:${p}%"></i></div>
    <div class="ic-foot">On time across ${esc(s.deliveries || 0)} deliveries</div><div class="ic-foot">${esc(s.priceNote || '')}</div></div>`;
}
function orderRow(o: any) {
  const st = o.status === 'pending' ? `<div class="row-actions"><button class="btn small" data-approve="${o.id}">Approve</button><button class="btn small line" data-reject="${o.id}">Reject</button></div>`
    : `<span class="st ${o.status === 'approved' ? 'ok' : 'low'}">${o.status === 'approved' ? 'Approved' : esc(o.status[0].toUpperCase() + o.status.slice(1))}</span>`;
  return `<div class="or"><div class="av">${initials(supName(o.supplier))}</div><div class="ic-nm"><b>${esc(supName(o.supplier))}</b><small>${lines(o)} · ${when(o.createdAt)}</small></div><div class="or-amt">${rs(o.total)}</div>${st}</div>`;
}

function render() {
  const low = D.items.filter(isLow);
  const pending = D.orders.filter((o) => o.status === 'pending');
  const spend = D.orders.filter((o) => o.status === 'approved').reduce((a, o) => a + (o.total || 0), 0);
  const nav = (k: string, label: string, n?: number) => `<a href="#${k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${NAV_IC[k]}<span>${label}</span>${n ? `<em>${n}</em>` : ''}</a>`;
  const items = [...D.items].sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || String(a.name).localeCompare(b.name));
  const sups = [...D.suppliers].sort((a, b) => (b.onTime || 0) - (a.onTime || 0));
  let body = '';
  if (tab === 'overview') body = `
    ${pending.length ? `<section class="waiting"><h2>${pending.length === 1 ? 'One order is waiting for you' : `${pending.length} orders are waiting for you`}</h2>${pending.map(orderRow).join('')}</section>` : ''}
    <div class="kpis">
      <div><b>${D.items.length}</b><span>Items tracked</span></div>
      <div><b class="${low.length ? 'neg' : ''}">${low.length}</b><span>Need reordering</span></div>
      <div><b>${pending.length}</b><span>Awaiting approval</span></div>
      <div><b>${rs(spend)}</b><span>Approved spend</span></div>
    </div>
    <section class="blk"><div class="blk-h"><h2>Running low</h2><a class="more" href="#inventory" data-tab="inventory">All inventory</a></div>
      <div class="grid">${low.map(itemCard).join('') || '<p class="muted">Everything is above its reorder level.</p>'}</div></section>
    <section class="blk"><div class="blk-h"><h2>Best suppliers</h2><a class="more" href="#suppliers" data-tab="suppliers">All suppliers</a></div>
      <div class="grid">${sups.slice(0, 3).map(supCard).join('')}</div></section>`;
  if (tab === 'inventory') body = `<section class="blk"><div class="blk-h"><h2>Inventory</h2><button class="btn saffron small" id="add">Add item</button></div>
      <div class="grid">${editing === 'new' ? editCard() : ''}${items.map(itemCard).join('') || '<p class="muted">No items yet.</p>'}</div></section>`;
  if (tab === 'orders') body = `<section class="blk"><div class="blk-h"><h2>Orders</h2><span class="hint">Nothing is sent without your approval</span></div>
      <div class="list">${D.orders.map(orderRow).join('') || '<p class="muted">No orders yet.</p>'}</div></section>`;
  if (tab === 'suppliers') body = `<section class="blk"><div class="blk-h"><h2>Suppliers</h2><span class="hint">Ranked by punctuality, then price</span></div>
      <div class="grid">${sups.map(supCard).join('') || '<p class="muted">No suppliers yet.</p>'}</div></section>`;
  main.innerHTML = `<div class="shell"><nav class="side">${nav('overview', 'Overview')}${nav('inventory', 'Inventory', low.length)}${nav('orders', 'Orders', pending.length)}${nav('suppliers', 'Suppliers')}</nav><div class="dash">${body}</div></div>`;
  wire();
}

function wire() {
  const $ = (s: string) => main.querySelectorAll<HTMLElement>(s);
  const add = document.getElementById('add'); if (add) add.onclick = () => { editing = 'new'; render(); };
  $('[data-tab]').forEach((a) => a.onclick = (e) => { e.preventDefault(); tab = a.dataset.tab!; editing = null; history.replaceState(null, '', '#' + tab); render(); window.scrollTo(0, 0); });
  $('[data-edit]').forEach((b) => b.onclick = () => { editing = b.dataset.edit!; render(); });
  $('[data-cancel]').forEach((b) => b.onclick = () => { editing = null; render(); });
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
  for (const st of ['approve', 'reject'] as const) $(`[data-${st}]`).forEach((b) => b.onclick = async () => {
    await api('/api/account?op=order', { method: 'POST', body: JSON.stringify({ id: b.dataset[st], status: st === 'approve' ? 'approved' : 'rejected' }) }); load();
  });
}

boot();
