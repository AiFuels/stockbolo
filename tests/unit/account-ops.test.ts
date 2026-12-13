// /api/account and /api/places against an in-memory Firestore: every op's guard, the command engine,
// the one-time migration, and the cost of op=data (reads, writes and sequential round trips).
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handle } from '../../api/account';
import { handle as places, queryFor } from '../../api/places';
import { body, clientIp, HttpError, MAX_BODY, type Req, type Who } from '../../api/_lib/accounts';
import type { DataResponse, ItemDoc, OrderDoc, OrgDoc, SupplierDoc } from '../../shared/api-types';
import { fakeFirestore } from './helpers/fake-firestore';

const who = (n: string): Who => ({ email: `${n}@test.invalid`, name: `Test ${n}`, picture: '', sub: n });
const O = who('owner'), M = who('manager'), S = who('staff'), X = who('outsider');
type Out = Record<string, unknown> & { status: number; error?: string };
let f = fakeFirestore();

async function call(u: Who, op: string, payload?: unknown, qs = ''): Promise<Out> {
  let out = '';
  const res = { statusCode: 200, setHeader() {}, end(s?: string) { out = s || ''; } };
  const req: Req = { url: `/api/account?op=${op}${qs}`, method: payload === undefined ? 'GET' : 'POST', headers: {}, body: payload ?? {} };
  await handle(u, req, res, f.db);
  return { status: res.statusCode, ...(JSON.parse(out || '{}') as Record<string, unknown>) };
}
async function cafe() {
  await call(O, 'me');
  const ob = await call(O, 'onboard', { cafe: 'Test Café' });
  assert.equal(ob.status, 200);
  const orgId = ob.orgId as string;
  for (const [u, role] of [[M, 'manager'], [S, 'staff']] as const) {
    const inv = await call(O, 'invite', { email: u.email, role });
    assert.equal(inv.status, 200);
    assert.equal((await call(u, 'acceptInvite', { token: inv.token })).status, 200);
  }
  return orgId;
}
const data = async (u: Who) => (await call(u, 'data')) as unknown as DataResponse & { status: number };

beforeEach(() => { f = fakeFirestore(); });

describe('onboarding and op=data', () => {
  test('a new café starts from the shared seed with real prices, PO numbers and a delivery record', async () => {
    const orgId = await cafe();
    const D = await data(S);
    assert.equal(D.items.length, 16);
    assert.equal(D.suppliers.length, 3);
    const paneer = D.items.find((i) => i.key === 'paneer');
    assert.equal(paneer?.stock, 6);
    const sharma = D.suppliers.find((s) => s.id === 'sharma');
    assert.equal(sharma?.prices?.[paneer!.id], 340, 'one seed: the same price as the demo');
    assert.equal(sharma?.recent?.length, 10);
    assert.deepEqual(D.orders.map((o) => [o.seq, o.status]), [[1002, 'pending'], [1001, 'placed']]);
    assert.deepEqual(D.org, { id: orgId, name: 'Test Café', location: null, schema: 2, rev: D.org.rev });
    assert.deepEqual(D.log, []);
  });
  test('op=data costs no writes and at most two sequential round trips', async () => {
    await cafe();
    f.reset();
    const D = await data(S);
    assert.equal(D.status, 200);
    assert.equal(f.counts.writes, 0, f.counts.ops.join('\n'));
    assert.ok(f.counts.rounds <= 2, `round trips: ${f.counts.rounds}\n${f.counts.ops.join('\n')}`);
  });
  test('lastActive is touched at most every 10 minutes, in one batch', async () => {
    const orgId = await cafe();
    f.put(`users/${S.email}`, { ...f.doc(`users/${S.email}`), lastActive: Date.now() - 11 * 60_000 });
    f.reset();
    await data(S);
    assert.equal(f.counts.writes, 3);
    assert.ok(Number(f.doc(`orgs/${orgId}/members/${S.email}`)?.lastActive) > Date.now() - 5000);
    f.reset();
    await data(S);
    assert.equal(f.counts.writes, 0);
  });
  test('op=since answers {changed:false} until something moves', async () => {
    await cafe();
    const D = await data(S);
    const same = await call(S, 'since', undefined, `&rev=${D.org.rev}`);
    assert.deepEqual(same, { status: 200, changed: false, rev: D.org.rev });
    await call(S, 'cmd', { cmds: [{ op: 'count', id: 'paneer', qty: 2 }] });
    const moved = await call(S, 'since', undefined, `&rev=${D.org.rev}`) as unknown as DataResponse & { changed: boolean };
    assert.equal(moved.changed, true);
    assert.equal(moved.items.find((i) => i.id === 'paneer')?.stock, 2);
  });
  test('no café yet, unknown op, wrong method', async () => {
    await call(X, 'me');
    assert.equal((await call(X, 'data')).status, 409);
    await cafe();
    assert.equal((await call(O, 'nope')).status, 404);
    assert.equal((await call(O, 'cmd')).status, 405);
    const again = await call(O, 'onboard', { cafe: 'Second' });
    assert.equal(again.status, 200, 'onboarding twice returns the existing café');
    assert.equal((await call(X, 'onboard', { cafe: '  ' })).status, 400);
  });
});

