// StockBolo is one page: the 3D café is always the background and everything else floats over it.
// Signed out, the café runs the demo kitchen (saved in this browser). Signed in, it is the owner's
// café from Firestore (cloud.ts), with the role rules enforced by /api/account.
//
// This file only starts things and wires them together:
//   shell/scene-bridge  the 3D café, venue picker and the flat fallback
//   shell/router        the hash route, the stations and the open book
//   shell/books/*       one module per book (mount once, patch on update)
//   shell/account/*     sign-in, onboarding, the profile menu
//   ui/*                $, toast, announce, icons
import { stationFor } from './domain/tools';
import { api, returning, token } from './gauth';
import { getState, subscribe, tools, type State } from './store';
import { loadCloud } from './cloud';
import { voiceHooks, voiceAgent, mountVoiceLazily } from './voice/hooks';
import { announce } from './ui/announce';
import { toast } from './ui/toast';
import { view, hooks, renders, ROLE_LABEL } from './shell/view-state';
import { mountScene, choose, savedVenue, syncScene, scene } from './shell/scene-bridge';
import { render, navigate, go } from './shell/router';
import { ping } from './shell/stations';
import { profileMenu, setSubtitle } from './shell/account/profile';
import { signinDlg, resumeSignIn } from './shell/account/signin';
import { onboard } from './shell/account/onboard';
import './ui/shell.css';

performance.mark('app-start');
voiceHooks.toast = toast;

async function reloadCafe() {
  const me = view.me;
  if (!me?.org || !me.role) return;
  await loadCloud({ org: me.org.id, role: me.role, error: (m) => toast(m, 'bad') });
}
hooks.reloadCafe = reloadCafe;

// Runs once Google has given us a token: invite, account, café data. The café stays usable throughout.
async function enterCloud() {
  if (signinDlg.open && !document.getElementById('cafeName')) signinDlg.close();
  setSubtitle('Opening your café…');
  let note = '';
  const invite = new URLSearchParams(location.search).get('invite');
  if (invite) {
    try { await api('/api/account?op=acceptInvite', { method: 'POST', body: JSON.stringify({ token: invite }) }); note = 'You joined the café. Welcome to the team.'; }
    catch (e) { note = (e as Error).message; }
    history.replaceState(null, '', location.pathname + location.hash);
  }
  try { view.me = await api('/api/account?op=me'); }
  catch (e) {
    view.me = null; setSubtitle(); profileMenu();
    if ((e as { status?: number }).status !== 401) toast((e as Error).message, 'bad');
    return;
  }
  const me = view.me;
  if (!me) return;
  profileMenu();
  if (!me.org || !me.role) { setSubtitle('Signed in · set up your café'); onboard(me.user.name, note); return; }
  document.body.dataset.role = me.role;
  try { await reloadCafe(); }
  catch (e) { toast((e as Error).message, 'bad'); setSubtitle(); return; }
  choose(savedVenue());
  setSubtitle();
  render();
  const waiting = (me.invites || [])[0];
  if (note) announce(note);
  else if (waiting) announce(`${waiting.orgName} invited you as ${ROLE_LABEL[waiting.role]}. Open your profile menu to join.`);
  else announce(`Welcome back to ${me.org.name}`);
}
hooks.enterCloud = enterCloud;

// ---------- the voice agent drives the scene and the books ----------
// Every store change (a tool call, a sync from the server) lands here once, batched by the store.
const count = (s: State, status: string) => s.orders.filter((o) => o.status === status).length;
let delivered = count(getState(), 'delivered');
let placed = count(getState(), 'placed');
subscribe((s) => {
  const nowDelivered = count(s, 'delivered');
  const nowPlaced = count(s, 'placed');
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
// The store change itself already redrew the page, so this only adds the glow.
const onTool = (name: string, _args: unknown, result: { ok?: boolean } | undefined) => {
  const station = stationFor(name);
  if (result?.ok && station) ping(station);
};
voiceHooks.tool = onTool;
// Voice activity (speaking, tools, status) keeps the idle 3D scene drawing.
voiceHooks.activity = () => scene()?.wake();

// ---------- start ----------
window.addEventListener('hashchange', navigate);
mountScene(go);
profileMenu();
setSubtitle();
render();
const params = new URLSearchParams(location.search);
if (token() || returning() || params.get('invite')) {
  setSubtitle('Signing you in…');
  resumeSignIn(!!params.get('invite'));
  // If Google doesn't sign them in quietly, fall back to the demo label.
  window.setTimeout(() => { if (!view.me) setSubtitle(); }, 6000);
}
// For the console and the end-to-end tests.
Object.assign(window, { stockbolo: { tools, getState, get agent() { return voiceAgent(); }, renders, toast, toolEvent: onTool } });
mountVoiceLazily();
