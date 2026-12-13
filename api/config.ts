// Public config for the browser: the Google OAuth web client id (not a secret).
import type { Req, Res } from './_lib/accounts.js';

export default function handler(_req: Req, res: Res) {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify({ googleClientId: process.env.GOOGLE_CLIENT_ID || '' }));
}
