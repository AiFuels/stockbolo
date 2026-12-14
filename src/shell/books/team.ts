// The Team book (signed-in cafés): members and their roles, invites, and the café's settings. It
// redraws only when the team data changes, never on stock or order updates.
import { esc } from '../../../shared/text';
import { api, when } from '../../gauth';
import { setHtml } from '../../ui/dom';
import { announce } from '../../ui/announce';
import { toast } from '../../ui/toast';
import { BIN } from '../../ui/icons';
import { view, hooks, can, ROLE_LABEL, ROLE_HELP, type Book, type Team } from '../view-state';

type Member = Team['members'][number];
type Invite = Team['invites'][number];
const inviteLink = (t: string) => `${location.origin}/?invite=${encodeURIComponent(t)}`;
const initials = (n: string) => esc((n || '?').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase());
const ROLES = ['owner', 'manager', 'staff'];

function body(T: Team) {
  const me = view.me;
  const owner = can('owner');
  const owners = T.members.filter((m) => m.role === 'owner').length;
  const roleSel = (m: Member) => `<select data-role="${esc(m.email)}" aria-label="Role for ${esc(m.email)}" ${m.role === 'owner' && owners <= 1 ? 'disabled title="A café needs at least one owner"' : ''}>
      ${ROLES.map((r) => `<option value="${r}" data-desc="${ROLE_HELP[r]}" ${r === m.role ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>`;
  const member = (m: Member) => {
    const you = m.email === me?.user.email;
    const pic = m.picture ? `<img class="av" src="${esc(m.picture)}" referrerpolicy="no-referrer" alt="">` : `<div class="av">${initials(m.name || m.email)}</div>`;
    const lastOwner = m.role === 'owner' && owners <= 1;
    return `<div class="or tm"><div>${pic}</div><div class="ic-nm"><b>${esc(m.name || m.email)}${you ? ' <span class="you">You</span>' : ''}</b><small>${esc(m.email)} · active ${when(m.lastActive)}</small></div>
      ${owner ? `${roleSel(m)}<button class="ib" title="Remove" aria-label="Remove ${esc(m.email)}" data-remove="${esc(m.email)}" ${lastOwner ? 'disabled' : ''}>${BIN}</button>` : `<span class="role-tag ${esc(m.role)}">${ROLE_LABEL[m.role]}</span>`}</div>`;
  };
  const invite = (i: Invite) => `<div class="or tm inv"><div class="av">${esc(i.email[0].toUpperCase())}</div><div class="ic-nm"><b>${esc(i.email)}</b>
      <small>${ROLE_LABEL[i.role]} · ${i.expired ? '<span class="neg">expired</span>' : `expires ${when(i.expiresAt)}`}</small></div>
      <div class="row-actions">${i.expired ? '' : `<button class="btn small line" data-copy="${esc(inviteLink(i.token))}">Copy link</button>`}<button class="btn small line" data-revoke="${esc(i.token)}">${i.expired ? 'Remove' : 'Revoke'}</button></div></div>`;
  const last = view.lastInvite;
  return `<section class="blk team-book">
    ${owner ? `<form class="invite" id="inviteForm">
      <input type="email" name="email" placeholder="Email address" required autocomplete="off" aria-label="Email to invite">
      <select name="role" aria-label="Role">${['staff', 'manager', 'owner'].map((r) => `<option value="${r}" data-desc="${ROLE_HELP[r]}">${ROLE_LABEL[r]}</option>`).join('')}</select>
      <button class="btn saffron small" type="submit">Invite</button>
    </form>
    <p class="hint role-help">${ROLES.map((r) => `<b>${ROLE_LABEL[r]}</b> ${ROLE_HELP[r].toLowerCase()}`).join(' · ')}</p>
    ${last ? `<div class="newlink"><div><b>Invite ready for ${esc(last.email)}</b><small>We don’t send email yet. Share this link with them; it works when they sign in with that Google account, for 7 days.</small></div>
      <input readonly value="${esc(last.link)}" aria-label="Invite link"><button class="btn small" data-copy="${esc(last.link)}">Copy link</button></div>` : ''}` : ''}
    <div class="list">${T.members.map(member).join('')}</div>
    ${owner && T.invites.length ? `<h3 class="sub-h">Pending invites</h3><div class="list">${T.invites.map(invite).join('')}</div>` : ''}
    ${owner ? `<details class="danger"><summary>Café settings</summary>
      <div class="set-row"><input name="orgName" value="${esc(me?.org?.name)}" aria-label="Café name"><button class="btn small line" id="rename">Rename café</button></div>
      <div class="set-row"><button class="btn small bad" id="delOrg">Delete café</button><small>Deletes all stock, orders, suppliers and members. This cannot be undone.</small></div>
    </details>` : ''}
  </section>`;
}

let loading = false;
async function load() {
  if (loading) return;
  loading = true;
  try { view.team = { members: [], invites: [], ...(await api('/api/account?op=team')) }; }
  catch (e) { view.team = { members: [], invites: [] }; announce((e as Error).message); }
  finally { loading = false; }
  hooks.render();
}

const post = async (op: string, payload: unknown) => api(`/api/account?op=${op}`, { method: 'POST', body: JSON.stringify(payload) });
/** Runs a team change, then reloads the team (which redraws the book). */
async function change(op: string, payload: unknown, done: string) {
  try { await post(op, payload); view.team = null; announce(done); }
  catch (e) { toast((e as Error).message, 'bad'); view.team = null; }
  hooks.render();
}

function wire(page: HTMLElement) {
  const self = (email?: string) => email === view.me?.user.email;
  page.addEventListener('submit', async (e) => {
    const form = (e.target as HTMLElement).closest<HTMLFormElement>('#inviteForm');
    if (!form) return;
    e.preventDefault();
    const email = (form.elements.namedItem('email') as HTMLInputElement).value.trim();
    const role = (form.elements.namedItem('role') as HTMLSelectElement).value;
    try { const r = await post('invite', { email, role }); view.lastInvite = { email, link: inviteLink(r.token) }; view.team = null; hooks.render(); }
    catch (err) { toast((err as Error).message, 'bad'); }
  });
  page.addEventListener('change', (e) => {
    const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-role]');
    if (!sel) return;
    const me = self(sel.dataset.role);
    if (me && sel.value !== 'owner' && !confirm('Give up owner rights? Only another owner can give them back.')) { sel.value = 'owner'; return; }
    change('setRole', { email: sel.dataset.role, role: sel.value }, 'Role updated').then(() => { if (me) location.reload(); });
  });
  page.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    const d = b.dataset;
    if (d.copy) {
      try { await navigator.clipboard.writeText(d.copy); b.textContent = 'Copied'; } catch { prompt('Copy this invite link', d.copy); }
    } else if (d.revoke) {
      if (confirm('Revoke this invite? The link will stop working.')) change('revokeInvite', { token: d.revoke }, 'Invite revoked');
    } else if (d.remove) {
      const me = self(d.remove);
      if (!confirm(me ? 'Leave this café? You will lose access.' : `Remove ${d.remove} from the café?`)) return;
      change('removeMember', { email: d.remove }, 'Removed from the team').then(() => { if (me) location.reload(); });
    } else if (b.id === 'rename') {
      const name = page.querySelector<HTMLInputElement>('[name=orgName]')?.value.trim() || '';
      await change('renameOrg', { name }, 'Café renamed');
      if (view.me?.org) view.me.org.name = name;
      hooks.setSubtitle();
    } else if (b.id === 'delOrg') {
      const typed = prompt(`This deletes ${view.me?.org?.name} for everyone. Type the café name to confirm.`);
      if (typed === null) return;
      try { await post('deleteOrg', { confirm: typed }); location.hash = ''; location.reload(); }
      catch (err) { toast((err as Error).message, 'bad'); }
    }
  });
}

function draw(page: HTMLElement) {
  if (!view.team) { load(); setHtml(page, '<p class="muted">Loading the team…</p>'); return; }
  setHtml(page, body(view.team));
}

export const team: Book = {
  summary: () => view.team
    ? `<span><b>${view.team.members.length}</b> ${view.team.members.length === 1 ? 'member' : 'members'}${can('owner') ? '' : ' · only owners can change the team'}</span>`
    : '',
  mount(page) { wire(page); draw(page); },
  update: (page) => draw(page),
};
