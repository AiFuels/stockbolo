// Super-admin API: every user and organisation. Only emails in ADMIN_EMAILS; everyone else gets 403.
import { fail, fs, whoIs, isAdmin, sender, type Req, type Res } from './_lib/accounts.js';

type Stamped = { createdAt?: number };
const newestFirst = (a: Stamped, b: Stamped) => (b.createdAt || 0) - (a.createdAt || 0);

export default async function handler(req: Req, res: Res) {
  const send = sender(res);
  const me = await whoIs(req);
  if (!me) return send(401, { error: 'Sign in with Google first' });
  if (!isAdmin(me.email)) return send(403, { error: 'Not an admin' });
  try {
    const db = fs();
    const [users, orgs] = await Promise.all([db.collection('users').get(), db.collection('orgs').get()]);
    send(200, {
      users: users.docs.map((d) => d.data() as Stamped).sort(newestFirst),
      orgs: orgs.docs.map((d) => ({ id: d.id, ...(d.data() as Stamped) })).sort(newestFirst),
    });
  } catch (e) {
    fail(send, e, 'admin', req);
  }
}
