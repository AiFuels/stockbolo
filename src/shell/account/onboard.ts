// First sign-in without a café: name it, and the server sets up a starter kitchen.
import { esc } from '../../../shared/text';
import { api } from '../../gauth';
import { $ } from '../../ui/dom';
import { hooks } from '../view-state';
import { signinBook, signinDlg } from './signin';

export async function onboard(name: string, note = '') {
  await signinBook(`<div class="sbox">${note ? `<p class="acc-err">${esc(note)}</p>` : ''}<h3>Welcome, ${esc(String(name || '').split(' ')[0])}</h3>
    <p class="ssub">What's your café called? We'll set it up with a starter kitchen you can edit.</p>
    <input id="cafeName" aria-label="Café name" placeholder="e.g. Kesar Café" maxlength="80"><button class="btn saffron" id="createCafe">Create my café</button><p class="acc-err" id="err" role="alert"></p></div>`, 'Your café');
  const input = $<HTMLInputElement>('cafeName');
  const create = async () => {
    const cafe = input.value.trim();
    if (!cafe) return;
    try { await api('/api/account?op=onboard', { method: 'POST', body: JSON.stringify({ cafe }) }); signinDlg.close(); hooks.enterCloud(); }
    catch (e) { $('err').textContent = (e as Error).message; }
  };
  $('createCafe').onclick = create;
  input.onkeydown = (e) => { if (e.key === 'Enter') create(); };
  input.focus();
}
