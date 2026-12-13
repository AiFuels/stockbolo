// The cloud layer end to end, without a network: fetch is routed to the real /api/account handler on an
// in-memory Firestore. Covers the server→state mapping, store commands → server commands, draft PO
// numbers, a second device's change arriving by poll, and a failed command reloading the café.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../../api/account';
import type { Who } from '../../api/_lib/accounts';
import type { DataResponse } from '../../shared/api-types';
import { seed } from '../../shared/seed';
import { fakeFirestore } from './helpers/fake-firestore';

// gauth.ts keeps the ID token in localStorage; Node 22 has none, and Node 25's needs a file.
const ls = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => { ls.set(k, v); }, removeItem: (k: string) => { ls.delete(k); } } });

const { loadCloud, poll, toState, toCmd, can, cloudActive } = await import('../../src/cloud');
const store = await import('../../src/store');

const f = fakeFirestore();
const who = (n: string): Who => ({ email: `${n}@test.invalid`, name: `Test ${n}`, picture: '', sub: n });
const O = who('owner'), S = who('staff');
let as: Who = O;
const posts: string[] = [];
async function call(u: Who, op: string, payload?: unknown): Promise<Record<string, unknown> & { status: number }> {
  let out = '';
  const res = { statusCode: 200, setHeader() {}, end(s?: string) { out = s || ''; } };
  await handle(u, { url: `/api/account?op=${op}`, method: payload === undefined ? 'GET' : 'POST', headers: {}, body: payload ?? {} }, res, f.db);
  return { status: res.statusCode, ...(JSON.parse(out || '{}') as Record<string, unknown>) };
}
globalThis.fetch = (async (path: string, init: RequestInit = {}) => {
  let out = '';
  const res = { statusCode: 200, setHeader() {}, end(s?: string) { out = s || ''; } };
  if (init.method === 'POST') posts.push(new URL(path, 'http://x').searchParams.get('op') || '');
  await handle(as, { url: path, method: init.method || 'GET', headers: {}, body: init.body ? JSON.parse(String(init.body)) : {} }, res, f.db);
  return { ok: res.statusCode < 400, status: res.statusCode, statusText: '', json: async () => JSON.parse(out || '{}') };
}) as unknown as typeof fetch;
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };
type R = Record<string, unknown> & { ok?: boolean };

let orgId = '';
before(async () => {
  await call(O, 'me');
  orgId = String((await call(O, 'onboard', { cafe: 'Chai Point Baner' })).orgId);
  const inv = await call(O, 'invite', { email: S.email, role: 'staff' });
  await call(S, 'acceptInvite', { token: inv.token });
});