describe('commands', () => {
  test('staff count, waste and draft; only managers approve, send and receive', async () => {
    const orgId = await cafe();
    const log = { tool: 'update_stock', args: { updates: [{ item: 'paneer', qty: 4 }] }, ok: true, summary: 'Paneer 6→4kg', by: 'agent' };
    assert.equal((await call(S, 'cmd', { cmds: [{ op: 'count', id: 'paneer', qty: 4 }], log })).status, 200);
    assert.equal(f.doc(`orgs/${orgId}/items/paneer`)?.stock, 4);
    const w = await call(S, 'cmd', { cmds: [{ op: 'waste', id: 'paneer', qty: 1, reason: 'spoiled', cost: 340 }] });
    assert.equal(w.status, 200);
    assert.equal(f.doc(`orgs/${orgId}/items/paneer`)?.stock, 3);
    const d = await call(S, 'cmd', { cmds: [{ op: 'draft', supplier: 'gupta', seq: 1003, lines: [{ name: 'Atta', qty: 10, unit: 'kg', rate: 39, itemId: 'atta' }] }] });
    const { id, seq } = (d.results as { id: string; seq: number }[])[0]!;
    assert.equal(seq, 1003);
    for (const op of ['approve', 'place', 'receive', 'reject']) assert.equal((await call(S, 'cmd', { cmds: [{ op, id }] })).status, 403, op);
    assert.equal((await call(M, 'cmd', { cmds: [{ op: 'place', id }] })).status, 409, 'not approved yet');
    assert.equal((await call(M, 'cmd', { cmds: [{ op: 'receive', id }] })).status, 409, 'not sent yet');
    assert.equal((await call(M, 'cmd', { cmds: [{ op: 'approve', id, by: 'Owner by voice' }, { op: 'place', id, message: 'Namaste' }] })).status, 200);
    assert.equal((await call(M, 'cmd', { cmds: [{ op: 'reject', id }] })).status, 409);
    const atta = Number(f.doc(`orgs/${orgId}/items/atta`)?.stock);
    const before = f.doc(`orgs/${orgId}/suppliers/gupta`) as SupplierDoc;
    assert.equal((await call(M, 'cmd', { cmds: [{ op: 'receive', id, got: [8], onTime: false, mins: 90 }] })).status, 200);
    assert.equal((await call(M, 'cmd', { cmds: [{ op: 'receive', id, got: [8], onTime: false }] })).status, 200, 'a repeat changes nothing');
    assert.equal(f.doc(`orgs/${orgId}/items/atta`)?.stock, atta + 8);
    const after = f.doc(`orgs/${orgId}/suppliers/gupta`) as SupplierDoc;
    assert.equal(after.deliveries, (before.deliveries || 0) + 1);
    assert.ok((after.onTime || 0) < (before.onTime || 0));
    assert.equal(after.recent?.at(-1)?.po, 'PO-1003');
    assert.equal(after.recent?.at(-1)?.onTime, false);
    assert.equal(after.recent?.length, 10);
    assert.ok(f.doc(`orgs/${orgId}/suppliers/gupta/deliveries/${id}`));
    const D = await data(S);
    assert.equal(D.waste[0]?.reason, 'spoiled');
    assert.equal(D.log[0]?.summary, 'Paneer 6→4kg');
    const o = D.orders.find((x) => x.id === id) as OrderDoc;
    assert.deepEqual([o.status, o.got, o.message], ['delivered', [8], 'Namaste']);
  });
  test('a failing command rejects the whole batch', async () => {
    const orgId = await cafe();
    const r = await call(S, 'cmd', { cmds: [{ op: 'count', id: 'paneer', qty: 1 }, { op: 'count', id: 'nothing', qty: 1 }] });
    assert.equal(r.status, 404);
    assert.equal(f.doc(`orgs/${orgId}/items/paneer`)?.stock, 6);
  });
  test('every command body is checked before Firestore is touched', async () => {
    await cafe();
    const bad: [unknown, number][] = [
      [{ cmds: [] }, 400], [{ cmds: 'count' }, 400], [{ cmds: [{ op: 'explode' }] }, 400],
      [{ cmds: [{ op: 'count', id: 'paneer', qty: -1 }] }, 400], [{ cmds: [{ op: 'count', id: 'a/b', qty: 1 }] }, 400],
      [{ cmds: [{ op: 'count', id: 'paneer', qty: 'NaN' }] }, 400], [{ cmds: [{ op: 'waste', id: 'paneer', qty: 0 }] }, 400],
      [{ cmds: [{ op: 'draft', supplier: 'gupta', lines: [{ name: 'Atta', qty: 1, unit: '<b>kg</b>' }] }] }, 400],
      [{ cmds: [{ op: 'draft', supplier: 'nobody', lines: [{ name: 'Atta', qty: 1 }] }] }, 404],
      [{ cmds: [{ op: 'approve' }] }, 400], [{ cmds: [{ op: 'receive', id: 'x', got: [-1] }] }, 400],
      [{ cmds: [{ op: 'approve', id: 'nothing' }] }, 403],
    ];
    for (const [b, want] of bad) assert.equal((await call(S, 'cmd', b)).status, want, JSON.stringify(b));
    assert.equal((await call(M, 'cmd', { cmds: [{ op: 'approve', id: 'nothing' }] })).status, 404);
    assert.equal((await call(M, 'cmd', { cmds: [{ op: 'reject', id: 'x' }, { op: 'place', id: 'y' }, { op: 'receive', id: 'z', mins: 5000 }] })).status, 404);
  });
  test('older clients: count, draft, order and receive map onto the same commands', async () => {
    const orgId = await cafe();
    assert.equal((await call(S, 'count', { id: 'paneer', stock: 4 })).status, 200);
    assert.equal((await call(S, 'count', { id: 'paneer', stock: -4 })).status, 400);
    const dr = await call(S, 'draft', { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 4, unit: 'kg', rate: 380 }] });
    assert.equal(dr.status, 200);
    assert.equal(dr.seq, 1003);
    assert.equal((await call(S, 'draft', { supplier: 'nobody', lines: [{ name: 'Paneer', qty: 1 }] })).status, 404);
    assert.equal((await call(S, 'draft', { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 0 }] })).status, 400);
    assert.equal((await call(S, 'order', { id: dr.id, status: 'approved' })).status, 403);
    assert.equal((await call(M, 'order', { id: dr.id, status: 'maybe' })).status, 400);
    assert.equal((await call(M, 'order', { id: dr.id, status: 'approved' })).status, 200);
    assert.equal(f.doc(`orgs/${orgId}/orders/${dr.id}`)?.status, 'placed');
    assert.equal((await call(M, 'receive', { id: dr.id, onTime: true })).status, 200);
    assert.equal(f.doc(`orgs/${orgId}/items/paneer`)?.stock, 8, 'matched by name and unit');
    const other = (await data(S)).orders.find((o) => o.status === 'pending')!;
    assert.equal((await call(M, 'order', { id: other.id, status: 'rejected' })).status, 200);
    assert.equal((await call(M, 'order', { id: other.id, status: 'approved' })).status, 409);
  });
});

