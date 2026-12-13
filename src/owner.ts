// Owner dashboard (/owner): inventory, suppliers and orders for the signed-in owner's café.
import { signIn, signOut, api, esc, when } from './gauth';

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
const mockCard = (name: string, qty: string, pct: number, low = false) =>
  `<div class="mc ${low ? 'low' : ''}"><div class="mc-h"><b>${name}</b>${low ? '<span>Low</span>' : ''}</div><div class="mc-q">${qty}</div><div class="mc-bar"><i style="width:${pct}%"></i></div></div>`;

function signInScreen() {
  document.body.classList.add('signin');
  main.innerHTML = `<div class="split">
    <aside class="brandside">
      <div class="bs-top"><div class="mark">${MARK}</div><div class="name">StockBolo</div></div>
      <div class="bs-body">
        <h1>Just say it.<br> We’ll stock it.</h1>
        <ul class="perks">
          <li>${ICON.mic}<span>Count stock by voice in Hindi, Marathi or Hinglish</span></li>
          <li>${ICON.truck}<span>Picks the supplier who delivers on time</span></li>
          <li>${ICON.check}<span>Nothing is ordered without your approval</span></li>
        </ul>
        <div class="mock" aria-hidden="true">
          ${mockCard('Paneer', '2 kg', 25, true)}${mockCard('Doodh (milk)', '18 L', 60)}${mockCard('Tamatar', '9 kg', 60)}${mockCard('Hari mirch', '0.5 kg', 25, true)}
        </div>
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

async function boot() {
  signInScreen();
  await signIn(document.getElementById('gbtn')!);
  document.body.classList.remove('signin');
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

function itemRow(i: any) {
  if (editing === i.id) return editRow(i);
  return `<tr class="${isLow(i) ? 'low' : ''}"><td><b>${esc(i.name)}</b></td><td class="num">${esc(i.stock)} ${esc(i.unit)}</td><td class="num">${esc(i.reorder)} ${esc(i.unit)}</td>
    <td>${esc(supName(i.supplier))}</td><td>${isLow(i) ? '<span class="tag low">Low stock</span>' : '<span class="tag ok">OK</span>'}</td>
    <td><div class="row-actions"><button class="btn small line" data-edit="${i.id}">Edit</button><button class="btn small line" data-del="${i.id}">Delete</button></div></td></tr>`;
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
  const spend = D.orders.filter((o) => o.status === 'approved').reduce((a, o) => a + (o.total || 0), 0);
  main.innerHTML = `
  <div class="stats">
    <div class="panel stat"><span>Items tracked</span><b>${D.items.length}</b></div>
    <div class="panel stat ${low.length ? 'warn' : ''}"><span>Low stock</span><b>${low.length}</b></div>
    <div class="panel stat"><span>Awaiting approval</span><b>${pending.length}</b></div>
    <div class="panel stat"><span>Approved spend</span><b>₹${spend.toLocaleString('en-IN')}</b></div>
  </div>
  <section class="panel card"><div class="panel-h"><h2>Inventory</h2><button class="btn saffron small" id="add">+ Add item</button></div>
    <div class="scroll"><table><thead><tr><th>Item</th><th>In stock</th><th>Reorder at</th><th>Preferred supplier</th><th>Status</th><th></th></tr></thead>
    <tbody>${editing === 'new' ? editRow() : ''}${D.items.map(itemRow).join('') || '<tr><td colspan="6" class="empty-row">No items yet.</td></tr>'}</tbody></table></div></section>
  <div class="two">
    <section class="panel card"><div class="panel-h"><h2>Orders</h2><span class="hint">Nothing is sent without your approval</span></div>
      <div class="scroll"><table><thead><tr><th>Supplier</th><th>Items</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>
      ${D.orders.map((o) => `<tr><td>${esc(supName(o.supplier))}<div class="muted">${when(o.createdAt)}</div></td>
        <td>${(o.lines || []).map((l: any) => `${esc(l.name)} ${esc(l.qty)} ${esc(l.unit)}`).join(', ')}</td><td class="num">₹${(o.total || 0).toLocaleString('en-IN')}</td>
        <td><span class="tag ${o.status === 'pending' ? 'pending' : o.status === 'approved' ? 'ok' : 'low'}">${esc(o.status)}</span></td>
        <td>${o.status === 'pending' ? `<div class="row-actions"><button class="btn small" data-approve="${o.id}">Approve</button><button class="btn small line" data-reject="${o.id}">Reject</button></div>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-row">No orders yet.</td></tr>'}
      </tbody></table></div></section>
    <section class="panel card"><div class="panel-h"><h2>Suppliers</h2><span class="hint">Price and punctuality</span></div><div class="sups">
      ${D.suppliers.map((s) => `<div class="sup"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(s.name)}</b><span class="tag ${s.onTime >= 0.9 ? 'ok' : s.onTime >= 0.8 ? 'pending' : 'low'}">${Math.round((s.onTime || 0) * 100)}% on time</span></div>
        <div class="muted">${esc(s.area || '')} · ${esc(s.deliveries || 0)} deliveries</div><div class="muted">${esc(s.priceNote || '')}</div><div class="bar"><i style="width:${Math.round((s.onTime || 0) * 100)}%"></i></div></div>`).join('') || '<p class="muted">No suppliers yet.</p>'}
    </div></section>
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
