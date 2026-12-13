// Bhandar Live proxy: browser <-> this Worker <-> Vertex AI Gemini Live.
// Holds the Google service-account key, so no Google credential ever reaches the browser.
// The browser must present a short-lived ticket signed by the Vercel /api/token endpoint.

export interface Env { GCP_SA_KEY: string; TICKET_SECRET: string; GCP_PROJECT: string; GCP_REGION: string; LIVE_MODEL: string }

let cached: { token: string; exp: number } | null = null;
const enc = new TextEncoder();
const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === 'string' ? enc.encode(b) : new Uint8Array(b as ArrayBuffer);
  let s = ''; bytes.forEach((x) => (s += String.fromCharCode(x)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function accessToken(env: Env) {
  if (cached && cached.exp - 300 > Date.now() / 1000) return cached.token;
  const sa = JSON.parse(env.GCP_SA_KEY);
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${head}.${claim}`));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${head}.${claim}.${b64url(sig)}`,
  });
  const j: any = await r.json();
  if (!j.access_token) throw new Error('token exchange failed: ' + (j.error_description || j.error || r.status));
  cached = { token: j.access_token, exp: now + (j.expires_in || 3600) };
  return cached.token;
}

async function validTicket(t: string | null, secret: string) {
  if (!t) return false;
  const [exp, sig] = t.split('.');
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(exp))) === sig;
}

const safeCode = (c: number) => (c === 1000 || (c >= 3000 && c <= 4999) ? c : 1000);

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') return new Response('ok');
    if (url.pathname !== '/live') return new Response('not found', { status: 404 });
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    if (!(await validTicket(url.searchParams.get('t'), env.TICKET_SECRET))) return new Response('bad ticket', { status: 401 });

    const host = env.GCP_REGION === 'global' ? 'aiplatform.googleapis.com' : `${env.GCP_REGION}-aiplatform.googleapis.com`;
    let upstream: Response;
    try {
      upstream = await fetch(`https://${host}/ws/google.cloud.aiplatform.v1beta1.LlmBidiService/BidiGenerateContent`, {
        headers: { Upgrade: 'websocket', Authorization: `Bearer ${await accessToken(env)}` },
      });
    } catch (e: any) { return new Response('upstream failed: ' + e.message, { status: 502 }); }
    const up = upstream.webSocket;
    if (!up) return new Response(`upstream refused: ${upstream.status} ${await upstream.text()}`, { status: 502 });
    up.accept();

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const model = `projects/${env.GCP_PROJECT}/locations/${env.GCP_REGION}/publishers/google/models/${env.LIVE_MODEL}`;

    server.addEventListener('message', (e) => {
      let data = e.data;
      if (typeof data === 'string' && data.startsWith('{"setup"')) {
        const m = JSON.parse(data); m.setup.model = model; data = JSON.stringify(m); // the server picks the model, not the browser
      }
      try { up.send(data); } catch {}
    });
    up.addEventListener('message', (e) => { try { server.send(e.data); } catch {} });
    server.addEventListener('close', (e) => { try { up.close(safeCode(e.code), e.reason); } catch {} });
    up.addEventListener('close', (e) => { try { server.close(safeCode(e.code), (e.reason || '').slice(0, 120)); } catch {} });
    up.addEventListener('error', () => { try { server.close(1011, 'upstream error'); } catch {} });
    return new Response(null, { status: 101, webSocket: client });
  },
};
