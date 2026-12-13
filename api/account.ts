// Owner API. Every call needs a Google ID token (Authorization: Bearer ...), verified here.
//   GET  ?op=me                     -> user, org (null until onboarded), isAdmin
//   POST ?op=onboard {cafe}         -> creates the org (seeded with a starter kitchen)
//   GET  ?op=data                   -> items, suppliers, orders for the user's org
//   POST ?op=item {id?, name, unit, stock, reorder, supplier}   (upsert)
//   POST ?op=delItem {id}
//   POST ?op=order {id, status: approved|rejected}
//   POST ?op=receive {id} (full delivery of an approved order)
import { fs, whoIs, isAdmin, body, sender } from './_lib/accounts.js';
import { FieldValue } from '@google-cloud/firestore';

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
  const op = new URL(req.url, 'http://x').searchParams.get('op') || 'me';
  const db = fs();
  const userRef = db.collection('users').doc(me.email);
  try {
    let user = (await userRef.get()).data();
    const now = Date.now();
    if (!user) {
      user = { email: me.email, name: me.name, picture: me.picture, orgId: null, createdAt: now, lastActive: now };
      await userRef.set(user);
    } else {
      await userRef.update({ lastActive: now, name: me.name, picture: me.picture });
    }
    const orgId: string | null = user.orgId;
    const orgRef = orgId ? db.collection('orgs').doc(orgId) : null;
    if (orgRef) orgRef.update({ lastActive: now }).catch(() => {});

    if (op === 'me') {
      const org = orgRef ? (await orgRef.get()).data() : null;
      return send(200, { user: { ...user, lastActive: now }, org: org ? { id: orgId, ...org } : null, isAdmin: isAdmin(me.email) });
    }
    if (op === 'onboard') {
      if (orgRef) return send(200, { ok: true, orgId });
      const cafe = String((await body(req)).cafe || '').trim().slice(0, 80);
      if (!cafe) return send(400, { error: 'Café name needed' });
      const ref = db.collection('orgs').doc();
      const batch = db.batch();
      batch.set(ref, { name: cafe, ownerEmail: me.email, ownerName: me.name, createdAt: now, lastActive: now, itemCount: STARTER_ITEMS.length });
      STARTER_ITEMS.forEach(([name, unit, stock, reorder, supplier]) => batch.set(ref.collection('items').doc(), { name, unit, stock, reorder, supplier, updatedAt: now }));
      STARTER_SUPPLIERS.forEach((s) => batch.set(ref.collection('suppliers').doc(s.id), s));
      batch.set(ref.collection('orders').doc(), { supplier: 'sharma', lines: [{ name: 'Paneer', qty: 5, unit: 'kg', rate: 380 }], total: 1900, status: 'pending', createdAt: now });
      batch.set(ref.collection('orders').doc(), { supplier: 'patil', lines: [{ name: 'Tamatar (tomato)', qty: 10, unit: 'kg', rate: 32 }], total: 320, status: 'approved', createdAt: now - 86_400_000, decidedAt: now - 86_000_000 });
      batch.update(userRef, { orgId: ref.id });
      await batch.commit();
      return send(200, { ok: true, orgId: ref.id });
    }
    if (!orgRef) return send(409, { error: 'Create your café first' });

    if (op === 'data') {
      const [items, suppliers, orders] = await Promise.all(['items', 'suppliers', 'orders'].map((c) => orgRef.collection(c).get()));
      const list = (s: any) => s.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      return send(200, {
        items: list(items).sort((a: any, b: any) => a.name.localeCompare(b.name)),
        suppliers: list(suppliers),
        orders: list(orders).sort((a: any, b: any) => b.createdAt - a.createdAt),
      });
    }
    if (req.method !== 'POST') return send(405, { error: 'POST only' });
    const b = await body(req);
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
        tx.update(ref, { status: 'delivered', deliveredAt: now });
      });
      if (error) return send(409, { error });
      return send(200, { ok: true });
    }
    send(404, { error: 'Unknown op' });
  } catch (e: any) {
    send(500, { error: String(e?.message || e) });
  }
}
