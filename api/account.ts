// Owner API. Every call needs a Google ID token (Authorization: Bearer ...), verified here, and every
// op is checked against the caller's role in the active organisation (orgs/{id}/members/{email}).
// Roles and their ranks live in shared/roles.ts; request and response types in shared/api-types.ts.
// There is always at least one owner: the last owner can't be demoted or removed.
//
//   GET  ?op=me                      -> user, org, role, orgs (switcher), invites waiting for this email, isAdmin
//   POST ?op=onboard {cafe}          -> creates a café with the caller as owner
//   POST ?op=switch {orgId}          -> make another café you belong to the active one
//   POST ?op=acceptInvite {token}    -> join the café on the invite (must be signed in with the invited email)
//   GET  ?op=data                    -> org, items, suppliers, orders, recent log and wastage   (any role)
//   GET  ?op=since&rev=N             -> {changed:false} or the same as data when anything moved (any role)
//   POST ?op=cmd {cmds, log}         -> apply voice/screen commands in one transaction       (role per command)
//   POST ?op=migrate                 -> bring an older café's data to the current layout      (any role, idempotent)
//   POST ?op=count / draft           -> older clients: a stock count, a new order             (any role)
//   POST ?op=item / delItem / order / receive                                           (manager+)
//   GET  ?op=team                    -> members (+ pending invites for owners)          (any role)
//   POST ?op=invite {email, role}    -> pending invite + link, expires in 7 days         (owner)
//   POST ?op=revokeInvite {token} / setRole {email, role} / removeMember {email}        (owner)
//   POST ?op=renameOrg {name} / deleteOrg {confirm: <café name>}                        (owner)
import { randomBytes } from 'node:crypto';
import { FieldValue, type DocumentReference, type Firestore, type QueryDocumentSnapshot, type Transaction } from '@google-cloud/firestore';
import {
  SCHEMA, type Cmd, type CmdRequest, type CmdResult, type DataResponse, type DeliveryDoc, type InviteDoc, type ItemDoc, type LineDoc,
  type LogDoc, type LogInput, type MemberDoc, type OrderDoc, type OrgDoc, type Requests, type SupplierDoc, type UserDoc, type WasteDoc,
} from '../shared/api-types';
import { RANK, ROLES, can, isRole, type Role } from '../shared/roles';
import { seedItemFor, seedItems, seedSuppliers, starterOrders, USUAL_SUPPLIER } from '../shared/seed';
import { UNIT } from '../shared/text';
import { body, fail, HttpError, isAdmin, membership, sender, whoIs, fs, type Req, type Res, type Who } from './_lib/accounts.js';

export { ROLES, type Role };
const INVITE_TTL = 7 * 86_400_000;
const TOUCH_EVERY = 10 * 60_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOG_KEEP = 80, WASTE_KEEP = 100;

// ---------- body guards ----------
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Obj : {});
const cleanId = (v: unknown) => typeof v === 'string' && v && !v.includes('/') && v.length < 200 ? v : '';
const text = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').trim().slice(0, max);
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN);
const inRange = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
const bad = (msg: string): never => { throw new HttpError(400, msg); };

function line(v: unknown): LineDoc | null {
  const l = obj(v);
  const name = text(l.name, 60), qty = num(l.qty), unit = text(l.unit ?? 'kg', 10) || 'kg', rate = num(l.rate ?? 0), itemId = cleanId(l.itemId);
  if (!name || !inRange(qty, Number.MIN_VALUE, 1e5) || !UNIT.test(unit)) return null;
  return { name, qty, unit, rate: inRange(rate, 0, 1e6) ? rate : 0, ...(itemId ? { itemId } : {}) };
}
function cmd(v: unknown): Cmd {
  const c = obj(v);
  const id = cleanId(c.id);
  switch (c.op) {
    case 'count': { const qty = num(c.qty); if (!id || !inRange(qty, 0, 1e6)) bad('Give the item and a stock count of 0 or more'); return { op: 'count', id, qty }; }
    case 'waste': {
      const qty = num(c.qty), cost = num(c.cost ?? 0);
      if (!id || !inRange(qty, Number.MIN_VALUE, 1e5)) bad('Give the item and an amount above 0');
      return { op: 'waste', id, qty, reason: text(c.reason, 60) || 'not given', cost: inRange(cost, 0, 1e7) ? Math.round(cost) : 0 };
    }
    case 'draft': {
      const supplier = cleanId(c.supplier);
      const lines = (Array.isArray(c.lines) ? c.lines.slice(0, 50) : []).map(line).filter((l): l is LineDoc => !!l);
      if (!supplier || !lines.length) bad('Give a supplier and at least one item with a quantity');
      const reason = text(c.reason, 200);
      return { op: 'draft', supplier, lines, ...(reason ? { reason } : {}) };
    }
    case 'approve': if (!id) bad('Invalid order ID'); return { op: 'approve', id, ...(c.by ? { by: text(c.by, 120) } : {}) };
    case 'reject': if (!id) bad('Invalid order ID'); return { op: 'reject', id };
    case 'place': if (!id) bad('Invalid order ID'); return { op: 'place', id, ...(c.message ? { message: text(c.message, 2000) } : {}) };
    case 'receive': {
      if (!id) bad('Invalid order ID');
      const got = Array.isArray(c.got) ? c.got.slice(0, 50).map(num) : undefined;
      if (got && !got.every((g) => inRange(g, 0, 1e5))) bad('Invalid delivery quantity');
      const mins = num(c.mins);
      return { op: 'receive', id, ...(got ? { got } : {}), ...(typeof c.onTime === 'boolean' ? { onTime: c.onTime } : {}), ...(inRange(mins, 0, 1440) ? { mins: Math.round(mins) } : {}) };
    }
    default: return bad('Unknown command');
  }
}
const ACTORS = ['agent', 'manager', 'system'] as const;
function logInput(v: unknown): LogInput | undefined {
  const l = obj(v);
  if (!l.tool) return undefined;
  const by = ACTORS.find((a) => a === l.by) || 'agent';
  return { tool: text(l.tool, 40), args: l.args, ok: l.ok === true, summary: text(l.summary, 300), by };
}
// The minimum role for each command (the same rule as the client's tool guard in src/domain/tools.ts).
const CMD_ROLE: Record<Cmd['op'], Role> = { count: 'staff', waste: 'staff', draft: 'staff', approve: 'manager', reject: 'manager', place: 'manager', receive: 'manager' };

