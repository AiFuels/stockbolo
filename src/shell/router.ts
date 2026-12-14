// The hash route (#inventory, #orders, …) decides which book is open. render() keeps the stations and
// the open book in step with the store: the first draw mounts the book, later ones patch it in place,
// and nothing is touched while someone is typing in one of its edit forms.
import { isVenue } from '../world/themes';
import { getState } from '../store';
import { venueSelects } from '../dropdown';
import { $, nodes, one } from '../ui/dom';
import { announce } from '../ui/announce';
import { rescue } from '../ui/toast';
import { view, renders, hooks, signedIn, cafeName, ledger, ledgerReady, BOOK_LABEL, type Book } from './view-state';
import { drawStations } from './stations';
import { syncScene } from './scene-bridge';
import { inventory } from './books/inventory';
import { approvals, orders } from './books/orders';
import { suppliers } from './books/suppliers';
import { actions, activity } from './books/activity';
import { team } from './books/team';

const BOOKS: Record<string, Book> = { inventory, approvals, orders, suppliers, actions, activity, team };

function currentStation() {
  const name = location.hash.slice(1);
  return Object.hasOwn(BOOK_LABEL, name) ? name : 'overview';
}
view.tab = currentStation();

export function go(station: string) { location.hash = station; }

export function navigate() {
  if (view.tab !== 'overview') view.previous = view.tab;
  view.tab = currentStation();
  if (view.tab === 'team' && !signedIn()) { history.replaceState(null, '', '#overview'); view.tab = 'overview'; hooks.openSignIn('Sign in to manage your team.'); }
  view.editing = null;
  if (view.tab === 'team') view.team = null;
  render();
  if (view.tab === 'overview') document.getElementById('station-' + view.previous)?.focus({ preventScroll: true });
}

const openBook = () => document.querySelector<HTMLDialogElement>('dialog.ledger[data-book]');
const closeBook = () => { history.replaceState(null, '', '#overview'); navigate(); };

/** Typing in an edit form (a count, an item, an invite) holds the book still until it is saved or left. */
const typing = (page: HTMLElement) => !!document.activeElement && !!page.querySelector('.edit, form')?.contains(document.activeElement)
  && document.activeElement.matches('input, select, textarea');

export function render(receipt?: string) {
  const s = getState();
  drawStations(s);
  if (view.tab !== 'orders') view.deliveriesFirst = false;
  syncScene();
  if (receipt) announce(receipt);
  const book = BOOKS[view.tab];
  const open = openBook();
  if (!book) { if (open) { rescue(open); open.remove(); } return; }
  if (open?.dataset.book === view.tab) {
    const page = one<HTMLElement>(open, '.dash');
    if (typing(page)) return;
    renders.book++;
    patchSummary(open, book.summary(s));
    book.update(page, s);
    return;
  }
  // The books' header and CSS come with ledger.ts; the first open waits for it.
  const L = ledger();
  if (!L) { ledgerReady().then(() => render()); return; }
  if (open) { rescue(open); open.remove(); }
  renders.book++;
  const venue = document.body.dataset.venue ?? null;
  const dialog = document.createElement('dialog');
  dialog.className = 'ledger arriving';
  dialog.setAttribute('aria-labelledby', 'stationTitle');
  dialog.dataset.book = view.tab;
  dialog.innerHTML = `${L.ledgerHeader(isVenue(venue) ? venue : 'courtyard', cafeName(), BOOK_LABEL[view.tab], book.summary(s), { talk: true })}<div class="dash" tabindex="0" role="region" aria-labelledby="stationTitle"></div>`;
  $('main').append(dialog); // outside .floor, which is hidden behind an open book
  one(dialog, 'button.leave').addEventListener('click', closeBook);
  dialog.oncancel = closeBook;
  dialog.onclick = (event) => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeBook();
  };
  L.wireTalk(dialog);
  dialog.showModal();
  const summary = dialog.querySelector<HTMLElement>('.book-summary');
  if (summary) summary.dataset.html = book.summary(s);
  const page = one<HTMLElement>(dialog, '.dash');
  book.mount(page, s);
  venueSelects(dialog);
}

/** Replaces the summary line only when it changed, and puts focus back on the same control if it was there. */
function patchSummary(dialog: HTMLElement, html: string) {
  let box = dialog.querySelector<HTMLElement>('.book-summary');
  if (!box) {
    if (!html) return;
    box = document.createElement('div');
    box.className = 'book-summary';
    dialog.querySelector('.book-head')?.append(box);
  }
  if (box.dataset.html === html) return;
  const focused = box.contains(document.activeElement) ? document.activeElement?.id : '';
  box.replaceChildren(...nodes(html));
  box.dataset.html = html;
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
}

hooks.render = render;
