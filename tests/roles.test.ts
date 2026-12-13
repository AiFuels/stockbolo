// API role and invite rules, against the real Firestore (aifuels-labs) with throwaway test users.
// Run: npm run test:roles   (needs GCP_SA_JSON, e.g. GCP_SA_JSON="$(personal-secret /gemini AIFUELS_LABS_SA_JSON)")
import { handle } from '../api/account';
import { fs } from '../api/_lib/accounts';

const run = Date.now().toString(36);
const who = (n: string) => ({ email: `${n}.${run}@test.stockbolo.invalid`, name: `Test ${n}`, picture: '', sub: n });
const O = who('owner'), M = who('manager'), S = who('staff'), O2 = who('owner2'), X = who('outsider'), L = who('late');
const db = fs();
let failed = 0, passed = 0;

async function call(u: ReturnType<typeof who>, op: string, body?: any) {
  let out = '';
  const res: any = { statusCode: 200, setHeader() {}, end(s: string) { out = s; } };
  await handle(u, { url: `/api/account?op=${op}`, method: body ? 'POST' : 'GET', headers: {}, body: body || {} }, res, db);
  return { status: res.statusCode as number, ...JSON.parse(out || '{}') };
}
function expect(label: string, got: number, want: number, extra = '') {
  if (got === want) { passed++; console.log(`  ok    ${label}`); }
  else { failed++; console.log(`  FAIL  ${label}: got ${got}, want ${want} ${extra}`); }
}