const guards = {
  onboard: (b: Obj): Requests['onboard'] => ({ cafe: text(b.cafe, 80) || bad('Café name needed') }),
  switch: (b: Obj): Requests['switch'] => ({ orgId: cleanId(b.orgId) }),
  acceptInvite: (b: Obj): Requests['acceptInvite'] => ({ token: cleanId(b.token) || bad('Missing invite') }),
  cmd: (b: Obj): CmdRequest => {
    const cmds = Array.isArray(b.cmds) ? b.cmds : [];
    if (!cmds.length || cmds.length > 50) bad('Send between 1 and 50 commands');
    const log = logInput(b.log);
    return { cmds: cmds.map(cmd), ...(log ? { log } : {}) };
  },
  item: (b: Obj): Requests['item'] => {
    const name = text(b.name, 60) || bad('Item name needed');
    const unit = text(b.unit ?? 'kg', 10) || 'kg';
    if (!UNIT.test(unit)) bad('Use a short unit such as kg, L or pcs');
    const stock = num(b.stock), reorder = num(b.reorder), par = num(b.par), price = num(b.price);
    return {
      name, unit, stock: inRange(stock, 0, 1e6) ? stock : 0, reorder: inRange(reorder, 0, 1e6) ? reorder : 0, supplier: text(b.supplier, 40),
      ...(cleanId(b.id) ? { id: cleanId(b.id) } : {}), ...(inRange(par, 0, 1e6) ? { par } : {}), ...(inRange(price, 0, 1e6) ? { price } : {}),
    };
  },
  delItem: (b: Obj): Requests['delItem'] => ({ id: cleanId(b.id) || bad('Invalid item ID') }),
  order: (b: Obj): Requests['order'] => {
    const id = cleanId(b.id) || bad('Invalid order ID');
    if (b.status !== 'approved' && b.status !== 'rejected') bad('Bad status');
    return { id, status: b.status as 'approved' | 'rejected' };
  },
  receive: (b: Obj): Requests['receive'] => ({ id: cleanId(b.id) || bad('Invalid order ID'), ...(typeof b.onTime === 'boolean' ? { onTime: b.onTime } : {}) }),
  invite: (b: Obj): Requests['invite'] => {
    const email = text(b.email, 201).toLowerCase();
    if (!EMAIL.test(email) || email.length > 200) bad('Enter a valid email address');
    if (!isRole(b.role)) bad('Pick a role: owner, manager or staff');
    return { email, role: b.role as Role };
  },
  revokeInvite: (b: Obj): Requests['revokeInvite'] => ({ token: cleanId(b.token) || '_' }),
  setRole: (b: Obj): Requests['setRole'] => {
    if (!isRole(b.role)) bad('Pick a role: owner, manager or staff');
    return { email: text(b.email, 200).toLowerCase(), role: b.role as Role };
  },
  removeMember: (b: Obj): Requests['removeMember'] => ({ email: text(b.email, 200).toLowerCase() }),
  renameOrg: (b: Obj): Requests['renameOrg'] => ({ name: text(b.name, 80) || bad('Café name needed') }),
  deleteOrg: (b: Obj): Requests['deleteOrg'] => ({ confirm: text(b.confirm, 200) }),
};

// ---------- context ----------
type Send = (code: number, b: unknown) => void;
type Base = { me: Who; db: Firestore; req: Req; now: number; send: Send; userRef: DocumentReference; user: UserDoc; input: () => Promise<Obj> };
type OrgCtx = Base & { orgId: string; role: Role; org: OrgDoc; orgRef: DocumentReference };
const list = <T>(snap: { docs: QueryDocumentSnapshot[] }) => snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) }));
const nextRev = (org: OrgDoc | undefined, now: number) => Math.max(now, (org?.rev || 0) + 1);

/** Minimum role per org op. Anything not listed is refused. */
export const NEEDS: Record<string, Role> = {
  data: 'staff', since: 'staff', cmd: 'staff', migrate: 'staff', count: 'staff', draft: 'staff', team: 'staff',
  item: 'manager', delItem: 'manager', order: 'manager', receive: 'manager',
  invite: 'owner', revokeInvite: 'owner', setRole: 'owner', removeMember: 'owner', renameOrg: 'owner', deleteOrg: 'owner',
};
const READS = new Set(['data', 'since', 'team']);

export default async function handler(req: Req, res: Res) {
  const send = sender(res);
  const me = await whoIs(req);
  if (!me) return send(401, { error: 'Sign in with Google first' });
  return handle(me, req, res);
}

