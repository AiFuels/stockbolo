// Short messages over the page. The toast is a manual popover, so it sits in the top layer; while a book
// (a modal dialog) is open it moves inside that dialog, because everything outside a modal dialog is
// inert and so neither visible nor announced. Errors are role=alert, everything else role=status.
import { $ } from './dom';

let hideT = 0, goneT = 0;
// Safari before 17 and older browsers have no popover API; there the toast stays a plain fixed box.
const popover = typeof HTMLElement.prototype.showPopover === 'function';
const shown = (t: HTMLElement) => popover && t.matches(':popover-open');
const home = () => document.querySelector<HTMLElement>('.wrap') ?? document.body;

export function toast(msg: string, kind: '' | 'good' | 'bad' | string = '') {
  const t = $('toast');
  const host = document.querySelector<HTMLElement>('dialog:modal') ?? home();
  if (shown(t)) t.hidePopover();
  if (t.parentElement !== host) host.append(t);
  t.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
  t.className = `toast ${kind}`.trim();
  t.textContent = '';
  if (popover) t.showPopover();
  t.textContent = msg;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(hideT); clearTimeout(goneT);
  hideT = window.setTimeout(() => {
    t.classList.remove('show');
    goneT = window.setTimeout(() => { if (shown(t)) t.hidePopover(); }, 300);
  }, 3400);
}

/** Moves the toast and the notice out of a dialog that is about to be removed. */
export function rescue(from: Element) {
  const t = document.getElementById('toast');
  if (t && from.contains(t)) { if (shown(t)) t.hidePopover(); home().append(t); }
  const n = document.getElementById('notice');
  if (n && from.contains(n)) document.querySelector('.floor')?.append(n);
}
