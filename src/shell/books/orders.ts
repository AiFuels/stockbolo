// The Approvals and Orders books: order cards from panels.ts, and the buttons on them, which use the
// same tools as the voice agent.
import { fmt, getState, tools, type State } from '../../store';
import { noteToAgent } from '../../voice/hooks';
import { announce } from '../../ui/announce';
import { toast } from '../../ui/toast';
import { view, can, panels, panelsReady, type Book } from '../view-state';

type Result = { ok?: boolean; error?: string; on_time_before?: unknown; on_time_now?: unknown };

function onClick(e: Event) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-act]');
  const id = b?.closest<HTMLElement>('.order')?.dataset.id;
  if (!b || !id) return;
  const act = b.dataset.act;
  const s = getState();
  const sup = s.suppliers.find((x) => x.id === s.orders.find((o) => o.id === id)?.supplier);
  const short = sup?.name.split(' ')[0] || 'Supplier';
  if (act === 'approve') {
    const r = tools.approve_order({ po_id: id, spoken_by_owner: '' }, 'manager') as Result;
    if (!r.ok) return toast(r.error || 'Could not approve', 'bad');
    tools.place_order({ po_id: id }, 'manager');
    announce(`${id} approved · on its way from ${short}`);
    noteToAgent(`[Approvals] ${id} was approved on screen and sent to ${sup?.owner}.`);
  } else if (act === 'reject') {
    tools.reject_order({ po_id: id }, 'manager');
    noteToAgent(`[Approvals] ${id} was rejected on screen.`);
  } else if (act === 'ontime' || act === 'late') {
    const r = tools.mark_delivered({ po_id: id, on_time: act === 'ontime' }, 'manager') as Result;
    if (!r.ok) return toast(r.error || 'Could not log the delivery', 'bad');
    toast(`${short} on-time record: ${r.on_time_before} → ${r.on_time_now}`, act === 'ontime' ? 'good' : 'bad');
    noteToAgent(`[Orders] ${id} delivered ${act === 'ontime' ? 'on time' : 'late'}.`);
  }
}

function book(onlyPending: boolean): Book {
  const draw = (s: State) => panels()?.renderOrders(s, { onlyPending, canApprove: can('manager') });
  return {
    summary(s) {
      const pending = s.orders.filter((o) => o.status === 'pending').length;
      if (onlyPending) return `<span><b>${pending}</b> waiting for a yes</span><span>Nothing goes to a supplier without approval</span>`;
      const incoming = s.orders.filter((o) => o.status === 'placed').length;
      const spend = s.orders.filter((o) => ['placed', 'delivered'].includes(o.status)).reduce((a, o) => a + (o.total || 0), 0);
      return `<span><b>${pending}</b> to approve</span><span><b>${incoming}</b> on the way</span><span><b>${fmt(spend)}</b> approved</span>`;
    },
    mount(page) {
      page.innerHTML = '<div class="tab orders on" id="tab-orders"></div>';
      page.addEventListener('click', onClick);
      panelsReady().then(() => {
        if (!page.isConnected) return;
        draw(getState());
        if (!onlyPending && view.deliveriesFirst) page.querySelector('.order.placed')?.scrollIntoView({ block: 'start' });
      });
    },
    update: (_page, s) => draw(s),
  };
}

export const approvals = book(true);
export const orders = book(false);