async function readData(orgRef: DocumentReference) {
  const [items, suppliers, orders, log, waste] = await Promise.all([
    orgRef.collection('items').get(), orgRef.collection('suppliers').get(), orgRef.collection('orders').get(),
    orgRef.collection('log').orderBy('at', 'desc').limit(LOG_KEEP).get(), orgRef.collection('waste').orderBy('at', 'desc').limit(WASTE_KEEP).get(),
  ]);
  return {
    items: list<ItemDoc>(items).sort((a, b) => a.name.localeCompare(b.name)),
    suppliers: list<SupplierDoc>(suppliers),
    orders: list<OrderDoc>(orders).sort((a, b) => b.createdAt - a.createdAt),
    log: list<LogDoc>(log), waste: list<WasteDoc>(waste),
  };
}
const orgInfo = (orgId: string, org: OrgDoc) => ({ id: orgId, name: org.name, location: org.location || null, schema: org.schema || 1, rev: org.rev || 0 });

// Everything after the Google token check. Exported so tests can drive it with test identities.
export async function handle(me: Who, req: Req, res: Res, db: Firestore = fs()) {
  const send = sender(res);
  const op = new URL(req.url || '/', 'http://x').searchParams.get('op') || 'me';
  try {
    const now = Date.now();
    const userRef = db.collection('users').doc(me.email);
    let user = (await userRef.get()).data() as UserDoc | undefined;
    if (!user) {
      user = { email: me.email, name: me.name, picture: me.picture, orgId: null, orgs: {}, createdAt: now, lastActive: now };
      await userRef.set(user);
    }
    let parsed: Obj | null = null;
    const base: Base = { me, db, req, now, send, userRef, user, input: async () => (parsed ??= obj(await body(req))) };

    if (op === 'acceptInvite') {
      const { token } = guards.acceptInvite(await base.input());
      const r = await accept(base, token);
      return typeof r === 'string' ? send(409, { error: r }) : send(200, { ok: true, orgId: r.orgId });
    }

    // Resolve the active café and the caller's role in it. Reads for op=data go out at the same time.
    let orgId: string | null = user.orgId || null;
    let m: Membership | null = orgId ? await (op === 'data' ? withData(db, me.email, orgId) : membership(db, me.email, orgId)) : null;
    if (orgId && m?.org && m.role && !m.memberExists) {
      // Cafés made before roles existed: their creator becomes the first owner.
      await m.orgRef.collection('members').doc(me.email).set({ email: me.email, name: me.name, picture: me.picture, lastActive: now, role: 'owner', joinedAt: m.org.createdAt || now });
      await userRef.update({ [`orgs.${orgId}`]: m.org.name });
    }
    if (orgId && !m?.role) {
      // Removed from this café (or it was deleted): fall back to another café, if any.
      const others = Object.keys(user.orgs || {}).filter((id) => id !== orgId);
      await userRef.update({ [`orgs.${orgId}`]: FieldValue.delete(), orgId: others[0] || null });
      delete (user.orgs || {})[orgId];
      orgId = others[0] || null;
      m = orgId ? await membership(db, me.email, orgId) : null;
    }
    if (!orgId && op === 'me') {
      // Someone with no café joins the first café that invited them straight away.
      const first = (await pending(base, null))[0];
      if (first) {
        const r = await accept(base, first.token);
        if (typeof r !== 'string') { orgId = r.orgId; m = await membership(db, me.email, orgId); user.orgs = { ...(user.orgs || {}), [r.orgId]: m.org?.name || '' }; }
      }
    }
    const role = m?.role || null;
    const org = m?.org || null;
    if (orgId && role && org) await touch(base, m!.orgRef);
    else if (user.lastActive < now - TOUCH_EVERY || user.name !== me.name || user.picture !== me.picture) await userRef.update({ lastActive: now, name: me.name, picture: me.picture });

    if (op === 'me') {
      const invites = (await pending(base, orgId)).map((i) => ({ token: i.token, orgName: i.orgName, role: i.role, invitedBy: i.createdBy, expiresAt: i.expiresAt }));
      return send(200, {
        user: { ...user, orgId, lastActive: now }, org: org && role ? { id: orgId, ...org } : null, role,
        orgs: Object.entries(user.orgs || {}).map(([id, name]) => ({ id, name })), invites, isAdmin: isAdmin(me.email),
      });
    }
    if (op === 'switch') {
      const { orgId: id } = guards.switch(await base.input());
      const mm = id ? await db.collection('orgs').doc(id).collection('members').doc(me.email).get() : null;
      if (!mm?.exists) return send(403, { error: 'You are not a member of that café' });
      await userRef.update({ orgId: id });
      return send(200, { ok: true });
    }
    if (op === 'onboard') {
      if (orgId && role) return send(200, { ok: true, orgId });
      return await onboard(base, guards.onboard(await base.input()).cafe);
    }
    if (!orgId || !role || !org || !m) return send(409, { error: 'Create your café first' });
    const need = NEEDS[op];
    if (!need) return send(404, { error: 'Unknown op' });
    if (!can(role, need)) return send(403, { error: `Only ${need === 'owner' ? 'owners' : 'managers and owners'} can do that` });
    const c: OrgCtx = { ...base, orgId, role, org, orgRef: m.orgRef };

    if (op === 'data') {
      const data = 'data' in m && m.data ? m.data : await readData(c.orgRef);
      return send(200, { org: orgInfo(orgId, org), ...data } satisfies DataResponse);
    }
    if (op === 'since') {
      const rev = Number(new URL(req.url || '/', 'http://x').searchParams.get('rev'));
      if ((org.rev || 0) === rev) return send(200, { changed: false, rev });
      return send(200, { changed: true, org: orgInfo(orgId, org), ...(await readData(c.orgRef)) });
    }
    if (op === 'team') return await team(c);
    if (!READS.has(op) && req.method !== 'POST') return send(405, { error: 'POST only' });
    const b = await base.input();
    switch (op) {
      case 'cmd': return await runCmds(c, guards.cmd(b));
      case 'migrate': return send(200, { ok: true, migrated: await migrate(c) });
      // Older clients: each maps onto the same commands.
      case 'count': {
        const id = cleanId(b.id), stock = num(b.stock);
        if (!id || !inRange(stock, 0, 1e6)) return send(400, { error: 'Give the item and a stock count of 0 or more' });
        return await runCmds(c, { cmds: [{ op: 'count', id, qty: stock }] }, () => ({ ok: true }));
      }
      case 'draft': return await runCmds(c, { cmds: [cmd({ ...b, op: 'draft' })] }, (r) => ({ ok: true, id: r[0]?.id, seq: r[0]?.seq }));
      case 'order': {
        const o = guards.order(b);
        const cmds: Cmd[] = o.status === 'approved' ? [{ op: 'approve', id: o.id }, { op: 'place', id: o.id }] : [{ op: 'reject', id: o.id }];
        return await runCmds(c, { cmds }, () => ({ ok: true }));
      }
      case 'receive': { const r = guards.receive(b); return await runCmds(c, { cmds: [{ op: 'receive', id: r.id, ...(r.onTime !== undefined ? { onTime: r.onTime } : {}) }] }, () => ({ ok: true })); }
      case 'item': return await saveItem(c, guards.item(b));
      case 'delItem': {
        const { id } = guards.delItem(b);
        await c.orgRef.collection('items').doc(id).delete();
        await c.orgRef.update({ itemCount: FieldValue.increment(-1), rev: nextRev(org, now) });
        return send(200, { ok: true });
      }
      case 'invite': return await invite(c, guards.invite(b));
      case 'revokeInvite': {
        const ref = db.collection('invites').doc(guards.revokeInvite(b).token);
        const inv = (await ref.get()).data() as InviteDoc | undefined;
        if (!inv || inv.orgId !== orgId) return send(404, { error: 'Invite not found' });
        if (inv.status !== 'pending') return send(409, { error: `This invite was already ${inv.status}` });
        await ref.update({ status: 'revoked', revokedAt: now, revokedBy: me.email });
        return send(200, { ok: true });
      }
      case 'setRole': return await members(c, 'setRole', guards.setRole(b));
      case 'removeMember': return await members(c, 'removeMember', { ...guards.removeMember(b), role: 'staff' });
      case 'renameOrg': {
        const { name } = guards.renameOrg(b);
        await c.orgRef.update({ name, rev: nextRev(org, now) });
        return send(200, { ok: true });
      }
      case 'deleteOrg': return await deleteOrg(c, guards.deleteOrg(b).confirm);
    }
    return send(404, { error: 'Unknown op' });
  } catch (e) {
    return fail(send, e, `account ${op}`, req);
  }
}