describe('inventory, team and café ops', () => {
  test('items: unit checked, known items get their key, a price goes to the usual supplier, delete', async () => {
    const orgId = await cafe();
    assert.equal((await call(S, 'item', { name: 'x' })).status, 403);
    assert.equal((await call(M, 'item', { name: 'Masala', unit: '<script>' })).status, 400);
    assert.equal((await call(M, 'item', { name: '' })).status, 400);
    assert.equal((await call(M, 'item', { name: 'Saffron', unit: 'g', stock: 5, reorder: 1, supplier: 'patil', price: 300 })).status, 200);
    const D = await data(S);
    const saffron = D.items.find((i) => i.name === 'Saffron') as ItemDoc & { id: string };
    assert.equal(saffron.par, 2);
    assert.equal(D.suppliers.find((s) => s.id === 'patil')?.prices?.[saffron.id], 300);
    assert.equal((await call(M, 'item', { id: saffron.id, name: 'Saffron', unit: 'g', stock: 2 })).status, 200);
    assert.equal((await call(M, 'delItem', { id: saffron.id })).status, 200);
    assert.equal((await call(M, 'delItem', {})).status, 400);
    assert.equal(f.doc(`orgs/${orgId}`)?.itemCount, 16);
  });
  test('team: invites, roles, the last-owner rule and deleting the café', async () => {
    const orgId = await cafe();
    const t = await call(S, 'team');
    assert.equal((t.members as unknown[]).length, 3);
    assert.deepEqual(t.invites, []);
    assert.equal((await call(O, 'invite', { email: 'nope', role: 'staff' })).status, 400);
    assert.equal((await call(O, 'invite', { email: X.email, role: 'god' })).status, 400);
    assert.equal((await call(O, 'invite', { email: S.email, role: 'staff' })).status, 409);
    const inv = await call(O, 'invite', { email: X.email, role: 'staff' });
    const inv2 = await call(O, 'invite', { email: X.email, role: 'manager' });
    assert.equal((await call(X, 'acceptInvite', { token: inv.token })).status, 409, 'replaced by the newer invite');
    assert.equal(((await call(O, 'team')).invites as unknown[]).length, 1);
    assert.equal((await call(O, 'revokeInvite', { token: inv2.token })).status, 200);
    assert.equal((await call(O, 'revokeInvite', { token: inv2.token })).status, 409);
    assert.equal((await call(O, 'revokeInvite', {})).status, 404);
    assert.equal((await call(M, 'setRole', { email: S.email, role: 'manager' })).status, 403);
    assert.equal((await call(O, 'setRole', { email: S.email, role: 'boss' })).status, 400);
    assert.equal((await call(O, 'setRole', { email: X.email, role: 'staff' })).status, 409);
    assert.equal((await call(O, 'setRole', { email: O.email, role: 'manager' })).status, 409, 'last owner');
    assert.equal((await call(O, 'removeMember', { email: S.email })).status, 200);
    assert.equal((await call(S, 'data')).status, 409, 'removed member loses access');
    assert.equal((await call(O, 'renameOrg', { name: '' })).status, 400);
    assert.equal((await call(O, 'renameOrg', { name: 'Renamed' })).status, 200);
    assert.equal((await call(O, 'deleteOrg', { confirm: 'Test Café' })).status, 400);
    await call(M, 'cmd', { cmds: [{ op: 'receive', id: (await data(M)).orders.find((o) => o.status === 'placed')!.id, onTime: true }] });
    await call(M, 'cmd', { cmds: [{ op: 'count', id: 'paneer', qty: 1 }], log: { tool: 'update_stock', ok: true, summary: 's', by: 'manager' } });
    assert.equal((await call(O, 'deleteOrg', { confirm: 'Renamed' })).status, 200);
    assert.deepEqual([...f.docs.keys()].filter((k) => k.includes(orgId)), [], 'nothing of the café is left, deliveries and log included');
    const me = await call(M, 'me');
    assert.equal(me.org, null);
  });
  test('switching cafés and joining on first sign-in', async () => {
    const orgId = await cafe();
    const inv = await call(O, 'invite', { email: X.email, role: 'staff' });
    const me = await call(X, 'me');
    assert.equal((me.org as { id: string }).id, orgId, 'joined straight away');
    assert.equal(me.role, 'staff');
    const other = await call(X, 'onboard', { cafe: 'Other' });
    assert.equal(other.orgId, orgId, 'already in a café');
    assert.equal((await call(X, 'switch', { orgId: 'nope' })).status, 403);
    assert.equal((await call(X, 'switch', { orgId })).status, 200);
    assert.equal((await call(X, 'acceptInvite', { token: inv.token })).status, 200, 'accepting again is harmless');
    assert.equal((await call(X, 'acceptInvite', {})).status, 400);
    assert.equal((await call(X, 'acceptInvite', { token: 'missing' })).status, 409);
  });
  test('a café made before roles: its creator becomes the owner', async () => {
    f.put(`users/${O.email}`, { email: O.email, name: O.name, picture: '', orgId: 'old', orgs: {}, createdAt: 1, lastActive: Date.now() });
    f.put('orgs/old', { name: 'Old Café', ownerEmail: O.email, createdAt: 1 });
    const me = await call(O, 'me');
    assert.equal(me.role, 'owner');
    assert.equal(f.doc(`orgs/old/members/${O.email}`)?.role, 'owner');
  });
});

