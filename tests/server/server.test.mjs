// HTTP side of server/server.mjs: crash resistance, static delivery, security headers, /api/token rules,
// the admin-only usage endpoint and graceful shutdown. Runs the real server against a fake dist.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ORIGIN, rawRequest, sleep, startServer } from './helpers.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

test('a malformed URL gets 400 and the process stays up', async () => {
  assert.equal(await rawRequest(srv.port, 'GET /%E0%A4%A HTTP/1.1\r\nHost: x\r\n\r\n'), 'HTTP/1.1 400 Bad Request');
  assert.equal((await fetch(`${srv.base}/%E0%A4%A`)).status, 400);
  await sleep(100);
  assert.ok(await srv.alive());
});

test('every response carries the security headers', async () => {
  for (const p of ['/', '/assets/main-abc123.js', '/health', '/api/nope']) {
    const h = (await fetch(srv.base + p)).headers;
    assert.match(h.get('strict-transport-security') || '', /max-age=\d+/, p);
    assert.equal(h.get('x-content-type-options'), 'nosniff', p);
    assert.ok(h.get('referrer-policy'), p);
    assert.match(h.get('permissions-policy') || '', /microphone=\(self\)/, p);
    assert.match(h.get('content-security-policy') || '', /frame-ancestors 'none'/, p);
    assert.match(h.get('content-security-policy-report-only') || '', /report-uri \/api\/csp-report/, p);
  }
});

test('hashed assets are public and immutable, with no cookie', async () => {
  const r = await fetch(`${srv.base}/assets/main-abc123.js`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(r.headers.get('set-cookie'), null);
});

test('a repeat GET / with If-None-Match returns 304', async () => {
  const r = await fetch(`${srv.base}/`);
  const etag = r.headers.get('etag');
  assert.ok(etag);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal((await fetch(`${srv.base}/`, { headers: { 'if-none-match': etag } })).status, 304);
  // A different encoding has its own ETag, so it never matches the wrong body.
  const plain = await fetch(`${srv.base}/`, { headers: { 'accept-encoding': 'identity' } });
  assert.notEqual(plain.headers.get('etag'), etag);
});

test('missing chunks, unknown APIs and files 404; app routes fall back to index.html', async () => {
  const old = await fetch(`${srv.base}/assets/old-hash.js`);
  assert.equal(old.status, 404);
  assert.doesNotMatch(old.headers.get('content-type') || '', /html/);
  assert.equal((await fetch(`${srv.base}/api/nope`)).status, 404);
  assert.equal((await fetch(`${srv.base}/missing.png`)).status, 404);
  const spa = await fetch(`${srv.base}/some/app/route`);
  assert.equal(spa.status, 200);
  assert.match(await spa.text(), /StockBolo/);
  assert.match(await (await fetch(`${srv.base}/admin`)).text(), /Admin/);
  assert.equal((await fetch(`${srv.base}/owner?x=1`, { redirect: 'manual' })).headers.get('location'), '/?x=1');
});

test('byte ranges: valid ones are 206, invalid ones 416', async () => {
  const r = await fetch(`${srv.base}/demo.mp4`, { headers: { range: 'bytes=100-199' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), `bytes 100-199/${3 * 1024 * 1024}`);
  assert.equal((await r.arrayBuffer()).byteLength, 100);
  const tail = await fetch(`${srv.base}/demo.mp4`, { headers: { range: 'bytes=-10' } });
  assert.equal((await tail.arrayBuffer()).byteLength, 10);
  for (const range of ['bytes=4000-100', 'bytes=999999999-', 'bytes=-0']) {
    const bad = await fetch(`${srv.base}/demo.mp4`, { headers: { range } });
    assert.equal(bad.status, 416, range);
    assert.equal(bad.headers.get('content-range'), `bytes */${3 * 1024 * 1024}`);
  }
});

test('/api/token refuses a missing or foreign Origin', async () => {
  assert.equal((await fetch(`${srv.base}/api/token`, { method: 'POST' })).status, 403);
  assert.equal((await fetch(`${srv.base}/api/token`, { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await fetch(`${srv.base}/api/token`, { method: 'POST', headers: { origin: 'https://stockbolo-evil.a.run.app' } })).status, 403);
});

test('anonymous demo cap is per real client IP; a spoofed X-Forwarded-For prefix does not reset it', async () => {
  const real = '203.0.113.7';
  const codes = [];
  for (let i = 0; i < 5; i++) {
    // Google's front end appends the real address; anything before it is whatever the client sent.
    const r = await fetch(`${srv.base}/api/token`, { method: 'POST', headers: { origin: ORIGIN, 'x-forwarded-for': `10.9.8.${i}, ${real}` } });
    codes.push(r.status);
    if (r.ok) {
      const j = await r.json();
      assert.equal(j.session, 'demo');
      assert.match(new URL(j.url).searchParams.get('t') || '', /^\d+\.[\w-]+\.d\.[\w-]+$/);
    }
  }
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
});

test('/api/usage is admin only and the public /usage alias is gone', async () => {
  assert.equal((await fetch(`${srv.base}/api/usage`)).status, 401);
  assert.equal((await fetch(`${srv.base}/api/usage`, { headers: { authorization: 'Bearer not-a-token' } })).status, 401);
  const u = await fetch(`${srv.base}/usage`);
  assert.doesNotMatch(u.headers.get('content-type') || '', /json/);
});

test('/health reports readiness as JSON', async () => {
  const j = await (await fetch(`${srv.base}/health`)).json();
  assert.equal(j.ok, true);
  assert.equal(j.static, true);
});

test('CSP reports are accepted and logged', async () => {
  const r = await fetch(`${srv.base}/api/csp-report`, { method: 'POST', headers: { 'content-type': 'application/csp-report' }, body: JSON.stringify({ 'csp-report': { 'violated-directive': 'script-src' } }) });
  assert.equal(r.status, 204);
  await sleep(50);
  assert.match(srv.logs(), /"message":"csp report"/);
});

test('logs are JSON lines with a severity', () => {
  const lines = srv.logs().trim().split('\n').filter((l) => l.startsWith('{'));
  assert.ok(lines.length > 0);
  for (const l of lines) assert.ok(JSON.parse(l).severity);
});

test('production refuses to start without its secrets', async () => {
  await assert.rejects(startServer({ NODE_ENV: 'production', TICKET_SECRET: '', GOOGLE_CLIENT_ID: '', PLACES_KEY: '' }), /missing required config: TICKET_SECRET, GOOGLE_CLIENT_ID, PLACES_KEY/);
});

test('SIGTERM drains and exits well within 8 s', async () => {
  const s = await startServer();
  const t0 = Date.now();
  const code = await new Promise((ok) => { s.child.once('exit', ok); s.child.kill('SIGTERM'); });
  assert.equal(code, 0);
  assert.ok(Date.now() - t0 < 8000);
  assert.match(s.logs(), /shutdown done/);
});

test('no new Live sessions once the credit budget is spent', async () => {
  const s = await startServer({ CREDIT_BUDGET: '0' });
  const r = await fetch(`${s.base}/api/token`, { method: 'POST', headers: { origin: ORIGIN } });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /credit/);
  await s.stop();
});