type Membership = Awaited<ReturnType<typeof membership>> & { data?: Awaited<ReturnType<typeof readData>> };
// op=data reads the café's records in the same round trip as the role check (discarded if the role fails).
async function withData(db: Firestore, email: string, orgId: string) {
  const [m, data] = await Promise.all([membership(db, email, orgId), readData(db.collection('orgs').doc(orgId))]);
  return { ...m, data };
}

// lastActive on the user, café and membership, at most every 10 minutes, in one awaited batch.
async function touch(c: Base, orgRef: DocumentReference) {
  const { user, me, now } = c;
  if (user.lastActive > now - TOUCH_EVERY && user.name === me.name && user.picture === me.picture) return;
  const batch = c.db.batch();
  batch.update(c.userRef, { lastActive: now, name: me.name, picture: me.picture });
  batch.update(orgRef, { lastActive: now });
  batch.update(orgRef.collection('members').doc(me.email), { lastActive: now, name: me.name, picture: me.picture });
  await batch.commit();
}

async function pending(c: Base, orgId: string | null) {
  return (await c.db.collection('invites').where('email', '==', c.me.email).get()).docs
    .map((d) => ({ token: d.id, ...(d.data() as InviteDoc) }))
    .filter((i) => i.status === 'pending' && i.expiresAt > c.now && i.orgId !== orgId);
}

