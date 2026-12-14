import { esc } from '../shared/text';
import { MIC } from './ui/icons';
import './ledger.css';
import type { Venue } from './world/themes';

// The painted flower, split bean and brass cup are the signs on the 3D counters.
function rosette(count: number, petal: string) {
  return Array.from({length: count}, (_,i) =>
    `<g transform="rotate(${360*i/count} 36 36)">${petal}</g>`).join('');
}

const signs: Record<Venue, string> = {
  courtyard: `
    <path fill="#0b453c" stroke="#e5a359" stroke-width="1.6" d="M36 1 71 36 36 71 1 36Z"/>
    ${rosette(4, '<path d="M36 6q-10 12 0 21 10-9 0-21" fill="#ffbe45"/><circle cx="36" cy="16" r="2" fill="#fff1a4"/>')}
    ${rosette(4, '<path d="M12 12q16-1 19 19-19-4-19-19" fill="#ed6f24" stroke="#ffce71"/><path d="m15 15 13 13" stroke="#ffcb68" stroke-width="2"/>')}
    <circle cx="36" cy="36" r="12" fill="#a83b19" stroke="#ffdda0" stroke-width="2"/>
    ${rosette(8, '<ellipse cx="36" cy="29" rx="2.3" ry="4" fill="#ffc961"/>')}
    <circle cx="36" cy="36" r="4" fill="#fff1b2"/>`,
  roastery: `
    <circle cx="36" cy="36" r="31" stroke="currentColor" stroke-width="2" fill="none"/>
    <path fill="currentColor" d="M20 19Q31 6 48 17T57 51Q51 39 38 35 25 30 20 19M16 23Q21 35 35 39T53 55Q41 67 25 57T16 23"/>
    <path d="M1 36h9m52 0h9M36 1v10m0 50v10" fill="none" stroke="currentColor" stroke-width="2"/>`,
  lounge: `
    <circle cx="36" cy="36" r="33" fill="none" stroke="currentColor" stroke-width="1.4"/>
    <circle cx="36" cy="36" r="29.5" fill="none" stroke="currentColor" stroke-width=".7"/>
    <path fill="currentColor" d="M16 33h34q-1 14-11 18H27q-10-6-11-18M34 30Q18 29 19 18q12 0 15 12M35 30q-1-16 15-16-2 14-15 16"/>
    <path d="M48 36q13-4 8 5-2 4-12 4m-22 9h23" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>`,
  bazaar: `
    ${rosette(8, '<path d="M36 2 28 20l8 12 8-12Z" fill="#ffcd36"/><path fill="#fff4a1" d="m36 3-4 16 4 6 4-6Z"/>')}
    ${rosette(8, '<circle cx="46" cy="12" r="3" fill="#fff9c6"/>')}
    <circle cx="36" cy="36" r="13" fill="#08786b" stroke="#fff6c7" stroke-width="2"/>
    <circle cx="36" cy="36" r="7" fill="#ffda48"/>`,
};

/** A book's header: the venue's sign, the café and book names, an optional talk button and the close button. */
export function ledgerHeader(venue: Venue, restaurant: string, title: string, summary: string, opts: { talk?: boolean } = {}) {
  return `<header class="book-head">
    <div class="signboard">
      <svg aria-hidden="true" class="house-mark" viewBox="0 0 72 72">${signs[venue]}</svg>
      <div class="book-name"><span>${esc(restaurant)}</span><h2 id="stationTitle">${esc(title)}</h2></div>
      ${opts.talk ? `<button type="button" class="book-talk" aria-pressed="false">${MIC}<span>Talk</span></button>` : ''}
      <button class="leave" aria-label="Back to restaurant" autofocus>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
    </div>
    ${summary ? `<div class="book-summary">${summary}</div>` : ''}
  </header>`;
}

// The voice dock is inert behind an open book (a modal dialog), so each book has its own talk button.
// It presses the mascot (the same tap handler) and mirrors the mascot's state.
const TALK_TEXT: Record<string, string> = { connecting: 'Connecting…', muted: 'Muted' };
function syncTalk() {
  const ptt = document.getElementById('ptt');
  if (!ptt) return;
  const live = ptt.getAttribute('aria-pressed') === 'true';
  const text = TALK_TEXT[ptt.dataset.state || ''] || (live ? 'Listening' : 'Talk');
  document.querySelectorAll<HTMLButtonElement>('.book-talk').forEach((b) => {
    b.setAttribute('aria-pressed', String(live));
    b.dataset.state = ptt.dataset.state || 'idle';
    const label = b.querySelector('span');
    if (label && label.textContent !== text) label.textContent = text;
    b.setAttribute('aria-label', live ? `Talk to StockBolo: ${text.toLowerCase()}, press to stop` : 'Talk to StockBolo');
  });
}
const ptt = document.getElementById('ptt');
if (ptt) new MutationObserver(syncTalk).observe(ptt, { attributes: true, attributeFilter: ['aria-pressed', 'data-state'] });

export function wireTalk(dialog: HTMLElement) {
  const b = dialog.querySelector<HTMLButtonElement>('.book-talk');
  if (!b) return;
  b.addEventListener('click', () => document.getElementById('ptt')?.click());
  syncTalk();
}
