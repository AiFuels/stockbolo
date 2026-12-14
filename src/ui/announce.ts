// The notice line over the café ("Order sent · the slip is at the register"). #notice is always in the
// page and only clipped away when quiet: a live region that was display:none when its text changed is
// often skipped by screen readers. Inside an open book it moves into the dialog so it is not inert.
import { $ } from './dom';

let quietT = 0;
export function announce(text: string) {
  const n = $('notice');
  const host = document.querySelector<HTMLElement>('dialog.ledger[open]') ?? document.querySelector<HTMLElement>('.floor');
  if (host && n.parentElement !== host) host.append(n);
  n.textContent = '';
  n.classList.add('shown');
  requestAnimationFrame(() => { n.textContent = text; });
  clearTimeout(quietT);
  quietT = window.setTimeout(() => { n.classList.remove('shown'); n.textContent = ''; }, 3500);
}