// Joins a café from an invite, inside a transaction so an invite is used once.
async function accept(c: Base, token: string): Promise<string | { orgId: string }> {
  const { db, me, now } = c;
  const ref = db.collection('invites').doc(token);
  return db.runTransaction(async (tx) => {
    const inv = (await tx.get(ref)).data() as InviteDoc | undefined;
    if (!inv) return 'This invite link is not valid';
    if (inv.status === 'revoked') return 'This invite was revoked. Ask the café owner for a new one';
    if (inv.status === 'accepted') return inv.acceptedBy === me.email ? { orgId: inv.orgId } : 'This invite has already been used';
    if (inv.expiresAt < now) return 'This invite has expired. Ask the café owner for a new one';
    if (inv.email !== me.email) return `This invite is for ${inv.email}. You are signed in as ${me.email}`;
    const orgRef = db.collection('orgs').doc(inv.orgId);
    const org = (await tx.get(orgRef)).data() as OrgDoc | undefined;
    if (!org) return 'That café no longer exists';
    const mRef = orgRef.collection('members').doc(me.email);
    const existing = (await tx.get(mRef)).data() as MemberDoc | undefined;
    // Joining never lowers a role you already have.
    const role = existing && isRole(existing.role) && RANK[existing.role] >= RANK[inv.role] ? existing.role : inv.role;
    tx.set(mRef, { email: me.email, name: me.name, picture: me.picture, lastActive: now, role, joinedAt: existing?.joinedAt || now, invitedBy: inv.createdBy }, { merge: true });
    tx.update(ref, { status: 'accepted', acceptedBy: me.email, acceptedAt: now });
    tx.update(c.userRef, { orgId: inv.orgId, [`orgs.${inv.orgId}`]: org.name });
    return { orgId: inv.orgId };
  });
}

// A new café: the caller is its owner and it starts from the shared seed (same items, prices and suppliers as the demo).
async function onboard(c: Base, cafe: string) {
  const { db, me, now } = c;
  const ref = db.collection('orgs').doc();
  const items = seedItems(), suppliers = seedSuppliers(now), orders = starterOrders(now);
  const batch = db.batch();
  batch.set(ref, { name: cafe, ownerEmail: me.email, ownerName: me.name, createdAt: now, lastActive: now, itemCount: items.length, location: null, orderSeq: 1000 + orders.length, rev: now, schema: SCHEMA } satisfies OrgDoc);
  batch.set(ref.collection('members').doc(me.email), { email: me.email, name: me.name, picture: me.picture, lastActive: now, role: 'owner', joinedAt: now } satisfies MemberDoc);
  for (const it of items) {
    batch.set(ref.collection('items').doc(it.id), { name: it.name, unit: it.unit, stock: it.qty, reorder: it.reorder, par: it.par, supplier: USUAL_SUPPLIER[it.id] || '', key: it.id, hi: it.hi, aliases: it.aliases, updatedAt: now } satisfies ItemDoc);
  }
  for (const s of suppliers) {
    const on = s.history.filter((h) => h.onTime).length;
    batch.set(ref.collection('suppliers').doc(s.id), {
      name: s.name, owner: s.owner, phone: s.phone, area: s.area, lat: s.lat, lng: s.lng, prices: s.prices, outToday: [],
      recent: s.history, onTime: s.history.length ? on / s.history.length : null, deliveries: s.history.length,
    } satisfies SupplierDoc);
  }
  for (const o of orders) {
    batch.set(ref.collection('orders').doc(), {
      seq: Number(o.id.replace(/\D/g, '')), supplier: o.supplier, total: o.total, status: o.status, createdAt: o.createdAt,
      lines: o.lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit, rate: l.rate, itemId: l.item })),
      ...(o.approvedAt ? { approvedAt: o.approvedAt, decidedAt: o.approvedAt } : {}), ...(o.placedAt ? { placedAt: o.placedAt } : {}), ...(o.approvedBy ? { approvedBy: o.approvedBy } : {}),
    } satisfies OrderDoc);
  }
  batch.update(c.userRef, { orgId: ref.id, [`orgs.${ref.id}`]: cafe });
  await batch.commit();
  return c.send(200, { ok: true, orgId: ref.id });
}

// ---------- commands ----------
type Doc<T> = { ref: DocumentReference; data: T; dirty: boolean; isNew?: boolean };

/** Applies a batch of commands in one transaction, writing the log line with them. Any failing command rejects the batch. */
async function runCmds(c: OrgCtx, input: CmdRequest, shape: (r: CmdResult[]) => unknown = (results) => ({ ok: true, results })) {
  const top = input.cmds.reduce<Role>((r, x) => (RANK[CMD_ROLE[x.op]] > RANK[r] ? CMD_ROLE[x.op] : r), 'staff');
  if (!can(c.role, top)) return c.send(403, { error: 'Only managers and owners can do that' });
  const results = await c.db.runTransaction((tx) => applyCmds(c, tx, input));
  return c.send(200, shape(results));
}

