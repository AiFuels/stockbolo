// Owner API. Every call needs a Google ID token (Authorization: Bearer ...), verified here, and every
// op is checked against the caller's role in the active organisation (orgs/{id}/members/{email}).
//
// Roles: owner   everything, incl. team, invites, café settings and deleting the café
//        manager approve/reject/receive orders, edit inventory and suppliers
//        staff   view everything, and record stock counts
// There is always at least one owner: the last owner can't be demoted or removed.
//
//   GET  ?op=me                      -> user, org, role, orgs (switcher), invites waiting for this email, isAdmin
//   POST ?op=onboard {cafe}          -> creates a café with the caller as owner
//   POST ?op=switch {orgId}          -> make another café you belong to the active one
//   POST ?op=acceptInvite {token}    -> join the café on the invite (must be signed in with the invited email)
//   GET  ?op=data                    -> items, suppliers, orders                         (any role)
//   POST ?op=count {id, stock}       -> record a stock count                             (any role)
//   POST ?op=draft {supplier, lines} -> a new order waiting for approval (voice agent)    (any role)
//   POST ?op=item / delItem / order / receive                                           (manager+)
//   GET  ?op=team                    -> members (+ pending invites for owners)          (any role)
//   POST ?op=invite {email, role}    -> pending invite + link, expires in 7 days         (owner)
//   POST ?op=revokeInvite {token} / setRole {email, role} / removeMember {email}        (owner)
//   POST ?op=renameOrg {name} / deleteOrg {confirm: <café name>}                        (owner)
import { randomBytes } from 'node:crypto';
import { fs, whoIs, isAdmin, body, sender, type Who } from './_lib/accounts.js';
import { FieldValue, type Firestore } from '@google-cloud/firestore';

export const ROLES = ['owner', 'manager', 'staff'] as const;
export type Role = typeof ROLES[number];
const RANK: Record<Role, number> = { staff: 1, manager: 2, owner: 3 };
// Minimum role for each op. Anything not listed here is refused.
export const NEEDS: Record<string, Role> = {
  data: 'staff', count: 'staff', draft: 'staff', team: 'staff',
  item: 'manager', delItem: 'manager', order: 'manager', receive: 'manager',
  invite: 'owner', revokeInvite: 'owner', setRole: 'owner', removeMember: 'owner', renameOrg: 'owner', deleteOrg: 'owner',
};
const INVITE_TTL = 7 * 86_400_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanId = (v: any) => typeof v === 'string' && v && !v.includes('/') && v.length < 200 ? v : '';

const STARTER_ITEMS = [
  ['Paneer', 'kg', 2, 3, 'sharma'], ['Doodh (milk)', 'L', 18, 10, 'sharma'], ['Dahi (curd)', 'kg', 7, 4, 'sharma'],
  ['Atta', 'kg', 22, 10, 'gupta'], ['Chawal (rice)', 'kg', 25, 10, 'gupta'], ['Oil (sunflower)', 'L', 6, 8, 'gupta'],
  ['Tamatar (tomato)', 'kg', 9, 6, 'patil'], ['Pyaaz (onion)', 'kg', 14, 8, 'patil'], ['Hari mirch', 'kg', 0.5, 1, 'patil'],
] as const;
const STARTER_SUPPLIERS = [
  { id: 'sharma', name: 'Sharma Dairy & Provisions', area: 'Camp, Pune', priceNote: 'Paneer ₹380/kg · Milk ₹58/L', onTime: 0.94, deliveries: 31 },
  { id: 'gupta', name: 'Gupta Wholesale Mart', area: 'Market Yard, Pune', priceNote: 'Atta ₹38/kg · Oil ₹142/L', onTime: 0.81, deliveries: 26 },
  { id: 'patil', name: 'Patil Fresh Mandi', area: 'Hadapsar Mandi, Pune', priceNote: 'Tomato ₹32/kg · Onion ₹28/kg', onTime: 0.88, deliveries: 40 },
];


export default async function handler(req: any, res: any) {
  const send = sender(res);
  const me = await whoIs(req);
  if (!me) return send(401, { error: 'Sign in with Google first' });
  return handle(me, req, res);
}

