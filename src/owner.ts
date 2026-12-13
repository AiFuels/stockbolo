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
  const row = () => `<tr><td>${bar('60%')}</td><td>${bar('40%')}</td><td>${bar('40%')}</td><td>${bar('70%')}</td><td>${bar('50%')}</td><td></td></tr>`;
  main.innerHTML = `<div class="dash" aria-busy="true" aria-label="Loading your dashboard">
    <div class="kpis">${[0, 1, 2, 3].map(() => `<div>${bar('48px', 26)}${bar('100px')}</div>`).join('')}</div>
    <section class="blk"><div class="blk-h">${bar('110px', 18)}</div>
      <table class="inv"><thead><tr><th>Item</th><th>In stock</th><th>Reorder at</th><th>Supplier</th><th>Status</th><th></th></tr></thead><tbody>${[0, 1, 2, 3, 4].map(row).join('')}</tbody></table></section>
    <section class="blk"><div class="blk-h">${bar('100px', 18)}</div><div class="sups">${[0, 1, 2].map(() => `<div class="sup">${bar('70%', 14)}${bar('100%', 6)}${bar('80%')}</div>`).join('')}</div></section>
  </div>`;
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
  whoEl.innerHTML = `<div class="who">${me.user.picture ? `<img src="${esc(me.user.picture)}" referrerpolicy="no-referrer" alt="">` : ''}<span>${esc(me.user.email)}</span></div>
    ${me.isAdmin ? '<a class="ghost" href="/admin" style="display:inline-flex;align-items:center;text-decoration:none">Admin</a>' : ''}
    <button class="ghost" id="out">Sign out</button>`;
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
function itemRow(i: any) {
  if (editing === i.id) return editRow(i);
  const low = isLow(i);
  return `<tr><td class="iname">${esc(i.name)}</td><td class="num ${low ? 'neg' : ''}">${esc(i.stock)} <small>${esc(i.unit)}</small></td><td class="num dimn">${esc(i.reorder)} <small>${esc(i.unit)}</small></td>
    <td class="dimn">${esc(supName(i.supplier))}</td><td>${low ? '<span class="st low">Reorder</span>' : '<span class="st ok">OK</span>'}</td>
    <td><div class="row-actions"><button class="ib" title="Edit" aria-label="Edit ${esc(i.name)}" data-edit="${i.id}">${PEN}</button><button class="ib" title="Delete" aria-label="Delete ${esc(i.name)}" data-del="${i.id}">${BIN}</button></div></td></tr>`;
}
function editRow(i: any = {}) {
  const opts = D.suppliers.map((s) => `<option value="${esc(s.id)}" ${s.id === i.supplier ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  return `<tr class="edit" data-id="${esc(i.id || '')}"><td><input name="name" value="${esc(i.name || '')}" placeholder="Item"></td>
    <td><input name="stock" type="number" step="any" value="${esc(i.stock ?? '')}" placeholder="Stock"></td>
    <td><input name="reorder" type="number" step="any" value="${esc(i.reorder ?? '')}" placeholder="Reorder at"></td>
    <td><select name="supplier"><option value="">—</option>${opts}</select></td>
    <td><input name="unit" value="${esc(i.unit || 'kg')}" placeholder="Unit" style="width:70px"></td>
    <td><div class="row-actions"><button class="btn small saffron" data-save>Save</button><button class="btn small line" data-cancel>Cancel</button></div></td></tr>`;
}

function render() {
  const low = D.items.filter(isLow);
  const pending = D.orders.filter((o) => o.status === 'pending');
  const past = D.orders.filter((o) => o.status !== 'pending');
  const spend = D.orders.filter((o) => o.status === 'approved').reduce((a, o) => a + (o.total || 0), 0);
  const lines = (o: any) => (o.lines || []).map((l: any) => `${esc(l.name)} ${esc(l.qty)} ${esc(l.unit)}`).join(', ');
  const rs = (n: number) => '₹' + (n || 0).toLocaleString('en-IN');
  main.innerHTML = `<div class="dash">
  ${pending.length ? `<section class="waiting">
    <h2>${pending.length === 1 ? 'One order is waiting for you' : `${pending.length} orders are waiting for you`}</h2>
    ${pending.map((o) => `<div class="wo"><div class="wo-main"><b>${esc(supName(o.supplier))}</b><span>${lines(o)}</span></div>
      <div class="wo-amt">${rs(o.total)}</div>
      <div class="row-actions"><button class="btn" data-approve="${o.id}">Approve</button><button class="btn line" data-reject="${o.id}">Reject</button></div></div>`).join('')}
  </section>` : ''}
  <div class="kpis">
    <div><b>${D.items.length}</b><span>Items tracked</span></div>
    <div><b class="${low.length ? 'neg' : ''}">${low.length}</b><span>Need reordering</span></div>
    <div><b>${pending.length}</b><span>Awaiting approval</span></div>
    <div><b>${rs(spend)}</b><span>Approved spend</span></div>
  </div>
  <section class="blk"><div class="blk-h"><h2>Inventory</h2><button class="btn saffron small" id="add">Add item</button></div>
    <div class="scroll"><table class="inv"><thead><tr><th>Item</th><th>In stock</th><th>Reorder at</th><th>Supplier</th><th>Status</th><th></th></tr></thead>
    <tbody>${editing === 'new' ? editRow() : ''}${D.items.map(itemRow).join('') || '<tr><td colspan="6" class="empty-row">No items yet.</td></tr>'}</tbody></table></div></section>
  <section class="blk"><div class="blk-h"><h2>Suppliers</h2><span class="hint">Ranked by punctuality, then price</span></div><div class="sups">
    ${[...D.suppliers].sort((a, b) => (b.onTime || 0) - (a.onTime || 0)).map((s) => { const p = Math.round((s.onTime || 0) * 100); return `<div class="sup">
      <div class="sup-h"><b>${esc(s.name)}</b><span class="pct ${p >= 90 ? 'ok' : p >= 80 ? 'mid' : 'neg'}">${p}%</span></div>
      <div class="bar"><i style="width:${p}%"></i></div>
      <div class="muted">on time · ${esc(s.deliveries || 0)} deliveries · ${esc(s.area || '')}</div><div class="muted">${esc(s.priceNote || '')}</div></div>`; }).join('') || '<p class="muted">No suppliers yet.</p>'}
  </div></section>
  <section class="blk"><div class="blk-h"><h2>Order history</h2><span class="hint">Nothing is sent without your approval</span></div>
    <div class="scroll"><table class="hist"><tbody>
    ${past.map((o) => `<tr><td class="iname">${esc(supName(o.supplier))}</td><td class="dimn">${lines(o)}</td><td class="num">${rs(o.total)}</td><td><span class="st ${o.status === 'approved' ? 'ok' : 'low'}">${o.status === 'approved' ? 'Approved' : esc(o.status[0].toUpperCase() + o.status.slice(1))}</span></td><td class="dimn when">${when(o.createdAt)}</td></tr>`).join('') || '<tr><td class="empty-row">No past orders yet.</td></tr>'}
    </tbody></table></div></section>
  </div>`;
  wire();
}

function wire() {
  const $ = (s: string) => main.querySelectorAll<HTMLElement>(s);
  document.getElementById('add')!.onclick = () => { editing = 'new'; render(); };
  $('[data-edit]').forEach((b) => b.onclick = () => { editing = b.dataset.edit!; render(); });
  $('[data-cancel]').forEach((b) => b.onclick = () => { editing = null; render(); });
  $('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this item?')) return;
    await api('/api/account?op=delItem', { method: 'POST', body: JSON.stringify({ id: b.dataset.del }) }); load();
  });
  $('[data-save]').forEach((b) => b.onclick = async () => {
    const tr = b.closest('tr')!;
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