describe('migration of older cafés', () => {
  test('prices from the seed, stable PO numbers, item keys, approved→placed; a second run does nothing', async () => {
    const now = Date.now();
    f.put(`users/${O.email}`, { email: O.email, name: O.name, picture: '', orgId: 'legacy', orgs: { legacy: 'Legacy' }, createdAt: 1, lastActive: now });
    f.put('orgs/legacy', { name: 'Legacy', ownerEmail: O.email, createdAt: 1 } satisfies Partial<OrgDoc>);
    f.put(`orgs/legacy/members/${O.email}`, { email: O.email, role: 'owner', name: O.name, picture: '' });
    f.put('orgs/legacy/items/a1', { name: 'Paneer', unit: 'kg', stock: 2, reorder: 3, supplier: 'sharma' });
    f.put('orgs/legacy/items/a2', { name: 'Tamatar (tomato)', unit: 'kg', stock: 9, reorder: 6, supplier: 'patil' });
    f.put('orgs/legacy/items/a3', { name: 'Kesar', unit: 'g', stock: 1, reorder: 1, supplier: 'gp_x' });
    f.put('orgs/legacy/suppliers/sharma', { name: 'Sharma Dairy & Provisions', area: 'Camp, Pune', priceNote: 'Paneer ₹380/kg', onTime: 0.94, deliveries: 31 });
    f.put('orgs/legacy/suppliers/gp_x', { name: 'Google Place', lat: 1, lng: 2, onTime: null, deliveries: 0, priceNote: '' });
    f.put('orgs/legacy/orders/o2', { supplier: 'patil', lines: [{ name: 'Tamatar (tomato)', qty: 10, unit: 'kg', rate: 32 }], total: 320, status: 'approved', createdAt: now - 1000, decidedAt: now - 500 });
    f.put('orgs/legacy/orders/o1', { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 5, unit: 'kg', rate: 380 }], total: 1900, status: 'pending', createdAt: now - 2000 });
    const before = await data(O);
    assert.equal(before.org.schema, 1);
    const m = await call(O, 'migrate', {});
    assert.deepEqual(m, { status: 200, ok: true, migrated: true });
    const D = await data(O);
    assert.equal(D.org.schema, 2);
    assert.equal(D.suppliers.find((s) => s.id === 'sharma')?.prices?.a1, 340);
    assert.equal(D.suppliers.find((s) => s.id === 'sharma')?.lat, 18.5146);
    assert.deepEqual(D.suppliers.find((s) => s.id === 'gp_x')?.prices, {});
    assert.deepEqual(D.items.map((i) => [i.id, i.key, i.par]), [['a3', undefined, 2], ['a1', 'paneer', 8], ['a2', 'tamatar', 15]]);
    assert.deepEqual(D.orders.map((o) => [o.id, o.seq, o.status, o.lines[0]?.itemId]), [['o2', 1002, 'placed', 'a2'], ['o1', 1001, 'pending', 'a1']]);
    assert.equal(f.doc('orgs/legacy')?.orderSeq, 1002);
    assert.deepEqual(await call(O, 'migrate', {}), { status: 200, ok: true, migrated: false });
    const d = await call(O, 'cmd', { cmds: [{ op: 'draft', supplier: 'sharma', lines: [{ name: 'Paneer', qty: 1, unit: 'kg', rate: 340, itemId: 'a1' }] }] });
    assert.equal((d.results as { seq: number }[])[0]?.seq, 1003);
  });
});

