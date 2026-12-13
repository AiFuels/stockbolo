// The kitchen store and every voice tool, hermetic: an in-memory storage, no BroadcastChannel, no network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, type Storage } from '../../src/store';
import { REGISTRY, TOOL_NAMES, minRoleOf, orderText, findOrder, supplierHint } from '../../src/domain/tools';
import { avgMins, isLow, lateThisMonth, onTimeRate, scorecards, UNKNOWN_ON_TIME } from '../../src/domain/scoring';
import { distanceKm, etaMin, straightKm } from '../../src/domain/geo';
import { can, type Role } from '../../shared/roles';
import { esc, norm } from '../../shared/text';
import { DEMO_CAFE, seed, seedItemFor, starterOrders } from '../../shared/seed';
import type { Command, Supplier } from '../../src/domain/types';

const mem = (): Storage & { data: Map<string, string>; writes: number } => {
  const data = new Map<string, string>();
  return { data, writes: 0, getItem: (k) => data.get(k) ?? null, setItem(k, v) { this.writes++; data.set(k, v); } };
};
const tick = () => new Promise<void>((r) => queueMicrotask(r));
function fresh() {
  const storage = mem();
  const store = createStore(storage, undefined, async () => ({ ok: true, status: 200, body: { kind: 'dairy wholesaler', radiusKm: 5, cafe: { label: 'Kesar Café, Pune' }, suppliers: [{ name: 'Milk Co', distanceKm: 1.2, rating: 4.5, reviews: 10, openNow: true, phone: '', area: 'Camp' }] } }));
  return { store, storage, t: store.tools };
}
type R = Record<string, unknown> & { ok?: boolean; error?: string };
const r = (x: unknown) => x as R;

// A full draft → approve → place → receive cycle, returning the PO id.
function cycle(t: ReturnType<typeof fresh>['t']) {
  const d = r(t.draft_purchase_order({ supplier: 'gupta', items: [{ item: 'atta', qty: 10 }, { item: 'chawal', qty: 5 }] }));
  assert.equal(d.ok, true);
  return d.po_id as string;
}

