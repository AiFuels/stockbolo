// Mints a short-lived, single-use Gemini Live token so the API key never reaches the browser.
import { GoogleGenAI } from '@google/genai';

export const LIVE_MODEL = process.env.LIVE_MODEL || 'gemini-2.5-flash-native-audio-preview-12-2025';
const hits = new Map<string, number[]>();

function limited(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 10;
}

export default async function handler(req: any, res: any) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-type', 'application/json');
  const key = process.env.GEMINI_API_KEY;
  if (!key) { res.statusCode = 500; return res.end(JSON.stringify({ error: 'GEMINI_API_KEY not set on the server' })); }
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0];
  if (limited(ip)) { res.statusCode = 429; return res.end(JSON.stringify({ error: 'Too many sessions, wait a minute' })); }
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
    res.statusCode = 200;
    res.end(JSON.stringify({ token: token.name, model: LIVE_MODEL }));
  } catch (e: any) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: 'Could not mint a Live token: ' + (e?.message || e) }));
  }
}
