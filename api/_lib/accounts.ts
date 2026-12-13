// Shared server code for accounts: Google ID-token check, Firestore (aifuels-labs, Native mode), request
// bodies, JSON responses, structured logs and the caller's café and role.
// Env: GOOGLE_CLIENT_ID (OAuth web client), ADMIN_EMAILS (comma list); GCP_SA_JSON only when running outside Google Cloud.
import type { IncomingHttpHeaders } from 'node:http';
import { OAuth2Client } from 'google-auth-library';
import { Firestore } from '@google-cloud/firestore';
import { isRole, type Role } from '../../shared/roles';
import type { OrgDoc } from '../../shared/api-types';

const oauth = new OAuth2Client();
let db: Firestore | null = null;
export function fs() {
  if (!db) {
    const sa = JSON.parse(process.env.GCP_SA_JSON || '{}') as { client_email?: string; private_key?: string; project_id?: string };
    // On Cloud Run the attached service account is used (no key); GCP_SA_JSON is only for local runs.
    db = sa.client_email
      ? new Firestore({ projectId: sa.project_id || 'aifuels-labs', credentials: { client_email: sa.client_email, private_key: sa.private_key }, preferRest: true })
      : new Firestore({ projectId: process.env.GCP_PROJECT || 'aifuels-labs', preferRest: true });
  }
  return db;
}

/** The parts of a Node request our handlers use. Tests pass a plain object with `body` already parsed. */
export type Req = {
  url?: string; method?: string; headers: IncomingHttpHeaders; body?: unknown;
  socket?: { remoteAddress?: string }; destroy?: () => void;
  [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
};
export type Res = { statusCode: number; setHeader(name: string, value: string): void; end(chunk?: string): void };

export type Who = { email: string; name: string; picture: string; sub: string };

export async function whoIs(req: Pick<Req, 'headers'>): Promise<Who | null> {
  const h = String(req.headers.authorization || '');
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!tok || !process.env.GOOGLE_CLIENT_ID) return null;
  try {
    const t = await oauth.verifyIdToken({ idToken: tok, audience: process.env.GOOGLE_CLIENT_ID });
    const p = t.getPayload();
    if (!p?.email || !p.email_verified) return null;
    return { email: p.email.toLowerCase(), name: p.name || p.email, picture: p.picture || '', sub: p.sub };
  } catch { return null; }
}

export const isAdmin = (email: string) =>
  (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).includes(email);

/** An error with the HTTP status and message the caller should see. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export const MAX_BODY = 64 * 1024;
/** The JSON request body: 413 past 64 KB, 415 for other content types, 400 when it does not parse. */
export async function body(req: Req): Promise<unknown> {
  if (req.body && typeof req.body === 'object') return req.body;
  const type = String(req.headers['content-type'] || '');
  if (type && !/^application\/json\b/i.test(type)) throw new HttpError(415, 'Send JSON');
  let s: string;
  if (typeof req.body === 'string') s = req.body;
  else if (!req[Symbol.asyncIterator]) s = '';
  else {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req as AsyncIterable<unknown>) {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(String(c));
      size += b.length;
      if (size > MAX_BODY) { req.destroy?.(); throw new HttpError(413, 'Request too large'); }
      chunks.push(b);
    }
    s = Buffer.concat(chunks).toString();
  }
  if (s.length > MAX_BODY) throw new HttpError(413, 'Request too large');
  if (!s) return {};
  try { return JSON.parse(s) as unknown; } catch { throw new HttpError(400, 'Bad JSON'); }
}

export function sender(res: Res) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-type', 'application/json');
  return (code: number, b: unknown) => { res.statusCode = code; res.end(JSON.stringify(b)); };
}

/** One JSON log line Cloud Logging understands (severity, message, request trace). */
export function logLine(severity: 'INFO' | 'WARNING' | 'ERROR', message: string, req?: Pick<Req, 'headers'>, extra: Record<string, unknown> = {}) {
  const trace = String(req?.headers['x-cloud-trace-context'] || '').split('/')[0];
  const project = process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'aifuels-labs';
  const line = { severity, message, ...(trace ? { 'logging.googleapis.com/trace': `projects/${project}/traces/${trace}` } : {}), ...extra };
  (severity === 'ERROR' ? console.error : console.log)(JSON.stringify(line));
}

/** Turns any error into a response: HttpErrors keep their status and message; anything else is a logged 500. */
export function fail(send: (code: number, b: unknown) => void, e: unknown, where: string, req?: Pick<Req, 'headers'>) {
  if (e instanceof HttpError) return send(e.status, { error: e.message });
  const err = e as { message?: string; stack?: string };
  logLine('ERROR', `${where}: ${err?.message || String(e)}`, req, { stack: err?.stack });
  return send(500, { error: 'server error' });
}

/** The client IP: the last X-Forwarded-For entry (the one Google's front end added), else the socket. */
export function clientIp(req: Pick<Req, 'headers' | 'socket'>) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return xff[xff.length - 1] || req.socket?.remoteAddress || 'local';
}

/** The caller's role in a café, read in parallel with the café itself. Cafés from before roles: the creator is the owner. */
export async function membership(db: Firestore, email: string, orgId: string) {
  const orgRef = db.collection('orgs').doc(orgId);
  const [o, m] = await Promise.all([orgRef.get(), orgRef.collection('members').doc(email).get()]);
  const org = (o.data() as OrgDoc | undefined) || null;
  const stored: unknown = m.exists ? m.get('role') : undefined;
  const role: Role | null = !org ? null : isRole(stored) ? stored : org.ownerEmail === email ? 'owner' : null;
  return { org, role, memberExists: m.exists, orgRef };
}

/** The signed-in caller's active café and role (places.ts). Anonymous callers are identified by IP. */
export async function context(db: Firestore, me: Who | null, ip: string) {
  if (!me) return { me, orgId: null, role: null, org: null, who: 'ip:' + ip } as const;
  const orgId = ((await db.collection('users').doc(me.email).get()).get('orgId') as string | undefined) || null;
  if (!orgId) return { me, orgId: null, role: null, org: null, who: me.email } as const;
  const { org, role } = await membership(db, me.email, orgId);
  return role ? { me, orgId, role, org, who: me.email } as const : { me, orgId: null, role: null, org: null, who: me.email } as const;
}
export type Ctx = Awaited<ReturnType<typeof context>>;
