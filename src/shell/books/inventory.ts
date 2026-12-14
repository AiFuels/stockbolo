// The Inventory book: one card per item, patched by item id. A card being counted or edited is left
// alone by store updates, so a half-typed number survives the agent changing other stock.
import { esc } from '../../../shared/text';
import { api } from '../../gauth';
import { getState, isLow, countItem, type State } from '../../store';
import { noteToAgent } from '../../voice/hooks';
import { patchKeyed } from '../../ui/dom';
import { announce } from '../../ui/announce';
import { toast } from '../../ui/toast';
import { itemIcon, PEN, BIN } from '../../ui/icons';
import { view, hooks, signedIn, can, type Book } from '../view-state';

type Item = State['items'][number];
const editable = () => signedIn() && can('manager');

function countCard(i: Item) {
  return `<div id="item-${esc(i.id)}" class="ic edit" data-count-id="${esc(i.id)}">
    <div class="ic-top"><div class="ic-pic">${itemIcon(i)}</div><div class="ic-nm"><b>${esc(i.name)}</b><small>Now ${esc(i.qty)} ${esc(i.unit)}</small></div></div>
    <label>Counted (${esc(i.unit)})<input name="count" type="number" step="any" min="0" value="${esc(i.qty)}"></label>
    <div class="row-actions"><button class="btn small line" data-cancel>Cancel</button><button class="btn small saffron" data-savecount>Save count</button></div></div>`;
}

