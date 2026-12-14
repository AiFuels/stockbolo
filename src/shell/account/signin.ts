// The sign-in book: "Continue with Google" over the café. Signing in never blocks the demo kitchen.
import { esc } from '../../../shared/text';
import { signIn } from '../../gauth';
import { isVenue } from '../../world/themes';
import { $ } from '../../ui/dom';
import { hooks, ledgerReady } from '../view-state';

type Google = { accounts?: { id: { renderButton(el: HTMLElement, o: object): void } } };
export const signinDlg = $<HTMLDialogElement>('signin');

/** Shows the sign-in book with this content (its header and CSS load with ledger.ts). */
export async function signinBook(inner: string, title = 'Sign in') {
  const { ledgerHeader } = await ledgerReady();
  const venue = document.body.dataset.venue ?? null;
  signinDlg.innerHTML = `${ledgerHeader(isVenue(venue) ? venue : 'courtyard', 'StockBolo', title, '<span>Your café’s own stock, suppliers, orders and team</span>')}<div class="dash">${inner}</div>`;
  signinDlg.querySelector('button.leave')?.addEventListener('click', () => signinDlg.close());
  signinDlg.onclick = (e) => { if (e.target === signinDlg) signinDlg.close(); };
  if (!signinDlg.open) signinDlg.showModal();
}

let signingIn: Promise<void> | null = null;
const gbtn = () => document.getElementById('gbtn') || document.createElement('div');

export async function openSignIn(reason = '') {
  await signinBook(`<div class="sbox">
      ${reason ? `<p class="ssub">${esc(reason)}</p>` : ''}
      <p class="ssub">Sign in with Google to run your own café here. The demo kitchen stays in this browser.</p>
      <div id="gbtn" class="gbtn"></div>
      <p class="legal">By continuing you agree to our <a href="/privacy.html">Privacy policy</a>.</p></div>`);
  const g = (window as unknown as { google?: Google }).google;
  // A quiet sign-in may already be waiting on Google: give it the button instead of starting again.
  if (signingIn && g?.accounts) g.accounts.id.renderButton(gbtn(), { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', width: 300, logo_alignment: 'left' });
  signingIn ||= signIn(gbtn).then(hooks.enterCloud).finally(() => { signingIn = null; });
}

/** Signed in before (or arriving from an invite)? Sign in quietly in the background; the café is already up. */
export async function resumeSignIn(invite: boolean) {
  if (invite) await ledgerReady(); // the invite path shows the sign-in book straight away
  signingIn = signIn(() => {
    if (invite) { openSignIn('Sign in with the Google account the invite was sent to.'); return gbtn(); }
    return document.createElement('div'); // quiet: don't push the button in front of a returning owner
  }, { quiet: !invite }).then(hooks.enterCloud).finally(() => { signingIn = null; });
}

hooks.openSignIn = (reason) => { openSignIn(reason); };