async function applyCmds(c: OrgCtx, tx: Transaction, input: CmdRequest): Promise<CmdResult[]> {
  const { orgRef, now, me } = c;
  const col = (name: string) => orgRef.collection(name);
  const load = async <T>(refs: DocumentReference[]) => {
    const out = new Map<string, Doc<T>>();
    if (!refs.length) return out;
    const snaps = await tx.getAll(...refs);
    snaps.forEach((s, i) => { if (s.exists) out.set(s.id, { ref: refs[i] as DocumentReference, data: s.data() as T, dirty: false }); });
    return out;
  };
  const uniq = (ids: string[]) => [...new Set(ids)];
  const orgSnap = await tx.get(orgRef);
  const org = orgSnap.data() as OrgDoc;
  // All reads first (a Firestore transaction must read before it writes).
  const orders = await load<OrderDoc>(uniq(input.cmds.flatMap((x) => ('id' in x && x.op !== 'count' && x.op !== 'waste' ? [x.id] : []))).map((id) => col('orders').doc(id)));
  const receiving = input.cmds.some((x) => x.op === 'receive');
  const items = receiving
    ? new Map((await tx.get(col('items'))).docs.map((d) => [d.id, { ref: d.ref, data: d.data() as ItemDoc, dirty: false } as Doc<ItemDoc>]))
    : await load<ItemDoc>(uniq(input.cmds.flatMap((x) => (x.op === 'count' || x.op === 'waste' ? [x.id] : []))).map((id) => col('items').doc(id)));
  const supplierIds = uniq(input.cmds.flatMap((x) => (x.op === 'draft' ? [x.supplier] : x.op === 'receive' ? [orders.get(x.id)?.data.supplier || ''] : [])).filter(Boolean));
  const suppliers = await load<SupplierDoc>(supplierIds.map((id) => col('suppliers').doc(id)));

  const fresh: { ref: DocumentReference; data: object }[] = [];
  const results: CmdResult[] = [];
  let seq = org.orderSeq || 1000;
  const conflict = (msg: string): never => { throw new HttpError(409, msg); };
  const item = (id: string) => items.get(id) || (() => { throw new HttpError(404, 'Item not found'); })();
  const order = (id: string) => orders.get(id) || (() => { throw new HttpError(404, 'Order not found'); })();
  const poOf = (o: OrderDoc, id: string) => (o.seq ? `PO-${o.seq}` : id);

  for (const x of input.cmds) {
    switch (x.op) {
      case 'count': {
        const it = item(x.id);
        Object.assign(it.data, { stock: x.qty, updatedAt: now, countedBy: me.email, countedAt: now }); it.dirty = true;
        results.push({}); break;
      }
      case 'waste': {
        const it = item(x.id);
        const qty = Math.min(x.qty, Math.max(0, Number(it.data.stock) || 0));
        Object.assign(it.data, { stock: Math.round((Math.max(0, (Number(it.data.stock) || 0) - qty)) * 100) / 100, updatedAt: now }); it.dirty = true;
        fresh.push({ ref: col('waste').doc(), data: { at: now, itemId: x.id, name: it.data.name, qty, unit: it.data.unit, reason: x.reason, cost: x.cost, by: me.email } satisfies WasteDoc });
        results.push({}); break;
      }
      case 'draft': {
        // Drafting never sends anything: the order waits for a manager or owner to approve it.
        if (!suppliers.has(x.supplier)) throw new HttpError(404, 'Supplier not found');
        const ref = col('orders').doc();
        seq += 1;
        const total = Math.round(x.lines.reduce((a, l) => a + l.qty * l.rate, 0));
        const doc: OrderDoc = { seq, supplier: x.supplier, lines: x.lines, total, status: 'pending', createdAt: now, createdBy: me.email, reason: x.reason || '' };
        fresh.push({ ref, data: doc });
        orders.set(ref.id, { ref, data: doc, dirty: false, isNew: true });
        results.push({ id: ref.id, seq }); break;
      }
      case 'approve': {
        const o = order(x.id), st = o.data.status;
        if (st === 'rejected') conflict('This order has already been decided');
        if (st === 'pending') { Object.assign(o.data, { status: 'approved', approvedAt: now, decidedAt: now, approvedBy: x.by || `Approved by ${me.name}` }); o.dirty = true; }
        results.push({}); break;
      }
      case 'reject': {
        const o = order(x.id), st = o.data.status;
        if (st !== 'pending' && st !== 'rejected') conflict('This order has already been decided');
        if (st === 'pending') { Object.assign(o.data, { status: 'rejected', decidedAt: now }); o.dirty = true; }
        results.push({}); break;
      }
      case 'place': {
        const o = order(x.id), st = o.data.status;
        if (st === 'pending') conflict('Approve the order before sending it');
        if (st === 'rejected') conflict('This order was rejected');
        if (st === 'approved') { Object.assign(o.data, { status: 'placed', placedAt: now, ...(x.message ? { message: x.message } : {}) }); o.dirty = true; }
        results.push({}); break;
      }
      case 'receive': {
        // Stock, the receipt and the supplier's record commit together exactly once.
        const o = order(x.id), d = o.data;
        if (d.status === 'delivered') { results.push({}); break; }
        // 'approved' still counts as sent for orders written before approve and send were separate.
        if (d.status !== 'placed' && d.status !== 'approved') conflict('Approve the order before receiving it');
        if (!Array.isArray(d.lines) || !d.lines.length) conflict('This order has no items');
        const got: number[] = [];
        const adds = new Map<string, number>();
        d.lines.forEach((l, i) => {
          // Starter orders and older records identify ingredients by name and unit.
          const matches = [...items.values()].filter((it) => it.data.unit === l.unit && (l.itemId ? it.ref.id === l.itemId : it.data.name === l.name));
          if (matches.length !== 1) conflict(`Check the inventory name and unit for ${l.name} before receiving`);
          const qty = x.got?.[i] ?? Number(l.qty);
          if (!Number.isFinite(qty) || qty < 0) conflict('Invalid delivery quantity');
          got.push(qty);
          const id = (matches[0] as Doc<ItemDoc>).ref.id;
          adds.set(id, (adds.get(id) || 0) + qty);
        });
        for (const [id, qty] of adds) { const it = items.get(id) as Doc<ItemDoc>; it.data.stock = Math.round(((Number(it.data.stock) || 0) + qty) * 100) / 100; it.data.updatedAt = now; it.dirty = true; }
        Object.assign(d, { status: 'delivered', deliveredAt: now, receivedBy: me.email, got, ...(typeof x.onTime === 'boolean' ? { onTime: x.onTime } : {}) }); o.dirty = true;
        const s = suppliers.get(d.supplier);
        if (typeof x.onTime === 'boolean' && s) {
          // The real time since it was sent when that is known, else the client's estimate.
          const real = d.placedAt ? Math.round((now - d.placedAt) / 60_000) : -1;
          const mins = real >= 1 && real <= 1440 ? real : x.mins ?? 60;
          const del: DeliveryDoc = { po: poOf(d, x.id), date: new Date(now).toISOString().slice(0, 10), onTime: x.onTime, mins, at: now };
          const n = Number(s.data.deliveries) || 0, rate = typeof s.data.onTime === 'number' ? s.data.onTime : null;
          Object.assign(s.data, {
            recent: [...(s.data.recent || []), del].slice(-10), deliveries: n + 1,
            onTime: ((rate ?? (x.onTime ? 1 : 0)) * n + (x.onTime ? 1 : 0)) / (n + 1),
          });
          s.dirty = true;
          fresh.push({ ref: s.ref.collection('deliveries').doc(x.id), data: del });
        }
        results.push({}); break;
      }
    }
  }
  // The revision is strictly increasing per café, so it also orders log lines written in the same millisecond.
  const rev = nextRev(org, now);
  if (input.log) {
    let args = '';
    try { args = JSON.stringify(input.log.args ?? {}).slice(0, 2000); } catch { /* unserialisable */ }
    fresh.push({ ref: col('log').doc(), data: { at: rev, tool: input.log.tool, args, ok: input.log.ok, summary: input.log.summary, by: input.log.by, email: me.email } satisfies LogDoc });
  }
  for (const m of [items, orders, suppliers] as Map<string, Doc<object>>[]) for (const d of m.values()) if (d.dirty && !d.isNew) tx.set(d.ref, d.data);
  for (const f of fresh) tx.set(f.ref, f.data);
  tx.update(orgRef, { rev, ...(seq !== (org.orderSeq || 1000) ? { orderSeq: seq } : {}) });
  return results;
}