// Everything after the Google token check. Exported so tests can drive it with test identities.
export async function handle(me: Who, req: any, res: any, db: Firestore = fs()) {
  const send = sender(res);
  const op = new URL(req.url, 'http://x').searchParams.get('op') || 'me';
  const userRef = db.collection('users').doc(me.email);
  try {
    let user = (await userRef.get()).data();
    const now = Date.now();
    if (!user) {
      user = { email: me.email, name: me.name, picture: me.picture, orgId: null, orgs: {}, createdAt: now, lastActive: now };
      await userRef.set(user);
    } else {
      await userRef.update({ lastActive: now, name: me.name, picture: me.picture });
    }
    const memberDoc = (orgId: string) => ({ email: me.email, name: me.name, picture: me.picture, lastActive: now });

    // Joins a café from an invite, inside a transaction so an invite is used once.
    const accept = async (token: string): Promise<string | { orgId: string }> => {
      const ref = db.collection('invites').doc(token);
      return db.runTransaction(async (tx) => {
        const inv = (await tx.get(ref)).data();
        if (!inv) return 'This invite link is not valid';
        if (inv.status === 'revoked') return 'This invite was revoked. Ask the café owner for a new one';
        if (inv.status === 'accepted') return inv.acceptedBy === me.email ? { orgId: inv.orgId } : 'This invite has already been used';
        if (inv.expiresAt < now) return 'This invite has expired. Ask the café owner for a new one';
        if (inv.email !== me.email) return `This invite is for ${inv.email}. You are signed in as ${me.email}`;
        const orgRef = db.collection('orgs').doc(inv.orgId);
        const org = (await tx.get(orgRef)).data();
        if (!org) return 'That café no longer exists';
        const mRef = orgRef.collection('members').doc(me.email);
        const existing = (await tx.get(mRef)).data();
        // Joining never lowers a role you already have.
        const role = existing && RANK[existing.role as Role] >= RANK[inv.role as Role] ? existing.role : inv.role;
        tx.set(mRef, { ...memberDoc(inv.orgId), role, joinedAt: existing?.joinedAt || now, invitedBy: inv.createdBy }, { merge: true });
        tx.update(ref, { status: 'accepted', acceptedBy: me.email, acceptedAt: now });
        tx.update(userRef, { orgId: inv.orgId, [`orgs.${inv.orgId}`]: org.name });
        return { orgId: inv.orgId };
      });
    };

    if (op === 'acceptInvite') {
      const token = cleanId((await body(req)).token);
      if (!token) return send(400, { error: 'Missing invite' });
      const r = await accept(token);
      return typeof r === 'string' ? send(409, { error: r }) : send(200, { ok: true, orgId: r.orgId });
    }

    // Resolve the active café and the caller's role in it.
    let orgId: string | null = user.orgId || null;
    let role: Role | null = null;
    let org: any = null;
    const resolve = async () => {
      role = null; org = null;
      if (!orgId) return;
      const orgRef = db.collection('orgs').doc(orgId);
      const [o, m] = await Promise.all([orgRef.get(), orgRef.collection('members').doc(me.email).get()]);
      org = o.data() || null;
      if (org && m.exists) role = m.get('role');
      else if (org && org.ownerEmail === me.email) {
        // Cafés made before roles existed: their creator becomes the first owner.
        role = 'owner';
        await orgRef.collection('members').doc(me.email).set({ ...memberDoc(orgId), role, joinedAt: org.createdAt || now });
        await userRef.update({ [`orgs.${orgId}`]: org.name });
      }
    };
    await resolve();
    if (orgId && !role) {
      // Removed from this café (or it was deleted): fall back to another café, if any.
      const others = Object.keys(user.orgs || {}).filter((id) => id !== orgId);
      await userRef.update({ [`orgs.${orgId}`]: FieldValue.delete(), orgId: others[0] || null });
      delete (user.orgs || {})[orgId];
      orgId = others[0] || null;
      await resolve();
    }
    // Pending invites for this email. Someone with no café joins the first one straight away.
    const pending = async () => (await db.collection('invites').where('email', '==', me.email).get()).docs
      .map((d) => ({ token: d.id, ...d.data() } as any))
      .filter((i) => i.status === 'pending' && i.expiresAt > now && i.orgId !== orgId);
    if (!orgId && op === 'me') {
      const first = (await pending())[0];
      if (first) {
        const r = await accept(first.token);
        if (typeof r !== 'string') { orgId = r.orgId; user.orgs = { ...(user.orgs || {}), [r.orgId]: '' }; await resolve(); }
      }
    }
    const orgRef = orgId && role ? db.collection('orgs').doc(orgId) : null;
    if (orgRef) {
      orgRef.update({ lastActive: now }).catch(() => {});
      orgRef.collection('members').doc(me.email).update({ lastActive: now, name: me.name, picture: me.picture }).catch(() => {});
    }

    if (op === 'me') {
      const fresh = (await userRef.get()).data() || user;
      const invites = (await pending()).map((i) => ({ token: i.token, orgName: i.orgName, role: i.role, invitedBy: i.createdBy, expiresAt: i.expiresAt }));
      return send(200, {
        user: { ...fresh, lastActive: now }, org: org && orgRef ? { id: orgId, ...org } : null, role,
        orgs: Object.entries(fresh.orgs || {}).map(([id, name]) => ({ id, name })), invites, isAdmin: isAdmin(me.email),
      });
    }
    if (op === 'switch') {
      const id = cleanId((await body(req)).orgId);
      const m = id ? await db.collection('orgs').doc(id).collection('members').doc(me.email).get() : null;
      if (!m?.exists) return send(403, { error: 'You are not a member of that café' });
      await userRef.update({ orgId: id });
      return send(200, { ok: true });
    }
    if (op === 'onboard') {
      if (orgRef) return send(200, { ok: true, orgId });
      const cafe = String((await body(req)).cafe || '').trim().slice(0, 80);
      if (!cafe) return send(400, { error: 'Café name needed' });
      const ref = db.collection('orgs').doc();
      const batch = db.batch();
      batch.set(ref, { name: cafe, ownerEmail: me.email, ownerName: me.name, createdAt: now, lastActive: now, itemCount: STARTER_ITEMS.length });
      batch.set(ref.collection('members').doc(me.email), { ...memberDoc(ref.id), role: 'owner', joinedAt: now });
      STARTER_ITEMS.forEach(([name, unit, stock, reorder, supplier]) => batch.set(ref.collection('items').doc(), { name, unit, stock, reorder, supplier, updatedAt: now }));
      STARTER_SUPPLIERS.forEach((s) => batch.set(ref.collection('suppliers').doc(s.id), s));
      batch.set(ref.collection('orders').doc(), { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 5, unit: 'kg', rate: 380 }], total: 1900, status: 'pending', createdAt: now });
      batch.set(ref.collection('orders').doc(), { supplier: 'patil', lines: [{ name: 'Tamatar (tomato)', qty: 10, unit: 'kg', rate: 32 }], total: 320, status: 'approved', createdAt: now - 86_400_000, decidedAt: now - 86_000_000 });
      batch.update(userRef, { orgId: ref.id, [`orgs.${ref.id}`]: cafe });
      await batch.commit();
      return send(200, { ok: true, orgId: ref.id });
    }
    if (!orgRef || !role) return send(409, { error: 'Create your café first' });
    const need = NEEDS[op];
    if (!need) return send(404, { error: 'Unknown op' });
    if (RANK[role as Role] < RANK[need]) return send(403, { error: `Only ${need === 'owner' ? 'owners' : 'managers and owners'} can do that` });

    if (op === 'data') {
      const [items, suppliers, orders] = await Promise.all(['items', 'suppliers', 'orders'].map((c) => orgRef.collection(c).get()));
      const list = (s: any) => s.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      return send(200, {
        items: list(items).sort((a: any, b: any) => a.name.localeCompare(b.name)),
        suppliers: list(suppliers),
        orders: list(orders).sort((a: any, b: any) => b.createdAt - a.createdAt),
      });
    }
    const members = orgRef.collection('members');
    if (op === 'team') {
      const m = (await members.get()).docs.map((d) => d.data()).sort((a: any, b: any) => RANK[b.role as Role] - RANK[a.role as Role] || String(a.email).localeCompare(b.email));
      let invites: any[] = [];
      if (role === 'owner') {
        invites = (await db.collection('invites').where('orgId', '==', orgId).get()).docs
          .map((d) => ({ token: d.id, ...d.data() } as any))
          .filter((i) => i.status === 'pending')
          .map((i) => ({ token: i.token, email: i.email, role: i.role, createdAt: i.createdAt, expiresAt: i.expiresAt, expired: i.expiresAt < now, createdBy: i.createdBy }))
          .sort((a, b) => b.createdAt - a.createdAt);
      }
      return send(200, { members: m, invites, me: me.email, role });
    }
    if (req.method !== 'POST') return send(405, { error: 'POST only' });
    const b = await body(req);
    if (op === 'count') {
      const id = cleanId(b.id), stock = Number(b.stock);
      if (!id || !Number.isFinite(stock) || stock < 0 || stock > 1e6) return send(400, { error: 'Give the item and a stock count of 0 or more' });
      const ref = orgRef.collection('items').doc(id);
      if (!(await ref.get()).exists) return send(404, { error: 'Item not found' });
      await ref.update({ stock, updatedAt: now, countedBy: me.email, countedAt: now });
      return send(200, { ok: true });
    }
    if (op === 'draft') {
      // Drafting never sends anything: the order waits for a manager or owner to approve it.
      const supplier = cleanId(b.supplier);
      const raw = Array.isArray(b.lines) ? b.lines.slice(0, 50) : [];
      const lines = raw.map((l: any) => ({
        name: String(l?.name || '').trim().slice(0, 60), qty: Number(l?.qty), unit: String(l?.unit || 'kg').slice(0, 10),
        rate: Math.max(0, Number(l?.rate) || 0), ...(cleanId(l?.itemId) ? { itemId: cleanId(l.itemId) } : {}),
      })).filter((l: any) => l.name && Number.isFinite(l.qty) && l.qty > 0 && l.qty <= 1e5);
      if (!supplier || !lines.length) return send(400, { error: 'Give a supplier and at least one item with a quantity' });
      if (!(await orgRef.collection('suppliers').doc(supplier).get()).exists) return send(404, { error: 'Supplier not found' });
      const total = Math.round(lines.reduce((a: number, l: any) => a + l.qty * l.rate, 0));
      const ref = await orgRef.collection('orders').add({ supplier, lines, total, status: 'pending', createdAt: now, createdBy: me.email, reason: String(b.reason || '').slice(0, 200) });
      return send(200, { ok: true, id: ref.id });
    }
    if (op === 'item') {
      const name = String(b.name || '').trim().slice(0, 60);
      if (!name) return send(400, { error: 'Item name needed' });
      const doc = { name, unit: String(b.unit || 'kg').slice(0, 10), stock: Number(b.stock) || 0, reorder: Number(b.reorder) || 0, supplier: String(b.supplier || '').slice(0, 40), updatedAt: now };
      const items = orgRef.collection('items');
      if (b.id) await items.doc(String(b.id)).set(doc, { merge: true });
      else { await items.add(doc); await orgRef.update({ itemCount: FieldValue.increment(1) }); }
      return send(200, { ok: true });
    }
    if (op === 'delItem') {
      await orgRef.collection('items').doc(String(b.id)).delete();
      await orgRef.update({ itemCount: FieldValue.increment(-1) });
      return send(200, { ok: true });
    }
    if (op === 'order' || op === 'receive') {
      if (typeof b.id !== 'string' || !b.id || b.id.includes('/')) return send(400, { error: 'Invalid order ID' });
      if (op === 'order' && !['approved', 'rejected'].includes(b.status)) return send(400, { error: 'Bad status' });
      const ref = orgRef.collection('orders').doc(b.id);
      const error = await db.runTransaction(async (tx) => {
        const order = (await tx.get(ref)).data();
        if (!order) return 'Order not found';
        if (op === 'order') {
          if (order.status === b.status) return;
          if (order.status !== 'pending') return 'This order has already been decided';
          tx.update(ref, { status: b.status, decidedAt: now });
          return;
        }
        // Transactions can retry. Stock and the receipt must commit together exactly once.
        if (order.status === 'delivered') return;
        if (order.status !== 'approved') return 'Approve the order before receiving it';
        if (!Array.isArray(order.lines) || !order.lines.length) return 'This order has no items';
        const items = await tx.get(orgRef.collection('items'));
        const quantities = new Map<string, number>();
        for (const line of order.lines) {
          // Starter orders and older records identify ingredients by name and unit.
          const matches = items.docs.filter((item) =>
            item.get('unit') === line.unit && (line.itemId ? item.id === line.itemId : item.get('name') === line.name));
          if (matches.length !== 1) return `Check the inventory name and unit for ${line.name} before receiving`;
          const qty = Number(line.qty);
          if (!Number.isFinite(qty) || qty <= 0) return 'Invalid delivery quantity';
          const id = matches[0].id;
          quantities.set(id, (quantities.get(id) || 0) + qty);
        }
        for (const [id, qty] of quantities) {
          tx.update(orgRef.collection('items').doc(id), { stock: FieldValue.increment(qty), updatedAt: now });
        }
        tx.update(ref, { status: 'delivered', deliveredAt: now, receivedBy: me.email, ...(typeof b.onTime === 'boolean' ? { onTime: b.onTime } : {}) });
      });
      if (error) return send(409, { error });
      return send(200, { ok: true });
    }
    if (op === 'invite') {
      const email = String(b.email || '').trim().toLowerCase();
      const r = b.role as Role;
      if (!EMAIL.test(email) || email.length > 200) return send(400, { error: 'Enter a valid email address' });
      if (!ROLES.includes(r)) return send(400, { error: 'Pick a role: owner, manager or staff' });
      if ((await members.doc(email).get()).exists) return send(409, { error: `${email} is already on the team. Change their role instead` });
      // One live invite per email per café: a new invite replaces the old one.
      const old = (await db.collection('invites').where('orgId', '==', orgId).get()).docs.filter((d) => d.get('email') === email && d.get('status') === 'pending');
      const token = randomBytes(18).toString('base64url');
      const batch = db.batch();
      old.forEach((d) => batch.update(d.ref, { status: 'revoked', revokedAt: now, revokedBy: me.email }));
      batch.set(db.collection('invites').doc(token), { orgId, orgName: org.name, email, role: r, status: 'pending', createdBy: me.email, createdAt: now, expiresAt: now + INVITE_TTL });
      await batch.commit();
      return send(200, { ok: true, token, expiresAt: now + INVITE_TTL });
    }
    if (op === 'revokeInvite') {
      const ref = db.collection('invites').doc(cleanId(b.token) || '_');
      const inv = (await ref.get()).data();
      if (!inv || inv.orgId !== orgId) return send(404, { error: 'Invite not found' });
      if (inv.status !== 'pending') return send(409, { error: `This invite was already ${inv.status}` });
      await ref.update({ status: 'revoked', revokedAt: now, revokedBy: me.email });
      return send(200, { ok: true });
    }
    if (op === 'setRole' || op === 'removeMember') {
      const email = String(b.email || '').trim().toLowerCase();
      const r = b.role as Role;
      if (op === 'setRole' && !ROLES.includes(r)) return send(400, { error: 'Pick a role: owner, manager or staff' });
      const error = await db.runTransaction(async (tx) => {
        const all = await tx.get(members);
        const target = all.docs.find((d) => d.id === email);
        if (!target) return 'Not a member of this café';
        const owners = all.docs.filter((d) => d.get('role') === 'owner').length;
        const losingOwner = target.get('role') === 'owner' && (op === 'removeMember' || r !== 'owner');
        if (losingOwner && owners <= 1) return 'A café needs at least one owner. Make someone else an owner first';
        if (op === 'setRole') tx.update(target.ref, { role: r, roleChangedAt: now, roleChangedBy: me.email });
        else {
          tx.delete(target.ref);
          tx.set(db.collection('users').doc(email), { orgs: { [orgId as string]: FieldValue.delete() } }, { merge: true });
        }
      });
      if (error) return send(409, { error });
      return send(200, { ok: true });
    }
    if (op === 'renameOrg') {
      const name = String(b.name || '').trim().slice(0, 80);
      if (!name) return send(400, { error: 'Café name needed' });
      await orgRef.update({ name });
      return send(200, { ok: true });
    }
    if (op === 'deleteOrg') {
      if (String(b.confirm || '').trim() !== org.name) return send(400, { error: 'Type the café name exactly to delete it' });
      const docs = (await Promise.all(['items', 'suppliers', 'orders', 'members'].map((c) => orgRef.collection(c).get()))).flatMap((s) => s.docs);
      const memberEmails = docs.filter((d) => d.ref.parent.id === 'members').map((d) => d.id);
      const invites = (await db.collection('invites').where('orgId', '==', orgId).get()).docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = db.batch();
        docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      const batch = db.batch();
      invites.forEach((d) => batch.delete(d.ref));
      memberEmails.forEach((e) => batch.set(db.collection('users').doc(e), { orgs: { [orgId as string]: FieldValue.delete() } }, { merge: true }));
      batch.delete(orgRef);
      await batch.commit();
      return send(200, { ok: true });
    }
    send(404, { error: 'Unknown op' });
  } catch (e: any) {
    send(500, { error: String(e?.message || e) });
  }
}