describe('request bodies and errors', () => {
  const stream = (s: string, headers: Record<string, string> = {}): Req => Object.assign(Readable.from([Buffer.from(s)]), { headers, url: '/', method: 'POST' });
  test('64 KB cap (413), bad JSON (400), wrong content type (415)', async () => {
    await assert.rejects(body(stream('x'.repeat(MAX_BODY + 1))), (e: HttpError) => e.status === 413);
    await assert.rejects(body({ headers: {}, body: 'x'.repeat(MAX_BODY + 1) }), (e: HttpError) => e.status === 413);
    await assert.rejects(body(stream('{nope', { 'content-type': 'application/json' })), (e: HttpError) => e.status === 400);
    await assert.rejects(body(stream('a=b', { 'content-type': 'application/x-www-form-urlencoded' })), (e: HttpError) => e.status === 415);
    assert.deepEqual(await body(stream('{"a":1}')), { a: 1 });
    assert.deepEqual(await body(stream('')), {});
    assert.deepEqual(await body({ headers: {} }), {});
    assert.deepEqual(await body({ headers: {}, body: '{"b":2}' }), { b: 2 });
    await cafe();
    let out = '';
    const res = { statusCode: 0, setHeader() {}, end(s?: string) { out = s || ''; } };
    await handle(S, { url: '/api/account?op=cmd', method: 'POST', headers: {}, body: '{oops' }, res, f.db);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(JSON.parse(out), { error: 'Bad JSON' });
  });
  test('a 500 says "server error" and logs the detail', async () => {
    const broken = { collection() { throw new Error('secret internal path projects/x/databases'); } } as never;
    let out = '';
    const res = { statusCode: 0, setHeader() {}, end(s?: string) { out = s || ''; } };
    const logged: string[] = [];
    const orig = console.error;
    console.error = (s: string) => { logged.push(s); };
    try { await handle(S, { url: '/api/account?op=data', method: 'GET', headers: { 'x-cloud-trace-context': 'abc/1;o=1' }, body: {} }, res, broken); }
    finally { console.error = orig; }
    assert.equal(res.statusCode, 500);
    assert.deepEqual(JSON.parse(out), { error: 'server error' });
    const line = JSON.parse(logged[0] || '{}') as Record<string, string>;
    assert.equal(line.severity, 'ERROR');
    assert.match(line.message || '', /secret internal path/);
    assert.match(line['logging.googleapis.com/trace'] || '', /traces\/abc$/);
  });
});