// ---------- inventory ----------
async function saveItem(c: OrgCtx, b: Requests['item']) {
  const { orgRef, now } = c;
  const items = orgRef.collection('items');
  const doc: ItemDoc = { name: b.name, unit: b.unit || 'kg', stock: b.stock || 0, reorder: b.reorder || 0, supplier: b.supplier || '', updatedAt: now, ...(b.par !== undefined ? { par: b.par } : {}) };
  let id = b.id;
  if (!id) {
    // A new item that matches a known kitchen item gets its picture, Hindi name and spoken aliases.
    const taken = new Set((await items.get()).docs.map((d) => String(d.get('key') || '')).filter(Boolean));
    const known = seedItemFor(b.name, taken);
    const ref = items.doc();
    id = ref.id;
    await ref.set({ ...doc, par: doc.par ?? Math.max(known?.par || 0, doc.reorder * 2, 1), ...(known ? { key: known.id, hi: known.hi, aliases: known.aliases } : {}) });
    await orgRef.update({ itemCount: FieldValue.increment(1) });
  } else await items.doc(id).set(doc, { merge: true });
  // A price given with the item is the usual supplier's price for it.
  if (b.price !== undefined && doc.supplier) {
    const sRef = orgRef.collection('suppliers').doc(cleanId(doc.supplier) || '_');
    if ((await sRef.get()).exists) await sRef.update({ [`prices.${id}`]: b.price });
  }
  await orgRef.update({ rev: nextRev(c.org, now) });
  return c.send(200, { ok: true });
}

// ---------- one-time migration (cafés created before schema 2) ----------
/**
 * Older cafés kept prices as free text, no delivery records, no PO numbers and 'approved' for sent orders.
 * This gives them real prices (from the shared seed for the starter suppliers), stable PO numbers, item keys
 * and the separate approved/placed states. Runs in one transaction; a second run changes nothing.
 */
async function migrate(c: OrgCtx): Promise<boolean> {
  const { db, orgRef, now } = c;
  return db.runTransaction(async (tx) => {
    const org = (await tx.get(orgRef)).data() as OrgDoc | undefined;
    if (!org || (org.schema || 1) >= SCHEMA) return false;
    const [items, suppliers, orders] = await Promise.all(['items', 'suppliers', 'orders'].map((n) => tx.get(orgRef.collection(n))));
    const taken = new Set<string>(items!.docs.map((d) => String(d.get('key') || '')).filter(Boolean));
    const keyToId = new Map<string, string>();
    for (const d of items!.docs) {
      const it = d.data() as ItemDoc;
      const known = it.key ? undefined : seedItemFor(it.name, taken);
      if (known) taken.add(known.id);
      const key = it.key || known?.id;
      if (key) keyToId.set(key, d.id);
      tx.update(d.ref, {
        par: it.par ?? Math.max(known?.par || 0, (Number(it.reorder) || 0) * 2, 1),
        ...(known ? { key: known.id, hi: known.hi, aliases: known.aliases } : {}),
      });
    }
    const seedSup = new Map(seedSuppliers(now).map((s) => [s.id, s]));
    for (const d of suppliers!.docs) {
      const s = d.data() as SupplierDoc, base = seedSup.get(d.id);
      const prices = { ...(s.prices || {}) };
      if (base && !s.prices) for (const [key, rate] of Object.entries(base.prices)) { const id = keyToId.get(key); if (id) prices[id] = rate; }
      tx.update(d.ref, {
        prices, recent: s.recent || [],
        ...(base && s.lat == null ? { lat: base.lat, lng: base.lng } : {}),
        ...(base && !s.owner ? { owner: base.owner } : {}), ...(base && !s.phone ? { phone: base.phone } : {}),
      });
    }
    const byName = (l: LineDoc) => items!.docs.find((d) => d.get('unit') === l.unit && d.get('name') === l.name)?.id;
    let seq = 1000;
    for (const d of [...orders!.docs].sort((a, b) => (Number(a.get('createdAt')) || 0) - (Number(b.get('createdAt')) || 0))) {
      const o = d.data() as OrderDoc;
      const n = o.seq || seq + 1;
      seq = Math.max(seq, n);
      const lines = (o.lines || []).map((l) => (l.itemId || !byName(l) ? l : { ...l, itemId: byName(l) }));
      // Before schema 2, 'approved' meant approved and sent.
      const sent = o.status === 'approved' && !o.placedAt;
      tx.update(d.ref, { seq: n, lines, ...(sent ? { status: 'placed', approvedAt: o.decidedAt || o.createdAt, placedAt: o.decidedAt || o.createdAt } : {}) });
    }
    tx.update(orgRef, { schema: SCHEMA, orderSeq: Math.max(seq, org.orderSeq || 0), rev: nextRev(org, now), location: org.location || null });
    return true;
  });
}

