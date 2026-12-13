// "Continue with Google" via Google Identity Services. The ID token is kept in localStorage
// and sent to our API, which verifies it with Google before touching Firestore.
declare const google: any;
const KEY = 'sb_idtoken';
const BACK = 'sb_returning';
// True when this browser signed in before, so Google will most likely sign it in again silently.
export const returning = () => localStorage.getItem(BACK) === '1';

export const token = () => localStorage.getItem(KEY) || '';
export function signOut() { localStorage.removeItem(KEY); localStorage.removeItem(BACK); try { google.accounts.id.disableAutoSelect(); } catch {} location.reload(); }

function tokenValid(t: string) {
  try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000 > Date.now() + 30_000; } catch { return false; }
}

export async function api(path: string, init: RequestInit = {}) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}`, ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { localStorage.removeItem(KEY); }
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status });
  return j;
}

// Resolves once the user is signed in. For a returning user we first wait quietly for Google's
// automatic sign-in; only if that hasn't happened after a few seconds do we call `showButton`
// to get a place for the "Continue with Google" button.
export async function signIn(showButton: () => HTMLElement, opts: { quiet?: boolean } = {}): Promise<void> {
  if (token() && tokenValid(token())) return;
  const { googleClientId } = await fetch('/api/config?v=2', { cache: 'no-store' }).then((r) => r.json());
  if (!googleClientId) { showButton().innerHTML = '<p class="acc-err">Google sign-in is not configured on this server yet.</p>'; return new Promise(() => {}); }
  await new Promise<void>((ok, bad) => {
    if ((window as any).google?.accounts) return ok();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = () => ok(); s.onerror = bad;
    document.head.appendChild(s);
  });
  return new Promise((ok) => {
    let done = false;
    const render = () => { if (done) return; google.accounts.id.renderButton(showButton(), { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', width: 300, logo_alignment: 'left' }); };
    google.accounts.id.initialize({
      client_id: googleClientId, auto_select: true, use_fedcm_for_prompt: true,
      callback: (r: any) => { done = true; localStorage.setItem(KEY, r.credential); localStorage.setItem(BACK, '1'); ok(); },
    });
    if (opts.quiet) setTimeout(render, 4000); else render();
    google.accounts.id.prompt();
  });
}

export const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const when = (t?: number) => t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
