// Credit meter for the header: how much of the Google Cloud credit the Live sessions have used.
// The Cloudflare proxy totals Gemini's per-turn token counts at list prices.
export default async function handler(_req: any, res: any) {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  const proxy = process.env.LIVE_PROXY_URL;
  if (!proxy) { res.statusCode = 200; return res.end(JSON.stringify({ budget: 100, spent: null })); }
  try {
    const r = await fetch(proxy.replace(/\/$/, '') + '/usage');
    res.statusCode = 200; res.end(await r.text());
  } catch { res.statusCode = 200; res.end(JSON.stringify({ budget: 100, spent: null })); }
}
