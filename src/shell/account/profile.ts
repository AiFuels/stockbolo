// The top-right corner: Sign in plus a "More" menu (demo), or the account menu (signed in). The menu is
// a disclosure: a button that shows a list of ordinary buttons. Tab moves through them; Escape or a
// click elsewhere closes it, and Escape puts focus back on the button.
import { esc } from '../../../shared/text';
import { api, signOut } from '../../gauth';
import { cafe, resetDemo } from '../../store';
import { $, maybe } from '../../ui/dom';
import { announce } from '../../ui/announce';
import { toast } from '../../ui/toast';
import { view, hooks, signedIn, ROLE_LABEL } from '../view-state';

export function setSubtitle(text?: string) {
  const me = view.me;
  $('subtitle').textContent = text || (signedIn() && me?.org ? `${me.org.name} · ${ROLE_LABEL[me.role || ''] || ''}` : `${cafe().name.split(',')[0]} · demo kitchen`);
}
hooks.setSubtitle = setSubtitle;

const isOpen = () => maybe('pmMenu')?.hidden === false;
function close(refocus = false) {
  const menu = maybe('pmMenu'), btn = maybe('pmBtn');
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  btn?.setAttribute('aria-expanded', 'false');
  if (refocus) btn?.focus();
}
// Registered once, whatever the menu shows now.
document.addEventListener('click', (e) => { if (isOpen() && !(e.target as Element).closest('.pm')) close(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) close(true); });

const reload = () => { location.hash = ''; location.reload(); };

export function profileMenu() {
  const who = $('who');
  const me = view.me;
  if (!me) {
    who.innerHTML = `<button class="signin-btn" id="signinBtn">Sign in</button>
      <div class="pm"><button class="pm-btn more" id="pmBtn" aria-expanded="false" aria-controls="pmMenu" aria-label="More">⋯</button>
      <div class="pm-menu" id="pmMenu" hidden>
        <div class="pm-sec">Demo kitchen · saved in this browser</div>
        <button id="resetDemo">Reset the demo kitchen</button>
      </div></div>`;
    $('signinBtn').onclick = () => hooks.openSignIn();
  } else {
    const av = me.user.picture ? `<img src="${esc(me.user.picture)}" referrerpolicy="no-referrer" alt="">` : `<span class="av sm">${esc((me.user.name || me.user.email || '?')[0].toUpperCase())}</span>`;
    who.innerHTML = `<div class="pm"><button class="pm-btn" id="pmBtn" aria-expanded="false" aria-controls="pmMenu" aria-label="Account menu">${av}</button>
      <div class="pm-menu" id="pmMenu" hidden>
        <div class="pm-id">${av}<div><b>${esc(me.user.name || me.org?.name || '')}</b><small>${esc(me.user.email)}</small></div></div>
        ${me.org && me.role ? `<div class="pm-sec">${esc(me.org.name)} · ${ROLE_LABEL[me.role]}</div>` : ''}
        ${(me.orgs || []).filter((o) => o.id !== me.org?.id).map((o) => `<button data-switch="${esc(o.id)}">Switch to ${esc(o.name || 'café')}</button>`).join('')}
        ${(me.invites || []).map((i) => `<button class="pm-join" data-join="${esc(i.token)}">Join ${esc(i.orgName)} as ${ROLE_LABEL[i.role] || esc(i.role)}</button>`).join('')}
        ${me.isAdmin ? '<a href="/admin">Admin</a>' : ''}
        <button id="out">Sign out</button>
      </div></div>`;
    $('out').onclick = signOut;
  }
  const btn = $('pmBtn'), menu = $('pmMenu');
  btn.onclick = (e) => {
    e.stopPropagation();
    if (isOpen()) return close();
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
  };
  const reset = maybe('resetDemo');
  if (reset) reset.onclick = () => {
    if (!confirm('Reset stock, orders and supplier records to the starting demo data?')) return;
    resetDemo(); close(true); announce('Demo kitchen reset');
  };
  menu.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((b) => b.onclick = async () => {
    try { await api('/api/account?op=switch', { method: 'POST', body: JSON.stringify({ orgId: b.dataset.switch }) }); reload(); }
    catch (e) { toast((e as Error).message, 'bad'); }
  });
  menu.querySelectorAll<HTMLButtonElement>('[data-join]').forEach((b) => b.onclick = async () => {
    try { await api('/api/account?op=acceptInvite', { method: 'POST', body: JSON.stringify({ token: b.dataset.join }) }); reload(); }
    catch (e) { toast((e as Error).message, 'bad'); }
  });
}
