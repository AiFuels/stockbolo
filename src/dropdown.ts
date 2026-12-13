// Venue-styled dropdowns for the café books. Each native <select> stays in the page (hidden) as the
// source of truth: picking an option sets its value and fires 'change', so existing handlers just work.
// Keyboard: arrows / Home / End move, Enter or Space picks, Esc closes, typing a letter jumps.
// Screen readers get a button with aria-haspopup="listbox" and a role="listbox" of role="option" rows.
// On phones the list opens as a bottom sheet.
let seq = 0;
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5 9.5 18 20 6"/></svg>';
const CARET = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
let openOne: (() => void) | null = null;

function enhance(sel: HTMLSelectElement) {
  if (sel.dataset.dd) return;
  const id = `dd${++seq}`;
  sel.dataset.dd = id;
  sel.classList.add('dd-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dd-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-label', sel.getAttribute('aria-label') || sel.closest('label')?.childNodes[0]?.textContent?.trim() || 'Choose');
  if (sel.disabled) { btn.disabled = true; if (sel.title) btn.title = sel.title; }
  const label = () => {
    const o = sel.selectedOptions[0];
    btn.innerHTML = `<span>${esc(o?.textContent || '')}</span>${CARET}`;
  };
  label();
  sel.after(btn);

  const list = document.createElement('ul');
  list.className = 'dd-list';
  list.id = id + '-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', btn.getAttribute('aria-label')!);
  list.tabIndex = -1;
  const opts = () => [...sel.options];
  let active = 0;
  let closing = false;
  const draw = () => {
    list.innerHTML = opts().map((o, i) => `<li role="option" id="${id}-o${i}" data-i="${i}" aria-selected="${o.selected}" class="${i === active ? 'active' : ''}${o.disabled ? ' off' : ''}"${o.disabled ? ' aria-disabled="true"' : ''}>
        <span class="dd-text"><b>${esc(o.textContent || '')}</b>${o.dataset.desc ? `<small>${esc(o.dataset.desc)}</small>` : ''}</span>${o.selected ? CHECK : ''}</li>`).join('');
    list.setAttribute('aria-activedescendant', `${id}-o${active}`);
  };
  const host = () => (btn.closest('dialog') as HTMLElement) || document.body;
  const place = () => {
    const phone = matchMedia('(max-width: 760px)').matches;
    list.classList.toggle('sheet', phone);
    if (phone) { list.style.cssText = ''; return; }
    const b = btn.getBoundingClientRect(), h = host().getBoundingClientRect();
    list.style.minWidth = `${Math.max(b.width, 220)}px`;
    list.style.left = `${Math.min(b.left - h.left, h.width - Math.max(b.width, 220) - 8)}px`;
    const below = h.bottom - b.bottom, need = Math.min(list.scrollHeight, 320) + 8;
    if (below < need && b.top - h.top > below) { list.style.top = ''; list.style.bottom = `${h.bottom - b.top + 6}px`; }
    else { list.style.bottom = ''; list.style.top = `${b.bottom - h.top + 6}px`; }
  };
  const close = (refocus = true) => {
    if (!list.isConnected || closing) return;
    closing = true; // removing the focused list fires focusout, which would close it again
    list.remove(); document.querySelector('.dd-scrim')?.remove();
    closing = false;
    btn.setAttribute('aria-expanded', 'false');
    if (openOne === closeThis) openOne = null;
    if (refocus) btn.focus();
  };
  const closeThis = () => close(false);
  const open = () => {
    if (btn.disabled) return;
    openOne?.();
    active = Math.max(0, sel.selectedIndex);
    draw();
    const h = host();
    if (matchMedia('(max-width: 760px)').matches) {
      const scrim = document.createElement('div'); scrim.className = 'dd-scrim';
      scrim.onclick = () => close();
      h.append(scrim);
    }
    h.append(list);
    place();
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-controls', list.id);
    openOne = closeThis;
    list.focus({ preventScroll: true });
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (i: number) => {
    const o = opts()[i];
    if (!o || o.disabled) return;
    const changed = sel.selectedIndex !== i;
    sel.selectedIndex = i;
    label();
    close();
    if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const move = (to: number) => {
    const n = opts().length;
    active = (to + n) % n;
    draw();
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  };
  btn.onclick = () => (list.isConnected ? close() : open());
  btn.onkeydown = (e) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
  };
  list.onkeydown = (e) => {
    const k = e.key;
    if (k === 'ArrowDown') move(active + 1);
    else if (k === 'ArrowUp') move(active - 1);
    else if (k === 'Home') move(0);
    else if (k === 'End') move(opts().length - 1);
    else if (k === 'Enter' || k === ' ') pick(active);
    else if (k === 'Escape') { e.stopPropagation(); close(); }
    else if (k === 'Tab') { close(false); return; }
    else if (k.length === 1) { const i = opts().findIndex((o) => (o.textContent || '').toLowerCase().startsWith(k.toLowerCase())); if (i >= 0) move(i); return; }
    else return;
    e.preventDefault();
  };
  list.onclick = (e) => { const li = (e.target as HTMLElement).closest('li'); if (li) pick(Number(li.dataset.i)); };
  list.onmousemove = (e) => { const li = (e.target as HTMLElement).closest('li'); if (li && Number(li.dataset.i) !== active) { active = Number(li.dataset.i); draw(); } };
  list.addEventListener('focusout', (e) => { if (!list.contains(e.relatedTarget as Node) && e.relatedTarget !== btn) close(false); });
}

/** Replaces every select under root now and as the book re-draws (e.g. Nearby suppliers loading). */
export function venueSelects(root: HTMLElement) {
  root.querySelectorAll('select').forEach((s) => enhance(s as HTMLSelectElement));
  new MutationObserver(() => root.querySelectorAll('select:not([data-dd])').forEach((s) => enhance(s as HTMLSelectElement)))
    .observe(root, { childList: true, subtree: true });
}
// Esc on an open list must not close the whole book.
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openOne) { e.preventDefault(); } }, true);