describe('server records → state', () => {
  test('a plain mapping: real prices, real history, the café’s own name and no location until it is set', async () => {
    const D = (await call(O, 'data')) as unknown as DataResponse;
    const s = toState(D);
    const demo = seed();
    const rows = (l: typeof demo.items) => l.map((i) => [i.id, i.qty, i.par, i.hi]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    assert.deepEqual(rows(s.items), rows(demo.items));
    assert.deepEqual(s.suppliers.find((x) => x.id === 'sharma')?.prices, demo.suppliers[0]?.prices);
    assert.deepEqual(s.suppliers.find((x) => x.id === 'gupta')?.history.map((h) => h.onTime), demo.suppliers[1]?.history.map((h) => h.onTime));
    assert.deepEqual(s.orders.map((o) => [o.id, o.status, o.lines[0]?.item]), [['PO-1002', 'pending', 'paneer'], ['PO-1001', 'placed', 'tamatar']]);
    assert.deepEqual(s.cafe, { name: 'Chai Point Baner', location: null });
    assert.equal(s.seq, 1002);
  });
  test('legacy and sparse records map without inventing anything', () => {
    const s = toState({
      org: { id: 'x', name: 'X', location: { lat: 1, lng: 2 }, schema: 2, rev: 1 },
      items: [{ id: 'r1', name: 'Kesar', unit: 'g', stock: 3, reorder: 2 }],
      suppliers: [{ id: 'gp', name: 'Google Place', onTime: 0.8, deliveries: 5, prices: { r1: 250 }, outToday: ['r1'] }],
      orders: [{ id: 'abcdefgh', supplier: 'gp', lines: [{ name: 'Kesar', qty: 1, unit: 'g', rate: 250 }, { name: 'Gone', qty: 1, unit: 'kg', rate: 1 }], total: 251, status: 'delivered', createdAt: 5, decidedAt: 6, onTime: true, got: [1] }],
      log: [{ id: 'l', at: 9, tool: 'update_stock', args: '{bad', ok: true, summary: 's', by: 'agent', email: 'e' }],
      waste: [{ id: 'w', at: 8, itemId: 'r1', name: 'Kesar', qty: 1, unit: 'g', reason: 'spilled', cost: 250, by: 'e' }],
    }, [{ id: 1, at: 10, tool: 'get_stock', args: {}, ok: true, summary: 'read', by: 'agent' }, { id: 2, at: 7, tool: 'update_stock', args: {}, ok: true, summary: 'acked', by: 'agent' }]);
    const sup = s.suppliers[0]!;
    assert.ok(Number.isNaN(sup.lat), 'no made-up position');
    assert.deepEqual(sup.history, [], 'no made-up history');
    assert.deepEqual(sup.stats, { onTime: 0.8, deliveries: 5 });
    assert.deepEqual(sup.prices, { r1: 250 });
    assert.deepEqual(sup.outToday, ['r1']);
    assert.equal(s.items[0]?.par, 4);
    assert.deepEqual(s.items[0]?.aliases, ['kesar']);
    const o = s.orders[0]!;
    assert.deepEqual([o.id, o.approvedAt, o.onTime, o.lines[1]?.item, o.received?.[1]?.got], ['PO-abcdef', 6, true, 'gone', 1]);
    assert.deepEqual(s.log.map((l) => [l.tool, l.summary, l.id]), [['get_stock', 'read', 2], ['update_stock', 's', 1]], 'local read-only lines kept, acked ones replaced');
    assert.equal(s.log[1]?.args, '{bad');
    assert.equal(s.waste?.[0]?.item, 'r1');
    assert.deepEqual(s.cafe?.location, { lat: 1, lng: 2 });
  });
  test('store commands map to server ids, and are held back when the record has none', () => {
    const s = seed();
    s.items[0]!.rid = 'R0';
    s.orders.push({ id: 'PO-5', rid: 'OR5', supplier: 'sharma', lines: [], total: 0, status: 'approved', createdAt: 0 });
    assert.deepEqual(toCmd({ op: 'count', item: 'paneer', qty: 2 }, s), { op: 'count', id: 'R0', qty: 2 });
    assert.equal(toCmd({ op: 'count', item: 'doodh', qty: 2 }, s), null);
    assert.equal(toCmd({ op: 'waste', item: 'doodh', qty: 1, unit: 'L', reason: 'x', cost: 1 }, s), null);
    assert.deepEqual(toCmd({ op: 'waste', item: 'paneer', qty: 1, unit: 'kg', reason: 'x', cost: 1 }, s), { op: 'waste', id: 'R0', qty: 1, reason: 'x', cost: 1 });
    assert.deepEqual(toCmd({ op: 'draft', po: 'PO-6', seq: 6, supplier: 'sharma', total: 2, lines: [{ item: 'paneer', name: 'Paneer', qty: 1, unit: 'kg', rate: 1 }, { item: 'doodh', name: 'Doodh', qty: 1, unit: 'L', rate: 1 }] }, s),
      { op: 'draft', supplier: 'sharma', seq: 6, lines: [{ name: 'Paneer', qty: 1, unit: 'kg', rate: 1, itemId: 'R0' }, { name: 'Doodh', qty: 1, unit: 'L', rate: 1 }] });
    assert.deepEqual(toCmd({ op: 'approve', po: 'PO-5', by: 'me' }, s), { op: 'approve', id: 'OR5', by: 'me' });
    assert.deepEqual(toCmd({ op: 'reject', po: 'PO-5' }, s), { op: 'reject', id: 'OR5' });
    assert.deepEqual(toCmd({ op: 'place', po: 'PO-5', message: 'm' }, s), { op: 'place', id: 'OR5', message: 'm' });
    assert.deepEqual(toCmd({ op: 'receive', po: 'PO-5', got: [1], onTime: true, mins: 30 }, s), { op: 'receive', id: 'OR5', got: [1], onTime: true, mins: 30 });
    assert.deepEqual(toCmd({ op: 'receive', po: 'PO-5', got: [1] }, s), { op: 'receive', id: 'OR5', got: [1] });
    assert.equal(toCmd({ op: 'approve', po: 'PO-404', by: '' }, s), null);
  });
});

describe('a signed-in café, end to end', () => {
  test('voice tools become server commands; read-only tools send nothing; PO numbers are stable', async () => {
    as = O;
    const errors: string[] = [];
    await loadCloud({ org: orgId, role: 'owner', error: (m) => errors.push(m) });
    assert.equal(cloudActive(), true);
    assert.equal(can('owner'), true);
    const t = store.tools;
    posts.length = 0;
    let notes = 0;
    const off = store.subscribe(() => { notes++; });
    t.get_stock({ item: 'paneer' });
    await settle();
    assert.equal(posts.length, 0, 'get_stock sends nothing');
    assert.equal(notes, 1, 'and notifies once');
    off();
    t.update_stock({ updates: [{ item: 'paneer', qty: 2 }], read_back_confirmed: true });
    const d = t.draft_purchase_order({ supplier: 'gupta', items: [{ item: 'atta', qty: 10 }] }) as R;
    assert.equal(d.po_id, 'PO-1003');
    t.approve_order({ po_id: 'PO-1003', spoken_by_owner: 'haan' });
    t.place_order({ po_id: 'PO-1003' });
    t.receive_goods({ po_id: 'PO-1003', received: [{ item: 'atta', qty: 9 }], on_time: true });
    t.log_wastage({ items: [{ item: 'doodh', qty: 1, reason: 'spoiled' }], read_back_confirmed: true });
    await settle();
    assert.deepEqual(posts, ['cmd', 'cmd', 'cmd', 'cmd', 'cmd', 'cmd']);
    assert.equal(errors.length, 0, errors.join());
    const D = (await call(O, 'data')) as unknown as DataResponse;
    const o = D.orders.find((x) => x.seq === 1003)!;
    assert.deepEqual([o.status, o.got, o.onTime], ['delivered', [9], true]);
    assert.equal(D.items.find((i) => i.id === 'paneer')?.stock, 2);
    assert.equal(D.items.find((i) => i.id === 'atta')?.stock, 22 + 9);
    assert.equal(D.items.find((i) => i.id === 'doodh')?.stock, 17);
    assert.equal(D.waste.length, 1);
    assert.deepEqual(D.log.map((l) => l.tool), ['log_wastage', 'receive_goods', 'place_order', 'approve_order', 'draft_purchase_order', 'update_stock']);
    assert.equal(D.suppliers.find((s) => s.id === 'gupta')?.recent?.at(-1)?.po, 'PO-1003');
    // Reload: the same PO number, the wastage and the log are still there.
    await loadCloud({ org: orgId, role: 'owner', error: (m) => errors.push(m) });
    const s = store.getState();
    assert.equal(s.orders[0]?.id, 'PO-1003');
    assert.equal(s.waste?.length, 1);
    assert.ok(s.log.some((l) => l.tool === 'get_stock'), 'this device’s read-only lines survive a reload of the café');
    assert.ok(s.log.some((l) => l.tool === 'log_wastage'));
  });
  test('another device’s change arrives on the next poll', async () => {
    as = O;
    posts.length = 0;
    await poll();
    assert.equal(store.findItem('paneer')?.qty, 2);
    await call(S, 'cmd', { cmds: [{ op: 'count', id: 'paneer', qty: 7 }], log: { tool: 'update_stock', ok: true, summary: 'Paneer 2→7kg', by: 'agent' } });
    await poll();
    assert.equal(store.findItem('paneer')?.qty, 7);
    assert.equal(store.getState().log.find((l) => l.tool === 'update_stock')?.summary, 'Paneer 2→7kg');
    assert.equal(posts.length, 0, 'polling only reads');
  });
  test('a PO number taken by another device is replaced by the server’s', async () => {
    await call(S, 'cmd', { cmds: [{ op: 'draft', supplier: 'patil', lines: [{ name: 'Aloo (potato)', qty: 3, unit: 'kg', rate: 24, itemId: 'aloo' }] }] });
    const d = store.tools.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'ghee', qty: 2 }] }) as R;
    assert.equal(d.po_id, 'PO-1004');
    await settle();
    assert.ok(store.findOrder('PO-1005')?.rid, 'renamed to the number the server gave it');
  });
  test('staff are stopped by the role guard; a rejected command reloads the café', async () => {
    as = S;
    const errors: string[] = [];
    await loadCloud({ org: orgId, role: 'staff', error: (m) => errors.push(m) });
    assert.equal(can('manager'), false);
    assert.match(String((store.tools.approve_order({ po_id: 'PO-1002' }) as R).error), /Only a manager/);
    // The order was decided on another device meanwhile: the server refuses, the café reloads.
    as = O;
    await loadCloud({ org: orgId, role: 'owner', error: (m) => errors.push(m) });
    const pending = store.getState().orders.find((o) => o.status === 'pending')!;
    await call(O, 'cmd', { cmds: [{ op: 'reject', id: pending.rid }] });
    store.tools.approve_order({ po_id: pending.id }, 'manager');
    await settle();
    assert.equal(errors.length, 1, errors.join());
    assert.equal(store.findOrder(pending.id)?.status, 'rejected');
  });
});
