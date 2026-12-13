// Public config for the browser: the Google OAuth web client id (not a secret).
export default function handler(_req: any, res: any) {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'public, max-age=300');
  res.end(JSON.stringify({ googleClientId: process.env.GOOGLE_CLIENT_ID || '' }));
}