// ---------- team ----------
async function team(c: OrgCtx) {
  const m = (await c.orgRef.collection('members').get()).docs.map((d) => d.data() as MemberDoc)
    .sort((a, b) => (RANK[b.role] || 0) - (RANK[a.role] || 0) || String(a.email).localeCompare(b.email));
  let invites: { token: string; email: string; role: Role; createdAt: number; expiresAt: number; expired: boolean; createdBy: string }[] = [];
  if (c.role === 'owner') {
    invites = (await c.db.collection('invites').where('orgId', '==', c.orgId).get()).docs
      .map((d) => ({ token: d.id, ...(d.data() as InviteDoc) }))
      .filter((i) => i.status === 'pending')
      .map((i) => ({ token: i.token, email: i.email, role: i.role, createdAt: i.createdAt, expiresAt: i.expiresAt, expired: i.expiresAt < c.now, createdBy: i.createdBy }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  return c.send(200, { members: m, invites, me: c.me.email, role: c.role });
}

async function invite(c: OrgCtx, b: Requests['invite']) {
  const { db, now, orgId, me } = c;
  if ((await c.orgRef.collection('members').doc(b.email).get()).exists) return c.send(409, { error: `${b.email} is already on the team. Change their role instead` });
  // One live invite per email per café: a new invite replaces the old one.
  const old = (await db.collection('invites').where('orgId', '==', orgId).get()).docs.filter((d) => d.get('email') === b.email && d.get('status') === 'pending');
  const token = randomBytes(18).toString('base64url');
  const batch = db.batch();
  for (const d of old) batch.update(d.ref, { status: 'revoked', revokedAt: now, revokedBy: me.email });
  batch.set(db.collection('invites').doc(token), { orgId, orgName: c.org.name, email: b.email, role: b.role, status: 'pending', createdBy: me.email, createdAt: now, expiresAt: now + INVITE_TTL } satisfies InviteDoc);
  await batch.commit();
  return c.send(200, { ok: true, token, expiresAt: now + INVITE_TTL });
}

async function members(c: OrgCtx, op: 'setRole' | 'removeMember', b: { email: string; role: Role }) {
  const { db, now, me, orgId } = c;
  const col = c.orgRef.collection('members');
  const error = await db.runTransaction(async (tx) => {
    const all = await tx.get(col);
    const target = all.docs.find((d) => d.id === b.email);
    if (!target) return 'Not a member of this café';
    const owners = all.docs.filter((d) => d.get('role') === 'owner').length;
    const losingOwner = target.get('role') === 'owner' && (op === 'removeMember' || b.role !== 'owner');
    if (losingOwner && owners <= 1) return 'A café needs at least one owner. Make someone else an owner first';
    if (op === 'setRole') tx.update(target.ref, { role: b.role, roleChangedAt: now, roleChangedBy: me.email });
    else {
      tx.delete(target.ref);
      tx.set(db.collection('users').doc(b.email), { orgs: { [orgId]: FieldValue.delete() } }, { merge: true });
    }
    return null;
  });
  if (error) return c.send(409, { error });
  return c.send(200, { ok: true });
}

async function deleteOrg(c: OrgCtx, confirm: string) {
  const { db, orgRef, orgId } = c;
  if (confirm !== c.org.name) return c.send(400, { error: 'Type the café name exactly to delete it' });
  const cols = await Promise.all(['items', 'suppliers', 'orders', 'members', 'log', 'waste'].map((n) => orgRef.collection(n).get()));
  const supplierDocs = cols[1]!.docs;
  const deliveries = (await Promise.all(supplierDocs.map((s) => s.ref.collection('deliveries').get()))).flatMap((s) => s.docs);
  const docs = [...cols.flatMap((s) => s.docs), ...deliveries];
  const memberEmails = cols[3]!.docs.map((d) => d.id);
  const invites = (await db.collection('invites').where('orgId', '==', orgId).get()).docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
  const batch = db.batch();
  for (const d of invites) batch.delete(d.ref);
  for (const e of memberEmails) batch.set(db.collection('users').doc(e), { orgs: { [orgId]: FieldValue.delete() } }, { merge: true });
  batch.delete(orgRef);
  await batch.commit();
  return c.send(200, { ok: true });
}
