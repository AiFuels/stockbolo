// Gives the browser a short-lived way into Gemini Live. No long-lived credential ever reaches the browser.
//  - Vertex AI (LIVE_BACKEND=vertex): an HMAC-signed 2-minute ticket for the Cloudflare Worker proxy
//    (proxy/), which holds the Google Cloud service-account key and talks to Vertex AI.
//  - Gemini API (default): a single-use ephemeral token minted with the API key.
import { GoogleGenAI } from '@google/genai';
import { createHmac } from 'node:crypto';

const BACKEND = process.env.LIVE_BACKEND || 'gemini';
const LIVE_MODEL = process.env.LIVE_MODEL || (BACKEND === 'vertex' ? 'gemini-live-2.5-flash-native-audio' : 'gemini-2.5-flash-native-audio-preview-12-2025');
const hits = new Map<string, number[]>();

function limited(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 10;
}
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export default async function handler(req: any, res: any) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-type', 'application/json');
  const send = (code: number, body: any) => { res.statusCode = code; res.end(JSON.stringify(body)); };
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0];
  if (limited(ip)) return send(429, { error: 'Too many sessions, wait a minute' });

  if (BACKEND === 'vertex') {
    const secret = process.env.TICKET_SECRET, proxy = process.env.LIVE_PROXY_URL;
    if (!secret || !proxy) return send(500, { error: 'TICKET_SECRET or LIVE_PROXY_URL not set on the server' });
    const exp = String(Math.floor(Date.now() / 1000) + 120);
    const ticket = `${exp}.${b64url(createHmac('sha256', secret).update(exp).digest())}`;
    return send(200, { url: `${proxy.replace(/^http/, 'ws').replace(/\/$/, '')}/live?t=${ticket}`, model: LIVE_MODEL, backend: 'Vertex AI' });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) return send(500, { error: 'GEMINI_API_KEY not set on the server' });
  try {
    const ai = new GoogleGenAI({ apiKey: key, httpOptions: { apiVersion: 'v1alpha' } });
    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(Date.now() + 30 * 60_000).toISOString(),
        newSessionExpireTime: new Date(Date.now() + 2 * 60_000).toISOString(),
        liveConnectConstraints: { model: LIVE_MODEL },
        httpOptions: { apiVersion: 'v1alpha' },
      },
    });
    send(200, {
      url: `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token.name!)}`,
      model: `models/${LIVE_MODEL}`, backend: 'Gemini API',
    });
  } catch (e: any) {
    send(502, { error: 'Could not mint a Live token: ' + (e?.message || e) });
  }
}
