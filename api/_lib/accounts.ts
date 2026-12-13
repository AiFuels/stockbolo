// Shared server code for accounts: Google ID-token check and Firestore (aifuels-labs, Native mode).
// Env: GOOGLE_CLIENT_ID (OAuth web client), ADMIN_EMAILS (comma list); GCP_SA_JSON only when running outside Google Cloud.
import { OAuth2Client } from 'google-auth-library';
import { Firestore } from '@google-cloud/firestore';

const oauth = new OAuth2Client();
let db: Firestore | null = null;
export function fs() {
  if (!db) {
    const sa = JSON.parse(process.env.GCP_SA_JSON || '{}');
    // On Cloud Run the attached service account is used (no key); GCP_SA_JSON is only for local runs.
    db = sa.client_email
      ? new Firestore({ projectId: sa.project_id || 'aifuels-labs', credentials: { client_email: sa.client_email, private_key: sa.private_key }, preferRest: true })
      : new Firestore({ projectId: process.env.GCP_PROJECT || 'aifuels-labs', preferRest: true });
  }
  return db;
}

export type Who = { email: string; name: string; picture: string; sub: string };

export async function whoIs(req: any): Promise<Who | null> {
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

export async function body(req: any): Promise<any> {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const s = Buffer.concat(chunks).toString();
  return s ? JSON.parse(s) : {};
}

export function sender(res: any) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-type', 'application/json');
  return (code: number, b: any) => { res.statusCode = code; res.end(JSON.stringify(b)); };
}
