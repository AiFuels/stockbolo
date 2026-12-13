// API role and invite rules (/api/account), driven through the real handler with throwaway test users.
// Runs against the Firestore emulator: npm run test:int:emu   (see tests/integration/harness.ts)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { check, exchange, run, status, who, type Who } from './harness';
import { handle } from '../../api/account';
import { fs } from '../../api/_lib/accounts';

const O = who('owner'), M = who('manager'), S = who('staff'), O2 = who('owner2'), X = who('outsider'), L = who('late');
const db = fs();
const cafe = `Test Café ${run}`, otherCafe = `Other Café ${run}`;
const orgIds: string[] = [];

async function call(u: Who, op: string, body?: any) {
  const x = exchange(`/api/account?op=${op}`, body);
  await handle(u, x.req, x.res, db);
  return x.result();
}

// Cleanup always runs, even when a check throws halfway: orgs (with their subcollections), users, invites.
after(async () => {
  for (const id of orgIds) await db.recursiveDelete(db.collection('orgs').doc(id));
  for (const u of [O, M, S, O2, X, L]) {
    await db.collection('users').doc(u.email).delete();
    const inv = await db.collection('invites').where('email', '==', u.email).get();
    await Promise.all(inv.docs.map((d) => d.ref.delete()));
  }
});

let orgId = '';
const tokens: Record<string, string> = {};

test('setup', async (t) => {
  await call(O, 'me');
  const ob = await call(O, 'onboard', { cafe });
  if (ob.orgId) orgIds.push(ob.orgId);
  await status(t, 'owner creates café', ob, 200);
  orgId = ob.orgId;
  const me = await call(O, 'me');
  await check(t, 'creator is owner', () => assert.equal(me.role, 'owner'));
});

test('invites', async (t) => {
  await status(t, 'invalid email refused', await call(O, 'invite', { email: 'not-an-email', role: 'staff' }), 400);
  await status(t, 'invalid role refused', await call(O, 'invite', { email: M.email, role: 'god' }), 400);
  const im = await call(O, 'invite', { email: M.email, role: 'manager' });
  const is = await call(O, 'invite', { email: S.email, role: 'staff' });
  const io = await call(O, 'invite', { email: O2.email, role: 'owner' });
  await check(t, 'owner invites manager, staff, owner', () => assert.deepEqual([im.status, is.status, io.status], [200, 200, 200]));
  tokens.staff = is.token;
  await status(t, 'invite link refused for a different Google account', await call(X, 'acceptInvite', { token: im.token }), 409);
  const mMe = await call(M, 'me');
  await check(t, 'manager joins on first sign-in', () => { assert.equal(mMe.role, 'manager'); assert.equal(mMe.org?.id, orgId); });
  await status(t, 'staff joins by opening the link', await call(S, 'acceptInvite', { token: is.token }), 200);
  await status(t, 'used invite cannot be reused', await call(X, 'acceptInvite', { token: is.token }), 409);
  await call(O2, 'me');
  const o2 = await call(O2, 'me');
  await check(t, 'second owner joins', () => assert.equal(o2.role, 'owner'));
  await status(t, 'inviting an existing member refused', await call(O, 'invite', { email: S.email, role: 'manager' }), 409);

  const rev = await call(O, 'invite', { email: L.email, role: 'staff' });
  await status(t, 'manager cannot revoke invites', await call(M, 'revokeInvite', { token: rev.token }), 403);
  await status(t, 'owner revokes invite', await call(O, 'revokeInvite', { token: rev.token }), 200);
  await status(t, 'revoked invite refused', await call(L, 'acceptInvite', { token: rev.token }), 409);
  const lMe = await call(L, 'me');
  await check(t, 'revoked invite does not auto-join', () => assert.equal(lMe.org, null));
  const exp = await call(O, 'invite', { email: L.email, role: 'staff' });
  await db.collection('invites').doc(exp.token).update({ expiresAt: Date.now() - 1000 });
  await status(t, 'expired invite refused', await call(L, 'acceptInvite', { token: exp.token }), 409);
  const lMe2 = await call(L, 'me');
  await check(t, 'expired invite does not auto-join', () => assert.equal(lMe2.org, null));
  const team = await call(O, 'team');
  await check(t, 'owner sees pending invites', () => assert.ok(team.invites?.some((i: any) => i.token === exp.token && i.expired)));
  const sTeam = await call(S, 'team');
  await check(t, 'staff sees team, no invites', () => { assert.equal(sTeam.status, 200); assert.equal(sTeam.members.length, 4); assert.equal(sTeam.invites.length, 0); });
});

