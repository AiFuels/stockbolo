// The station buttons floating over the café and the spend chip. The anchors are drawn once (again
// only when the set of stations changes, e.g. Team after sign-in); after that only their <small> text,
// the attention class and the .ping glow change, so keyboard focus on a station survives every update.
import { fmt, isLow, type State } from '../store';
import { one } from '../ui/dom';
import { NAV_IC } from '../ui/icons';
import { view, renders, signedIn, ROLE_LABEL, BOOK_LABEL } from './view-state';

const floor = one<HTMLElement>(document, '.floor');
const nav = one<HTMLElement>(floor, '.stations');
const spend = one<HTMLAnchorElement>(floor, '.spend');

type Station = { key: string; detail: string; alert: number };
function list(s: State): Station[] {
  const low = s.items.filter(isLow).length;
  const pending = s.orders.filter((o) => o.status === 'pending').length;
  const incoming = s.orders.filter((o) => o.status === 'placed').length;
  const done = s.log.filter((l) => l.by === 'agent').length;
  const team = view.team;
  return [
    { key: 'approvals', detail: pending ? `${pending} waiting` : 'All clear', alert: pending },
    { key: 'inventory', detail: low ? `${low} low · ${s.items.length} items` : `${s.items.length} items`, alert: low },
    { key: 'orders', detail: incoming ? `${incoming} on the way` : `${s.orders.length} orders`, alert: 0 },
    { key: 'suppliers', detail: `${s.suppliers.length} on the map`, alert: 0 },
    { key: 'actions', detail: done ? `${done} by voice` : 'What it can do', alert: 0 },
    { key: 'activity', detail: s.log.length ? `${s.log.length} events` : 'Nothing yet', alert: 0 },
    ...(signedIn() ? [{ key: 'team', detail: team ? `${team.members.length} ${team.members.length === 1 ? 'person' : 'people'}` : ROLE_LABEL[view.me?.role || ''] || 'Members', alert: 0 }] : []),
  ];
}

let drawnKeys = '';
const glowing = (key: string) => (view.pinged[key] || 0) > Date.now();

export function drawStations(s: State) {
  renders.stations++;
  const approved = s.orders.filter((o) => ['placed', 'delivered'].includes(o.status)).reduce((a, o) => a + (o.total || 0), 0);
  const total = spend.querySelector('b');
  if (!total) spend.innerHTML = `<span>Approved </span>spend <b>${fmt(approved)}</b>`;
  else if (total.textContent !== fmt(approved)) total.textContent = fmt(approved);
  const stations = list(s);
  const keys = stations.map((x) => x.key).join();
  if (keys !== drawnKeys) {
    drawnKeys = keys;
    nav.innerHTML = stations.map(({ key }) => `<a class="station" href="#${key}" id="station-${key}" aria-haspopup="dialog">
      ${NAV_IC[key]}<span>${BOOK_LABEL[key]}<small></small></span></a>`).join('');
  }
  for (const { key, detail, alert } of stations) {
    const a = one<HTMLElement>(nav, `#station-${key}`);
    const small = one<HTMLElement>(a, 'small');
    if (small.textContent !== detail) small.textContent = detail;
    small.classList.toggle('attention', !!alert);
    a.classList.toggle('ping', glowing(key));
  }
}

/** Lights a station up for a moment after the agent used it. Never redraws the stations. */
export function ping(key: string) {
  view.pinged[key] = Date.now() + 2600;
  document.getElementById('station-' + key)?.classList.add('ping');
  window.setTimeout(() => { if (!glowing(key)) document.getElementById('station-' + key)?.classList.remove('ping'); }, 2700);
}