describe('places', () => {
  async function search(me: Who | null, item: string, ip = '203.0.113.9'): Promise<Out> {
    let out = '';
    const res = { statusCode: 0, setHeader() {}, end(s?: string) { out = s || ''; } };
    await places(me, ip, { url: `/api/places?op=search&item=${item}`, method: 'GET', headers: {} }, res, f.db);
    return { status: res.statusCode, ...(JSON.parse(out || '{}') as Record<string, unknown>) };
  }
  test('the client IP is the last X-Forwarded-For entry', () => {
    assert.equal(clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1, 34.1.1.1' } }), '34.1.1.1');
    assert.equal(clientIp({ headers: {}, socket: { remoteAddress: '::1' } }), '::1');
    assert.equal(clientIp({ headers: {} }), 'local');
  });
  test('anonymous searches use only the fixed kinds and share a monthly sub-cap', async () => {
    assert.equal(queryFor('anything at all', false).query, 'restaurant supplies wholesaler');
    assert.equal(queryFor('anything at all', true).query, 'anything at all wholesaler');
    assert.equal(queryFor('paneer', false).kind, 'dairy wholesaler');
    const month = new Date().toISOString().slice(0, 7);
    f.put(`placesUsage/${month}`, { search: 10, anonSearch: 100 });
    const r = await search(null, 'paneer');
    assert.equal(r.status, 429);
    assert.match(String(r.error), /demo has used this month/);
    const signedIn = await search(S, 'paneer');
    assert.equal(signedIn.status, 403, 'signed in without a café');
  });
  test('setting the café location bumps the revision so other devices pick it up', async () => {
    const orgId = await cafe();
    const rev = Number(f.doc(`orgs/${orgId}`)?.rev);
    let out = '';
    const res = { statusCode: 0, setHeader() {}, end(s?: string) { out = s || ''; } };
    await places(O, '1.1.1.1', { url: '/api/places?op=setLocation', method: 'POST', headers: {}, body: { lat: 19.07, lng: 72.88, label: 'Mumbai' } }, res, f.db);
    assert.equal(res.statusCode, 200, out);
    assert.ok(Number(f.doc(`orgs/${orgId}`)?.rev) > rev);
    assert.equal((await data(S)).org.location?.label, 'Mumbai');
    const r = await search(S, 'paneer', '1.1.1.2');
    assert.equal(r.status, 503, 'no PLACES_KEY in tests: a clean error, not a leak');
    assert.equal(r.error, 'Supplier search is not set up on this server');
  });
});
