// Super-admin API: every user and organisation. Only emails in ADMIN_EMAILS; everyone else gets 403.
import { fs, whoIs, isAdmin, sender } from './_lib/accounts.js';

export default async function handler(req: any, res: any) {
  const send = sender(res);
  const me = await whoIs(req);
  if (!me) return send(401, { error: 'Sign in with Google first' });
  if (!isAdmin(me.email)) return send(403, { error: 'Not an admin' });
  try {
    const db = fs();
    const [users, orgs] = await Promise.all([db.collection('users').get(), db.collection('orgs').get()]);
    send(200, {
      users: users.docs.map((d) => d.data()).sort((a: any, b: any) => b.createdAt - a.createdAt),
      orgs: orgs.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a: any, b: any) => b.createdAt - a.createdAt),
    });
  } catch (e: any) {
    send(500, { error: String(e?.message || e) });
  }
}
