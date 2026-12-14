// Super-admin page (/admin): every user and organisation. The server returns 403 to anyone not in ADMIN_EMAILS.
import { esc } from '../shared/text';
import { signIn, signOut, api, when } from './gauth';

const main = document.getElementById('main')!;
const whoEl = document.getElementById('who')!;
const gate = (html: string) => { main.innerHTML = `<section class="panel gate">${html}</section>`; };

async function boot() {
  gate(`<h1>Admins only</h1><p>Sign in with your developer Google account.</p><div id="gbtn"></div>`);
  await signIn(() => document.getElementById('gbtn')!);
  whoEl.innerHTML = `<a class="ghost" href="/" style="display:inline-flex;align-items:center;text-decoration:none">Café</a><button class="ghost" id="out">Sign out</button>`;
  document.getElementById('out')!.onclick = signOut;
  let d;
  try { d = await api('/api/admin'); }
  catch (e: any) { return gate(e.status === 403 ? `<h1>403</h1><p>This page is only for StockBolo developers.</p><a class="btn line" href="/">Back to StockBolo</a>` : `<p class="acc-err">${esc(e.message)}</p>`); }
  const userOrg = (u: any) => d.orgs.find((o: any) => o.id === u.orgId)?.name || '—';
  const day = Date.now() - 86_400_000;
  main.innerHTML = `
  <div class="stats">
    <div class="panel stat"><span>Users</span><b>${d.users.length}</b></div>
    <div class="panel stat"><span>Organisations</span><b>${d.orgs.length}</b></div>
    <div class="panel stat"><span>Active in 24h</span><b>${d.users.filter((u: any) => u.lastActive > day).length}</b></div>
    <div class="panel stat"><span>Items tracked</span><b>${d.orgs.reduce((a: number, o: any) => a + (o.itemCount || 0), 0)}</b></div>
  </div>
  <section class="panel card"><div class="panel-h"><h2>Organisations</h2></div><div class="scroll"><table>
    <thead><tr><th>Café</th><th>Owner</th><th>Signed up</th><th>Items</th><th>Last active</th></tr></thead><tbody>
    ${d.orgs.map((o: any) => `<tr><td><b>${esc(o.name)}</b></td><td>${esc(o.ownerName || '')}<div class="muted">${esc(o.ownerEmail)}</div></td><td>${when(o.createdAt)}</td><td class="num">${esc(o.itemCount || 0)}</td><td>${when(o.lastActive)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-row">No organisations yet.</td></tr>'}
    </tbody></table></div></section>
  <section class="panel card"><div class="panel-h"><h2>Users</h2></div><div class="scroll"><table>
    <thead><tr><th>Name</th><th>Email</th><th>Café</th><th>Signed up</th><th>Last active</th></tr></thead><tbody>
    ${d.users.map((u: any) => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td>${esc(userOrg(u))}</td><td>${when(u.createdAt)}</td><td>${when(u.lastActive)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-row">No users yet.</td></tr>'}
    </tbody></table></div></section>`;
}
boot();