describe('lookups', () => {
  test('findItem by Hindi, alias, English, partial and canonical id', () => {
    const { store } = fresh();
    assert.equal(store.findItem('पनीर')?.id, 'paneer');
    assert.equal(store.findItem('दूध')?.id, 'doodh');
    assert.equal(store.findItem('kanda')?.id, 'pyaaz');
    assert.equal(store.findItem('Tomatoes')?.id, 'tamatar');
    assert.equal(store.findItem('green chilli')?.id, 'mirchi');
    assert.equal(store.findItem('Doodh (milk)')?.id, 'doodh');
    assert.equal(store.findItem('atta')?.id, 'atta');
    assert.equal(store.findItem('fresh basmati rice')?.id, 'chawal');
    assert.equal(store.findItem('unobtainium'), undefined);
    assert.equal(store.findItem(''), undefined);
  });
  test('findSupplier by id, name and owner', () => {
    const { store } = fresh();
    assert.equal(store.findSupplier('sharma')?.id, 'sharma');
    assert.equal(store.findSupplier('Gupta Wholesale')?.id, 'gupta');
    assert.equal(store.findSupplier('sunita')?.id, 'patil');
    assert.equal(store.findSupplier('nobody'), undefined);
    assert.equal(store.findSupplier(''), undefined);
  });
  test('findOrder parses PO ids however they are said', () => {
    const { store, t } = fresh();
    const id = cycle(t);
    assert.equal(id, 'PO-1001');
    for (const q of ['PO-1001', 'po 1001', 'PO1001', 1001, '1001', ' p.o. 1001 ']) assert.equal(store.findOrder(q)?.id, 'PO-1001', String(q));
    assert.equal(store.findOrder('PO-9999'), undefined);
    assert.equal(store.findOrder('one thousand one'), undefined);
    assert.equal(findOrder({ orders: [] }, undefined), undefined);
  });
  test('shared text helpers', () => {
    assert.equal(esc(`<a href="x" title='y'>&</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
    assert.equal(esc(null), '');
    assert.equal(norm('Doodh (milk)'), 'doodh milk');
    assert.equal(norm('  Crème  Brûlée! '), 'creme brulee');
    assert.equal(norm('हरी मिर्च'), 'हरी मिर्च');
  });
  test('the seed matcher maps café item names to known items once', () => {
    assert.equal(seedItemFor('Paneer')?.id, 'paneer');
    assert.equal(seedItemFor('Doodh (milk)')?.id, 'doodh');
    assert.equal(seedItemFor('Tamatar (tomato)')?.id, 'tamatar');
    assert.equal(seedItemFor('Paneer', new Set(['paneer'])), undefined);
    assert.equal(seedItemFor('Saffron'), undefined);
    assert.equal(seedItemFor(''), undefined);
  });
});

describe('every tool on the seed, twice', () => {
  // The second identical call must not change the state again (idempotent).
  const calls: [keyof typeof REGISTRY, unknown][] = [
    ['get_stock', { item: 'paneer' }], ['get_stock', {}], ['get_low_stock', {}], ['compare_suppliers', { items: ['paneer', 'ghee'] }],
    ['update_stock', { updates: [{ item: 'paneer', qty: 2 }], read_back_confirmed: true }],
    ['draft_purchase_order', { supplier: 'sharma', items: [{ item: 'paneer', qty: 5 }] }],
    ['approve_order', { spoken_by_owner: 'haan bhej do' }], ['place_order', {}], ['receive_goods', { supplier: 'sharma', on_time: true }],
    ['log_wastage', { items: [{ item: 'doodh', qty: 2, reason: 'spoiled' }], read_back_confirmed: true }],
    ['daily_summary', {}], ['list_orders', {}],
  ];
  test('each call succeeds and a repeat changes nothing', () => {
    const { store, t } = fresh();
    for (const [name, args] of calls) {
      const first = r(t[name](args));
      assert.notEqual(first.ok, false, `${name}: ${first.error}`);
      const snap = JSON.stringify({ i: store.getState().items, o: store.getState().orders, w: store.getState().waste, s: store.getState().suppliers });
      const again = r(t[name](args));
      assert.notEqual(again.ok, false, `${name} repeat: ${again.error}`);
      assert.equal(JSON.stringify({ i: store.getState().items, o: store.getState().orders, w: store.getState().waste, s: store.getState().suppliers }), snap, `${name} is not idempotent`);
    }
    // mark_delivered and reject_order, on their own orders
    const po = cycle(t);
    assert.equal(r(t.approve_order({ po_id: po }, 'manager')).ok, true);
    assert.equal(r(t.place_order({ po_id: po }, 'manager')).ok, true);
    assert.equal(r(t.mark_delivered({ po_id: po, on_time: false })).ok, true);
    assert.equal(r(t.mark_delivered({ po_id: po, on_time: false })).note, 'Already recorded.');
    const d = r(t.draft_purchase_order({ supplier: 'patil', items: [{ item: 'aloo', qty: 3 }] }));
    assert.equal(r(t.reject_order({ po_id: d.po_id })).ok, true);
    assert.equal(r(t.reject_order({ po_id: d.po_id })).ok, false);
  });
  test('find_suppliers (async) goes through the injected fetch', async () => {
    const { store, t } = fresh();
    const res = r(await t.find_suppliers({ item: 'paneer' }));
    assert.equal(res.ok, true);
    assert.equal((res.suppliers as unknown[]).length, 1);
    assert.match(store.getState().log[0]?.summary || '', /Milk Co/);
    const failing = createStore(mem(), undefined, async () => ({ ok: false, status: 429, body: { error: 'quota' } }));
    assert.equal(r(await failing.tools.find_suppliers({})).error, 'quota');
    const throwing = createStore(mem(), undefined, async () => { throw new Error('offline'); });
    assert.equal(r(await throwing.tools.find_suppliers({})).error, 'offline');
    const empty = createStore(mem(), undefined, async () => ({ ok: true, status: 200, body: { kind: 'wholesaler', radiusKm: 5, suppliers: [] } }));
    assert.equal(r(await empty.tools.find_suppliers({ radius_km: 50 })).ok, true);
  });
});

describe('update_stock and log_wastage', () => {
  test('refused without read-back', () => {
    const { t } = fresh();
    assert.equal(r(t.update_stock({ updates: [{ item: 'paneer', qty: 1 }] })).ok, false);
    assert.equal(r(t.log_wastage({ items: [{ item: 'paneer', qty: 1 }] })).ok, false);
  });
  test('a missing, non-numeric or negative qty is rejected, never NaN', () => {
    const { store, t } = fresh();
    for (const qty of [undefined, 'five', -1, Number.NaN, '']) {
      const res = r(t.update_stock({ updates: [{ item: 'paneer', qty }], read_back_confirmed: true }));
      assert.equal(res.ok, false, String(qty));
      assert.equal(store.findItem('paneer')?.qty, 6);
    }
    const mixed = r(t.update_stock({ updates: [{ item: 'paneer', qty: 4 }, { item: 'atta', qty: 'lots' }, { item: 'zzz', qty: 1 }], read_back_confirmed: true }));
    assert.equal(mixed.ok, true);
    assert.deepEqual(mixed.invalid_items, ['atta']);
    assert.deepEqual(mixed.unknown_items, ['zzz']);
    assert.equal(store.findItem('paneer')?.qty, 4);
    assert.equal(r(t.update_stock({ updates: [{ item: 'zzz', qty: 1 }], read_back_confirmed: true })).ok, false);
    assert.equal(r(t.log_wastage({ items: [{ item: 'paneer', qty: 'x' }], read_back_confirmed: true })).ok, false);
    assert.equal(r(t.log_wastage({ items: [{ item: 'zzz', qty: 1 }], read_back_confirmed: true })).ok, false);
  });
  test('wastage of an item with no stock records nothing and sends no command', () => {
    const { store, t } = fresh();
    t.update_stock({ updates: [{ item: 'paneer', qty: 0 }], read_back_confirmed: true });
    const sent: Command[][] = [];
    store.hydrate(store.getState());
    store.onCommands((c) => sent.push(c));
    const before = store.getState().waste?.length || 0;
    const res = r(t.log_wastage({ items: [{ item: 'paneer', qty: 1, reason: 'spoiled' }], read_back_confirmed: true }));
    assert.equal(res.ok, true);
    assert.equal(store.getState().waste?.length || 0, before);
    assert.equal(sent.length, 0);
  });
  test('grams and millilitres convert; wastage is capped at stock and costed at the cheapest price', () => {
    const { store, t } = fresh();
    t.update_stock({ updates: [{ item: 'paneer', qty: 2500, unit: 'g' }, { item: 'doodh', qty: 500, unit: 'ml' }], read_back_confirmed: true });
    assert.equal(store.findItem('paneer')?.qty, 2.5);
    assert.equal(store.findItem('doodh')?.qty, 0.5);
    const w = r(t.log_wastage({ items: [{ item: 'paneer', qty: 500, unit: 'g', reason: 'burnt' }, { item: 'doodh', qty: 5, unit: 'L' }, { item: 'zzz', qty: 1 }], read_back_confirmed: true }));
    assert.equal(w.ok, true);
    assert.equal(store.findItem('paneer')?.qty, 2);
    assert.equal(store.findItem('doodh')?.qty, 0);
    const waste = store.getState().waste || [];
    assert.equal(waste.find((x) => x.item === 'paneer')?.cost, 160); // 0.5 kg × ₹320 (Gupta, cheapest)
    assert.equal(waste.find((x) => x.item === 'doodh')?.qty, 0.5);
    t.log_wastage({ items: [{ item: 'tel', qty: 100, unit: 'ml' }], read_back_confirmed: true });
    assert.equal(store.findItem('tel')?.qty, 15.9);
    // An item no supplier prices costs 0.
    store.getState().items.push({ id: 'saffron', name: 'Saffron', hi: '', unit: 'g', qty: 5, reorder: 1, par: 5, aliases: ['saffron'] });
    t.log_wastage({ items: [{ item: 'saffron', qty: 1 }], read_back_confirmed: true });
    assert.equal(store.getState().waste?.[0]?.cost, 0);
  });
});

describe('the approval gate', () => {
  test('pending → approved → placed → delivered, never skipping a step', () => {
    const { store, t } = fresh();
    const po = cycle(t);
    assert.equal(r(t.place_order({ po_id: po })).ok, false, 'placing a pending order is refused');
    assert.equal(r(t.receive_goods({ po_id: po })).ok, false, 'receiving an unsent order is refused');
    assert.equal(r(t.mark_delivered({ po_id: po, on_time: true })).ok, false);
    assert.equal(r(t.approve_order({ po_id: po, spoken_by_owner: 'haan' })).status, 'approved');
    assert.equal(r(t.approve_order({ po_id: po })).status, 'approved', 'approving twice does nothing');
    assert.equal(r(t.reject_order({ po_id: po })).ok, false, 'an approved order cannot be rejected');
    assert.equal(r(t.place_order({})).status, 'placed');
    assert.equal(r(t.place_order({ po_id: po })).note, 'Already sent earlier; not sent again.');
    const o = store.findOrder(po)!;
    assert.match(o.message || '', /Kesar Café, Koregaon Park se order \*PO-1001\*/);
    const atta = store.findItem('atta')!.qty;
    const got = r(t.receive_goods({ supplier: 'gupta', received: [{ item: 'atta', qty: 8 }, { item: 'zzz', qty: 1 }], on_time: false }));
    assert.equal(got.ok, true);
    assert.equal(got.pay_less_by, '₹78');
    assert.equal(store.findItem('atta')!.qty, atta + 8);
    assert.equal(o.status, 'delivered');
    assert.equal(r(t.receive_goods({ po_id: po })).note, 'Already received earlier; nothing changed.');
    assert.equal(r(t.receive_goods({ supplier: 'patil' })).ok, false);
  });
  test('extra quantity, and receiving without saying on time or late', () => {
    const { store, t } = fresh();
    const po = cycle(t);
    t.approve_order({ po_id: po }); t.place_order({ po_id: po });
    const hist = store.findSupplier('gupta')!.history.length;
    const got = r(t.receive_goods({ po_id: po, received: [{ item: 'chawal', qty: 7 }] }));
    assert.equal((got.extra_items as unknown[]).length, 1);
    assert.equal(got.on_time_now, undefined);
    assert.equal(store.findSupplier('gupta')!.history.length, hist);
  });
  test('approval by supplier and by "the only one waiting", and ambiguity', () => {
    const { t } = fresh();
    assert.match(r(t.approve_order({})).error || '', /No pending order/);
    t.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'paneer', qty: 5 }] });
    t.draft_purchase_order({ supplier: 'gupta', items: [{ item: 'atta', qty: 5 }] });
    const amb = r(t.approve_order({}));
    assert.equal(amb.ok, false);
    assert.equal((amb.choices as unknown[]).length, 2);
    assert.equal(r(t.approve_order({ supplier: 'nobody' })).ok, false);
    assert.equal(r(t.approve_order({ po_id: 'PO-77' })).ok, false);
    assert.equal(r(t.approve_order({ supplier: 'sharma', spoken_by_owner: 'ho' })).status, 'approved');
    assert.equal(r(t.approve_order({ supplier: 'sharma' })).status, 'approved', 'the latest order for that supplier');
    assert.equal(r(t.place_order({ supplier: 'gupta' })).ok, false, 'gupta is still pending');
  });
  test('drafting: unknown supplier, nothing they stock, duplicates, default quantity, usual supplier without a price', () => {
    const { store, t } = fresh();
    assert.match(r(t.draft_purchase_order({ supplier: 'nobody', items: [] })).error || '', /Use sharma, gupta or patil/);
    assert.equal(r(t.draft_purchase_order({ supplier: 'patil', items: [{ item: 'ghee', qty: 1 }] })).ok, false);
    const a = r(t.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'paneer', qty: 5 }, { item: 'zzz', qty: 1 }], reason: 'cheapest' }));
    const b = r(t.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'paneer', qty: 5 }] }));
    assert.equal(b.po_id, a.po_id);
    assert.deepEqual(a.skipped, ['zzz']);
    const c = r(t.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'ghee' }] }));
    assert.match((c.lines as string[])[0] || '', /Ghee 2kg/, 'par 5 − 3 in stock');
    store.getState().items.push({ id: 'saffron', name: 'Saffron', hi: '', unit: 'g', qty: 0, reorder: 1, par: 5, aliases: ['saffron'], supplier: 'patil' });
    const d = r(t.draft_purchase_order({ supplier: 'patil', items: [{ item: 'saffron', qty: 2 }] }));
    assert.equal(d.ok, true);
    assert.equal(d.total, '₹0');
  });
  test('mark_delivered refuses unknown and unsent orders', () => {
    const { t } = fresh();
    assert.equal(r(t.mark_delivered({ po_id: 'PO-1' })).ok, false);
    const po = cycle(t);
    assert.equal(r(t.mark_delivered({ po_id: po, on_time: true })).ok, false);
  });
});

describe('role guard', () => {
  const roles: Role[] = ['staff', 'manager', 'owner'];
  test('the matrix: staff count, waste and draft; managers and owners approve, send and receive', () => {
    for (const role of roles) {
      for (const name of TOOL_NAMES) {
        const { store, t } = fresh();
        store.setGuard((tool) => (can(role, minRoleOf(tool)) ? null : 'Only a manager or the owner can do that.'));
        const res = r(t[name]({}));
        const refused = res.error === 'Only a manager or the owner can do that.';
        assert.equal(refused, !can(role, minRoleOf(name)), `${role} ${name}`);
        if (refused) assert.equal(store.getState().version, 0, 'a refusal changes nothing');
      }
    }
    assert.deepEqual(TOOL_NAMES.filter((n) => minRoleOf(n) === 'manager').sort(), ['approve_order', 'mark_delivered', 'place_order', 'receive_goods', 'reject_order']);
    assert.equal(minRoleOf('nope'), 'owner');
    assert.equal(can(undefined, 'staff'), false);
    assert.equal(can('god', 'staff'), false);
  });
  test('arguments of the wrong shape are refused before the tool runs', () => {
    const { store, t } = fresh();
    for (const [name, args] of [['update_stock', { updates: 'paneer 5' }], ['get_stock', 'paneer'], ['draft_purchase_order', { items: [{ qty: 2 }] }],
      ['approve_order', { po_id: { id: 1 } }], ['log_wastage', { read_back_confirmed: 'yes please' }], ['compare_suppliers', { items: [1] }],
      ['receive_goods', { received: [{ item: 'x', qty: true }] }]] as const) {
      const res = r(t[name](args));
      assert.equal(res.ok, false, name);
      assert.match(res.error || '', /wrong shape/);
    }
    assert.equal(store.getState().version, 0);
    // Loose but valid: numbers as strings, "true" as a boolean, a numeric PO id.
    assert.equal(r(t.update_stock({ updates: [{ item: 'paneer', qty: '3' }], read_back_confirmed: 'true' })).ok, true);
    assert.equal(r(t.get_stock(null)).items !== undefined, true);
  });
});

describe('saving and notifications', () => {
  test('read-only tools only log: no version bump, no save, one notification at most', async () => {
    const { store, storage, t } = fresh();
    let notes = 0;
    store.subscribe(() => { notes++; });
    const sent: Command[][] = [];
    store.onCommands((c) => sent.push(c));
    t.get_stock({}); t.get_low_stock(); t.list_orders(); t.daily_summary(); t.compare_suppliers({ items: ['paneer'] });
    await tick();
    assert.equal(store.getState().version, 0);
    assert.equal(storage.writes, 0);
    assert.equal(notes, 1);
    assert.equal(sent.length, 0);
    assert.equal(store.getState().log.length, 5);
  });
  test('a mutating tool saves once in the demo, and sends commands instead once hydrated', async () => {
    const { store, storage, t } = fresh();
    const sent: { cmds: Command[]; tool?: string }[] = [];
    store.onCommands((cmds, entry) => sent.push({ cmds, tool: entry?.tool }));
    t.update_stock({ updates: [{ item: 'paneer', qty: 1 }], read_back_confirmed: true });
    assert.equal(storage.writes, 1);
    assert.equal(sent.length, 0, 'the demo kitchen sends nothing');
    // A second store reads the saved kitchen back.
    const again = createStore({ getItem: (k) => storage.data.get(k) ?? null, setItem() {} });
    assert.equal(again.findItem('paneer')?.qty, 1);
    store.hydrate(seed());
    t.update_stock({ updates: [{ item: 'paneer', qty: 2 }, { item: 'atta', qty: 3 }], read_back_confirmed: true });
    const po = cycle(t);
    t.approve_order({ po_id: po }); t.place_order({ po_id: po }); t.receive_goods({ po_id: po, on_time: true });
    t.log_wastage({ items: [{ item: 'doodh', qty: 1 }], read_back_confirmed: true });
    t.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'paneer', qty: 1 }] });
    t.reject_order({ po_id: 'PO-1002' }, 'manager');
    store.countItem('ghee', 4);
    store.countItem('ghee', -1); store.countItem('nothing', 1);
    assert.equal(storage.writes, 1, 'nothing saved locally after hydrate');
    assert.deepEqual(sent.map((s) => s.cmds.map((c) => c.op).join('+')), ['count+count', 'draft', 'approve', 'place', 'receive', 'waste', 'draft', 'reject', 'count']);
    assert.deepEqual(sent.map((s) => s.tool), ['update_stock', 'draft_purchase_order', 'approve_order', 'place_order', 'receive_goods', 'log_wastage', 'draft_purchase_order', 'reject_order', 'update_stock']);
    const rec = sent[4]!.cmds[0] as Extract<Command, { op: 'receive' }>;
    assert.deepEqual(rec.got, [10, 5]);
    assert.equal(rec.onTime, true);
  });
  test('the BroadcastChannel opens lazily and a message from another tab reloads the kitchen', async () => {
    const storage = mem();
    let opened = 0;
    let onMessage: () => void = () => {};
    const posted: unknown[] = [];
    const store = createStore(storage, () => { opened++; return { postMessage: (m) => posted.push(m), addEventListener: (_t, fn) => { onMessage = fn; } }; });
    assert.equal(opened, 0, 'no channel at creation');
    store.subscribe(() => {});
    assert.equal(opened, 1);
    store.tools.update_stock({ updates: [{ item: 'paneer', qty: 1 }], read_back_confirmed: true });
    assert.deepEqual(posted, [1]);
    const other = createStore(storage);
    other.tools.update_stock({ updates: [{ item: 'paneer', qty: 9 }], read_back_confirmed: true });
    onMessage();
    assert.equal(store.findItem('paneer')?.qty, 9);
    store.hydrate(seed());
    onMessage();
    assert.equal(store.findItem('paneer')?.qty, 6, 'a hydrated store ignores the demo channel');
    store.resetDemo();
  });
  test('corrupt saved state falls back to the seed; resetDemo restores it', () => {
    const store = createStore({ getItem: () => '{nope', setItem() { throw new Error('full'); } });
    assert.equal(store.getState().items.length, 16);
    store.tools.update_stock({ updates: [{ item: 'paneer', qty: 1 }], read_back_confirmed: true });
    store.resetDemo();
    assert.equal(store.findItem('paneer')?.qty, 6);
    const none = createStore(null);
    assert.equal(none.getState().cafe?.name, DEMO_CAFE.name);
  });
});

describe('scoring and geography', () => {
  const base = seed().suppliers;
  test('scorecards rank on the weights and quote distance from the café', () => {
    const st = seed();
    const its = st.items.filter((i) => ['paneer', 'ghee'].includes(i.id));
    const cards = scorecards(st, its, DEMO_CAFE);
    assert.equal(cards[0]?.s.id, 'sharma');
    assert.deepEqual(cards.find((c) => c.s.id === 'gupta')?.missing.map((i) => i.id), ['ghee']);
    assert.equal(cards.find((c) => c.s.id === 'patil')?.score, 0);
    assert.equal(cards[0]?.km, distanceKm(base[0]!, DEMO_CAFE));
    assert.equal(scorecards(st, [], DEMO_CAFE).every((c) => c.score === 0), true);
  });
  test('on-time rate, lateness and minutes without made-up history', () => {
    const s = base[1] as Supplier;
    assert.equal(onTimeRate(s), 0.6);
    assert.ok(lateThisMonth(s) >= 1);
    const none: Supplier = { ...s, history: [] };
    assert.equal(onTimeRate(none), UNKNOWN_ON_TIME);
    assert.equal(onTimeRate({ ...none, stats: { onTime: 0.9, deliveries: 31 } }), 0.9);
    assert.equal(avgMins(none, DEMO_CAFE), etaMin(none, DEMO_CAFE));
    assert.equal(avgMins({ ...none, lat: Number.NaN }, DEMO_CAFE), 60);
    assert.equal(isLow({ id: 'x', name: 'x', hi: '', unit: 'kg', qty: 1, reorder: 1, par: 2, aliases: [] }), true);
  });
  test('distance needs both positions; the café comes in as an argument', () => {
    const elsewhere = { name: 'Other Café', location: { lat: 19.076, lng: 72.8777 } };
    assert.ok(distanceKm(base[0]!, elsewhere) > 100);
    assert.ok(distanceKm(base[0]!, DEMO_CAFE) < 10);
    assert.ok(Number.isNaN(distanceKm(base[0]!, { name: 'x', location: null })));
    assert.ok(Number.isNaN(straightKm({ lat: 1, lng: 2 }, null)));
    assert.match(orderText(starterOrders()[1]!, base[0]!, elsewhere), /^Namaste Sharma ji,\nOther Café se order \*PO-1002\*/);
    assert.equal(supplierHint({ suppliers: [] }), 'supplier name');
    assert.equal(supplierHint({ suppliers: [base[0]!] }), 'sharma');
  });
  test('a café without a saved location uses its suppliers’ centre, and tools do not quote that distance', () => {
    const { store, t } = fresh();
    store.hydrate({ ...seed(), cafe: { name: 'New Café', location: null } });
    assert.equal(store.cafe().approx, true);
    const ranking = r(t.compare_suppliers({ items: ['paneer'] })).ranking as { distance_km: number | null }[];
    assert.equal(ranking[0]?.distance_km, null);
    store.hydrate({ ...seed(), suppliers: [], cafe: { name: 'Empty Café', location: null } });
    assert.equal(store.cafe().location, null);
  });
});