test('role permissions', async (t) => {
  const data = await call(S, 'data');
  const item = data.items[0], order = data.orders.find((o: any) => o.status === 'pending');
  await status(t, 'staff reads data', data, 200);
  await status(t, 'staff records a stock count', await call(S, 'count', { id: item.id, stock: 4 }), 200);
  const dr = await call(S, 'draft', { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 4, unit: 'kg', rate: 380 }] });
  await status(t, 'staff drafts an order (voice)', dr, 200);
  const after = await call(S, 'data');
  await check(t, 'draft waits for approval', () => assert.equal(after.orders.find((o: any) => o.id === dr.id)?.status, 'pending'));
  await status(t, 'draft needs a real supplier', await call(S, 'draft', { supplier: 'nobody', lines: [{ name: 'Paneer', qty: 1 }] }), 404);
  await status(t, 'draft needs a quantity', await call(S, 'draft', { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 0 }] }), 400);
  await status(t, 'staff cannot approve their own draft', await call(S, 'order', { id: dr.id, status: 'approved' }), 403);
  await status(t, 'staff cannot edit items', await call(S, 'item', { id: item.id, name: 'x', stock: 1 }), 403);
  await status(t, 'staff cannot delete items', await call(S, 'delItem', { id: item.id }), 403);
  await status(t, 'staff cannot approve orders', await call(S, 'order', { id: order.id, status: 'approved' }), 403);
  await status(t, 'staff cannot receive deliveries', await call(S, 'receive', { id: order.id }), 403);
  await status(t, 'staff cannot invite', await call(S, 'invite', { email: X.email, role: 'staff' }), 403);
  await status(t, 'manager edits items', await call(M, 'item', { id: item.id, name: item.name, unit: item.unit, stock: 5, reorder: item.reorder, supplier: item.supplier }), 200);
  await status(t, 'manager approves orders', await call(M, 'order', { id: order.id, status: 'approved' }), 200);
  await status(t, 'manager cannot invite', await call(M, 'invite', { email: X.email, role: 'staff' }), 403);
  await status(t, 'manager cannot change roles', await call(M, 'setRole', { email: S.email, role: 'manager' }), 403);
  await status(t, 'manager cannot remove members', await call(M, 'removeMember', { email: S.email }), 403);
  await status(t, 'manager cannot rename café', await call(M, 'renameOrg', { name: 'Hijack' }), 403);
  await status(t, 'manager cannot delete café', await call(M, 'deleteOrg', { confirm: cafe }), 403);
  await status(t, 'outsider has no café access', await call(X, 'data'), 409);
  await status(t, 'owner renames café', await call(O, 'renameOrg', { name: cafe }), 200);
});

test('last-owner rule', async (t) => {
  await status(t, 'owner promotes staff to manager', await call(O, 'setRole', { email: S.email, role: 'manager' }), 200);
  await status(t, 'owner removes second owner', await call(O, 'removeMember', { email: O2.email }), 200);
  await status(t, 'removed member loses access', await call(O2, 'data'), 409);
  await status(t, 'last owner cannot demote self', await call(O, 'setRole', { email: O.email, role: 'manager' }), 409);
  await status(t, 'last owner cannot be removed', await call(O, 'removeMember', { email: O.email }), 409);
  await status(t, 'owner makes manager an owner', await call(O, 'setRole', { email: M.email, role: 'owner' }), 200);
  await status(t, 'with two owners, one can step down', await call(O, 'setRole', { email: O.email, role: 'manager' }), 200);
  await status(t, 'demoted owner loses owner rights', await call(O, 'invite', { email: X.email, role: 'staff' }), 403);
  await status(t, 'remaining owner is protected', await call(M, 'setRole', { email: M.email, role: 'staff' }), 409);
});

test('someone already in another café', async (t) => {
  const xo = await call(X, 'onboard', { cafe: otherCafe });
  if (xo.orgId) orgIds.push(xo.orgId);
  const ix = await call(M, 'invite', { email: X.email, role: 'staff' });
  const xMe = await call(X, 'me');
  await check(t, 'invite shows as waiting, not auto-joined', () => { assert.equal(xMe.org?.id, xo.orgId); assert.ok(xMe.invites.some((i: any) => i.token === ix.token)); });
  await status(t, 'they accept and join', await call(X, 'acceptInvite', { token: ix.token }), 200);
  const xMe2 = await call(X, 'me');
  await check(t, 'active café is the new one, both listed', () => { assert.equal(xMe2.org?.id, orgId); assert.equal(xMe2.role, 'staff'); assert.equal(xMe2.orgs.length, 2); });
  await status(t, 'switch back to own café', await call(X, 'switch', { orgId: xo.orgId }), 200);
  await check(t, 'back as owner there', async () => assert.equal((await call(X, 'me')).role, 'owner'));
  await status(t, 'cannot switch into a café you are not in', await call(L, 'switch', { orgId }), 403);
  await status(t, 'own café deleted', await call(X, 'deleteOrg', { confirm: otherCafe }), 200);
});

test('deleting the café', async (t) => {
  await status(t, 'owner deletes café', await call(M, 'deleteOrg', { confirm: cafe }), 200);
  const gone = await db.collection('orgs').doc(orgId).get();
  await check(t, 'café is gone', () => assert.equal(gone.exists, false));
});