try {
  console.log('Setup');
  await call(O, 'me');
  const ob = await call(O, 'onboard', { cafe: `Test Café ${run}` });
  expect('owner creates café', ob.status, 200);
  const orgId = ob.orgId;
  const me = await call(O, 'me');
  expect('creator is owner', me.role === 'owner' ? 200 : 0, 200, me.role);

  console.log('Invites');
  const bad = await call(O, 'invite', { email: 'not-an-email', role: 'staff' });
  expect('invalid email refused', bad.status, 400);
  const badRole = await call(O, 'invite', { email: M.email, role: 'god' });
  expect('invalid role refused', badRole.status, 400);
  const im = await call(O, 'invite', { email: M.email, role: 'manager' });
  const is = await call(O, 'invite', { email: S.email, role: 'staff' });
  const io = await call(O, 'invite', { email: O2.email, role: 'owner' });
  expect('owner invites manager, staff, owner', [im, is, io].every((r) => r.status === 200) ? 200 : 0, 200);
  const wrong = await call(X, 'acceptInvite', { token: im.token });
  expect('invite link refused for a different Google account', wrong.status, 409, wrong.error);
  const mMe = await call(M, 'me');
  expect('manager joins on first sign-in', mMe.role === 'manager' && mMe.org?.id === orgId ? 200 : 0, 200, JSON.stringify(mMe.role));
  const sAcc = await call(S, 'acceptInvite', { token: is.token });
  expect('staff joins by opening the link', sAcc.status, 200);
  const reuse = await call(X, 'acceptInvite', { token: is.token });
  expect('used invite cannot be reused', reuse.status, 409);
  await call(O2, 'me');
  const o2 = await call(O2, 'me');
  expect('second owner joins', o2.role === 'owner' ? 200 : 0, 200);
  const dup = await call(O, 'invite', { email: S.email, role: 'manager' });
  expect('inviting an existing member refused', dup.status, 409);

  const rev = await call(O, 'invite', { email: L.email, role: 'staff' });
  expect('manager cannot revoke invites', (await call(M, 'revokeInvite', { token: rev.token })).status, 403);
  expect('owner revokes invite', (await call(O, 'revokeInvite', { token: rev.token })).status, 200);
  const revAcc = await call(L, 'acceptInvite', { token: rev.token });
  expect('revoked invite refused', revAcc.status, 409, revAcc.error);
  const lMe = await call(L, 'me');
  expect('revoked invite does not auto-join', lMe.org === null ? 200 : 0, 200);
  const exp = await call(O, 'invite', { email: L.email, role: 'staff' });
  await db.collection('invites').doc(exp.token).update({ expiresAt: Date.now() - 1000 });
  const expAcc = await call(L, 'acceptInvite', { token: exp.token });
  expect('expired invite refused', expAcc.status, 409, expAcc.error);
  const lMe2 = await call(L, 'me');
  expect('expired invite does not auto-join', lMe2.org === null ? 200 : 0, 200);
  const team = await call(O, 'team');
  expect('owner sees pending invites', team.invites?.some((i: any) => i.token === exp.token && i.expired) ? 200 : 0, 200);
  const sTeam = await call(S, 'team');
  expect('staff sees team, no invites', sTeam.status === 200 && sTeam.members.length === 4 && sTeam.invites.length === 0 ? 200 : 0, 200);

  console.log('Role permissions');
  const data = await call(S, 'data');
  const item = data.items[0], order = data.orders.find((o: any) => o.status === 'pending');
  expect('staff reads data', data.status, 200);
  expect('staff records a stock count', (await call(S, 'count', { id: item.id, stock: 4 })).status, 200);
  const dr = await call(S, 'draft', { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 4, unit: 'kg', rate: 380 }] });
  expect('staff drafts an order (voice)', dr.status, 200, dr.error);
  expect('draft waits for approval', (await call(S, 'data')).orders.find((o: any) => o.id === dr.id)?.status === 'pending' ? 200 : 0, 200);
  expect('draft needs a real supplier', (await call(S, 'draft', { supplier: 'nobody', lines: [{ name: 'Paneer', qty: 1 }] })).status, 404);
  expect('draft needs a quantity', (await call(S, 'draft', { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 0 }] })).status, 400);
  expect('staff cannot approve their own draft', (await call(S, 'order', { id: dr.id, status: 'approved' })).status, 403);
  expect('staff cannot edit items', (await call(S, 'item', { id: item.id, name: 'x', stock: 1 })).status, 403);
  expect('staff cannot delete items', (await call(S, 'delItem', { id: item.id })).status, 403);
  expect('staff cannot approve orders', (await call(S, 'order', { id: order.id, status: 'approved' })).status, 403);
  expect('staff cannot receive deliveries', (await call(S, 'receive', { id: order.id })).status, 403);
  expect('staff cannot invite', (await call(S, 'invite', { email: X.email, role: 'staff' })).status, 403);
  expect('manager edits items', (await call(M, 'item', { id: item.id, name: item.name, unit: item.unit, stock: 5, reorder: item.reorder, supplier: item.supplier })).status, 200);
  expect('manager approves orders', (await call(M, 'order', { id: order.id, status: 'approved' })).status, 200);
  expect('manager cannot invite', (await call(M, 'invite', { email: X.email, role: 'staff' })).status, 403);
  expect('manager cannot change roles', (await call(M, 'setRole', { email: S.email, role: 'manager' })).status, 403);
  expect('manager cannot remove members', (await call(M, 'removeMember', { email: S.email })).status, 403);
  expect('manager cannot rename café', (await call(M, 'renameOrg', { name: 'Hijack' })).status, 403);
  expect('manager cannot delete café', (await call(M, 'deleteOrg', { confirm: `Test Café ${run}` })).status, 403);
  expect('outsider has no café access', (await call(X, 'data')).status, 409);
  expect('owner renames café', (await call(O, 'renameOrg', { name: `Test Café ${run}` })).status, 200);

  console.log('Last-owner rule');
  expect('owner promotes staff to manager', (await call(O, 'setRole', { email: S.email, role: 'manager' })).status, 200);
  expect('owner removes second owner', (await call(O, 'removeMember', { email: O2.email })).status, 200);
  const o2After = await call(O2, 'data');
  expect('removed member loses access', o2After.status, 409);
  expect('last owner cannot demote self', (await call(O, 'setRole', { email: O.email, role: 'manager' })).status, 409);
  expect('last owner cannot be removed', (await call(O, 'removeMember', { email: O.email })).status, 409);
  expect('owner makes manager an owner', (await call(O, 'setRole', { email: M.email, role: 'owner' })).status, 200);
  expect('with two owners, one can step down', (await call(O, 'setRole', { email: O.email, role: 'manager' })).status, 200);
  expect('demoted owner loses owner rights', (await call(O, 'invite', { email: X.email, role: 'staff' })).status, 403);
  expect('remaining owner is protected', (await call(M, 'setRole', { email: M.email, role: 'staff' })).status, 409);

  console.log('Someone already in another café');
  const xo = await call(X, 'onboard', { cafe: `Other Café ${run}` });
  const ix = await call(M, 'invite', { email: X.email, role: 'staff' });
  const xMe = await call(X, 'me');
  expect('invite shows as waiting, not auto-joined', xMe.org?.id === xo.orgId && xMe.invites.some((i: any) => i.token === ix.token) ? 200 : 0, 200);
  expect('they accept and join', (await call(X, 'acceptInvite', { token: ix.token })).status, 200);
  const xMe2 = await call(X, 'me');
  expect('active café is the new one, both listed', xMe2.org?.id === orgId && xMe2.role === 'staff' && xMe2.orgs.length === 2 ? 200 : 0, 200);
  expect('switch back to own café', (await call(X, 'switch', { orgId: xo.orgId })).status, 200);
  expect('back as owner there', (await call(X, 'me')).role === 'owner' ? 200 : 0, 200);
  expect('cannot switch into a café you are not in', (await call(L, 'switch', { orgId })).status, 403);
  expect('own café deleted', (await call(X, 'deleteOrg', { confirm: `Other Café ${run}` })).status, 200);

  console.log('Cleanup');
  expect('owner deletes café', (await call(M, 'deleteOrg', { confirm: `Test Café ${run}` })).status, 200);
  expect('café is gone', (await db.collection('orgs').doc(orgId).get()).exists ? 0 : 200, 200);
} finally {
  for (const u of [O, M, S, O2, X, L]) {
    await db.collection('users').doc(u.email).delete();
    const inv = await db.collection('invites').where('email', '==', u.email).get();
    await Promise.all(inv.docs.map((d) => d.ref.delete()));
  }
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