function editCard(i: Partial<Item> = {}) {
  const opts = getState().suppliers.map((s) => `<option value="${esc(s.id)}" ${s.id === i.supplier ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  return `<div class="ic edit" data-id="${esc(i.rid || '')}">
    <label>Item<input name="name" value="${esc(i.name || '')}" placeholder="e.g. Paneer"></label>
    <div class="ed2"><label>In stock<input name="stock" type="number" step="any" value="${esc(i.qty ?? '')}"></label><label>Unit<input name="unit" value="${esc(i.unit || 'kg')}"></label></div>
    <label>Reorder at<input name="reorder" type="number" step="any" value="${esc(i.reorder ?? '')}"></label>
    <label>Supplier<select name="supplier"><option value="">None</option>${opts}</select></label>
    <div class="row-actions"><button class="btn small line" data-cancel>Cancel</button><button class="btn small saffron" data-save>Save</button></div>
  </div>`;
}

function itemCard(i: Item, s: State) {
  if (view.editing === i.id) return editCard(i);
  if (view.editing === 'count:' + i.id) return countCard(i);
  const low = isLow(i);
  const pct = Math.max(4, Math.min(100, Math.round((i.qty / Math.max(1, i.reorder * 2)) * 100)));
  const sup = s.suppliers.find((x) => x.id === i.supplier)?.name || i.hi || '';
  return `<div id="item-${esc(i.id)}" class="ic ${low ? 'low' : ''}">
    <div class="ic-top"><div class="ic-pic">${itemIcon(i)}</div><div class="ic-nm"><b>${esc(i.name)}</b><small>${esc(sup)}</small></div></div>
    <div class="ic-q"><b>${esc(i.qty)}</b><span>${esc(i.unit)}</span>${low ? '<em>Reorder</em>' : ''}</div>
    <div class="ic-bar"><i style="width:${pct}%"></i></div>
    <div class="ic-foot ic-row"><span>Reorder at ${esc(i.reorder)} ${esc(i.unit)}</span><div class="ic-act">
      <button class="btn small line" data-count="${esc(i.id)}">Count</button>
      ${editable() ? `<button class="ib" title="Edit" aria-label="Edit ${esc(i.name)}" data-edit="${esc(i.id)}">${PEN}</button><button class="ib" title="Delete" aria-label="Delete ${esc(i.name)}" data-del="${esc(i.id)}">${BIN}</button>` : ''}</div></div>
  </div>`;
}

/** The card key being edited, which store updates leave as it is. */
const editingKey = () => view.editing?.replace(/^count:/, '') ?? '';

function draw(page: HTMLElement, s = getState()) {
  const grid = page.querySelector<HTMLElement>('.grid');
  if (!grid) return;
  const items = [...s.items].sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || a.name.localeCompare(b.name));
  const rows = items.map((i) => ({ key: i.id, html: itemCard(i, s) }));
  if (view.editing === 'new') rows.unshift({ key: 'new', html: editCard() });
  patchKeyed(grid, rows, (key) => key === editingKey() && !!grid.querySelector(`[data-key="${CSS.escape(key)}"].edit`));
  const empty = grid.parentElement?.querySelector('.muted');
  if (!rows.length && !empty) grid.insertAdjacentHTML('afterend', '<p class="muted">No items yet.</p>');
  else if (rows.length) empty?.remove();
}

/** Opens or closes an edit form and puts focus in it (or back on the card's Count button). */
function setEditing(page: HTMLElement, key: string | null) {
  const was = editingKey();
  view.editing = key;
  draw(page);
  const form = page.querySelector<HTMLElement>('.edit');
  if (form) {
    form.scrollIntoView({ block: 'center' });
    form.querySelector<HTMLInputElement>('[name=name], [name=count]')?.focus({ preventScroll: true });
  } else if (was) page.querySelector<HTMLElement>(`[data-count="${CSS.escape(was)}"]`)?.focus({ preventScroll: true });
}

async function cloudEdit(page: HTMLElement, op: string, body: unknown, done: string) {
  try {
    await api(`/api/account?op=${op}`, { method: 'POST', body: JSON.stringify(body) });
    view.editing = null;
    await hooks.reloadCafe();
    draw(page);
    announce(done);
  } catch (e) { toast((e as Error).message, 'bad'); }
}

function onClick(page: HTMLElement, e: Event) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (!b) return;
  if (b.id === 'add') return setEditing(page, 'new');
  if (b.dataset.edit) return setEditing(page, b.dataset.edit);
  if (b.dataset.count) return setEditing(page, 'count:' + b.dataset.count);
  if (b.hasAttribute('data-cancel')) return setEditing(page, null);
  if (b.hasAttribute('data-savecount')) {
    const card = b.closest<HTMLElement>('[data-count-id]');
    const id = card?.dataset.countId;
    const qty = Number(card?.querySelector<HTMLInputElement>('[name=count]')?.value);
    if (!card || !id) return;
    const it = getState().items.find((i) => i.id === id);
    setEditing(page, null);
    countItem(id, qty);
    announce('Stock count saved');
    if (it) noteToAgent(`[Inventory book] ${it.name} counted at ${qty} ${it.unit}.`);
    return;
  }
  if (b.dataset.del) {
    const it = getState().items.find((i) => i.id === b.dataset.del);
    if (it?.rid && confirm(`Delete ${it.name}?`)) cloudEdit(page, 'delItem', { id: it.rid }, 'Item deleted');
    return;
  }
  if (b.hasAttribute('data-save')) {
    const card = b.closest<HTMLElement>('[data-id]');
    if (!card) return;
    const v = (n: string) => card.querySelector<HTMLInputElement>(`[name=${n}]`)?.value ?? '';
    cloudEdit(page, 'item', { id: card.dataset.id || undefined, name: v('name'), unit: v('unit'), stock: v('stock'), reorder: v('reorder'), supplier: v('supplier') }, 'Item saved');
  }
}

export const inventory: Book = {
  summary: (s) => `<span><b>${s.items.length}</b> items · <b>${s.items.filter(isLow).length}</b> low</span>${editable() ? '<button class="btn saffron small" id="add">Add item</button>' : '<span>Say a count, or tap Count</span>'}`,
  mount(page, s) {
    page.innerHTML = '<div class="grid"></div>';
    // One listener for the whole book (cards and the summary's Add button), so patches need no re-wiring.
    page.closest('dialog')?.addEventListener('click', (e) => onClick(page, e));
    draw(page, s);
    if (view.editing) setEditing(page, view.editing);
    if (view.showItem) {
      const selected = document.getElementById('item-' + view.showItem);
      selected?.classList.add('selected');
      selected?.scrollIntoView({ block: 'center' });
      view.showItem = '';
    }
  },
  update: (page, s) => draw(page, s),
};
