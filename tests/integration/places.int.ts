// Supplier discovery (/api/places): role checks, caching and adding a supplier, through the real handler.
// Runs against the Firestore emulator: npm run test:int:emu   (see tests/integration/harness.ts)
//
// Google is replayed from tests/integration/fixtures/places/*.json, so the run is free and needs no key.
// PLACES_LIVE=1 (with PLACES_KEY) calls the real Places API instead: at most 3 billed calls. npm run test:places:live
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { check, exchange, run, status, who, type Who } from './harness';
import { handle } from '../../api/places';
import { fs } from '../../api/_lib/accounts';

const LIVE = process.env.PLACES_LIVE === '1';
const O = who('owner'), M = who('manager'), S = who('staff'), X = who('outsider');
const db = fs();
const orgId = `test-${run}`;
const orgRef = db.collection('orgs').doc(orgId);

// ---------- Google, replayed ----------
type Fixture = { request: { textQuery: string; center?: { lat: number; lng: number } }; response: { places: any[] } };
const fixtures: Fixture[] = readdirSync(new URL('./fixtures/places/', import.meta.url))
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(new URL(`./fixtures/places/${f}`, import.meta.url), 'utf8')));
const googleCalls: any[] = [];
const realFetch = globalThis.fetch;

function replay(body: any): Fixture | undefined {
  const r = body.locationRestriction?.rectangle;
  const centre = r && { lat: (r.low.latitude + r.high.latitude) / 2, lng: (r.low.longitude + r.high.longitude) / 2 };
  const near = (f: Fixture) => !centre || !f.request.center
    || Math.abs(f.request.center.lat - centre.lat) < 0.005 && Math.abs(f.request.center.lng - centre.lng) < 0.005;
  return fixtures.find((f) => f.request.textQuery === body.textQuery && !!f.request.center === !!centre && near(f));
}

before(() => {
  if (LIVE) { assert.ok(process.env.PLACES_KEY, 'PLACES_LIVE=1 needs PLACES_KEY'); return; }
  process.env.PLACES_KEY = 'fixture-key';
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    if (!url.startsWith('https://places.googleapis.com/')) return realFetch(input, init);
    const body = JSON.parse(init.body);
    googleCalls.push({ body, mask: init.headers['X-Goog-FieldMask'] });
    const f = replay(body);
    if (!f) return new Response(JSON.stringify({ error: { message: `no fixture for ${JSON.stringify(body)}` } }), { status: 400 });
    return new Response(JSON.stringify(f.response), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  const cache = (await db.collection('placesCache').where('scope', 'in', [orgId, 'demo']).get()).docs;
  await Promise.all(cache.map((d) => d.ref.delete()));
  await db.recursiveDelete(orgRef);
  for (const u of [O, M, S, X]) await db.collection('users').doc(u.email).delete();
});

async function call(u: Who | null, op: string, body?: any, qs = '') {
  const x = exchange(`/api/places?op=${op}${qs}`, body);
  await handle(u, `203.0.113.${u ? 1 : 9}`, x.req, x.res, db);
  return x.result();
}

let demo: any, near: any;

test('setup: a café with an owner, a manager and a staff member', async () => {
  await orgRef.set({ name: `Places Test ${run}`, ownerEmail: O.email, createdAt: Date.now() });
  for (const [u, role] of [[O, 'owner'], [M, 'manager'], [S, 'staff']] as const) {
    await orgRef.collection('members').doc(u.email).set({ email: u.email, role });
    await db.collection('users').doc(u.email).set({ email: u.email, orgId, orgs: { [orgId]: 'x' } });
  }
});

test('demo (not signed in): searches around the demo café only', async (t) => {
  demo = await call(null, 'search', undefined, '&item=paneer&radius=5000');
  await check(t, 'demo search returns dairies', () => { assert.equal(demo.status, 200, demo.error); assert.ok(demo.suppliers?.length > 0); });
  if (!LIVE) {
    await check(t, 'permanently closed and out-of-radius places are dropped, nearest first', () => {
      assert.deepEqual(demo.suppliers.map((p: any) => p.name), ['Fixture Dairy Koregaon', 'Fixture Milk Centre']);
    });
    await check(t, 'a search asks Google for the shown fields only', () => assert.match(googleCalls[0].mask, /places\.nationalPhoneNumber/));
  }
  const again = await call(null, 'search', undefined, '&item=doodh&radius=5000');
  await check(t, 'second demo search (doodh → same dairy query) is a cache hit', () => assert.equal(again.cached, true));
  await status(t, 'demo cannot add suppliers', await call(null, 'addSupplier', { cacheId: demo.cacheId, placeId: demo.suppliers?.[0]?.placeId }), 401);
});

test('café location', async (t) => {
  const noLoc = await call(O, 'search', undefined, '&item=paneer');
  await check(t, 'search before a location is set asks for it (409 no_location)', () => { assert.equal(noLoc.status, 409); assert.equal(noLoc.code, 'no_location'); });
  await status(t, 'staff cannot look up an address', await call(S, 'locate', { q: 'Camp, Pune' }), 403);
  const loc = await call(O, 'locate', { q: 'Camp, Pune' });
  await check(t, 'owner looks up "Camp, Pune"', () => { assert.equal(loc.status, 200, loc.error); assert.ok(Math.abs(loc.lat - 18.51) < 0.05, String(loc.lat)); });
  await status(t, 'manager cannot set the location', await call(M, 'setLocation', loc), 403);
  await status(t, 'owner sets the location', await call(O, 'setLocation', loc), 200);
});

test('search around the café', async (t) => {
  near = await call(S, 'search', undefined, '&item=paneer&radius=5000');
  await check(t, 'staff can search, results are fresh', () => { assert.equal(near.status, 200, near.error); assert.ok(near.suppliers?.length > 0); assert.equal(near.cached, false); });
  await check(t, 'all results inside 5 km', () => assert.ok(near.suppliers.every((p: any) => p.distanceKm <= 5.25)));
  const again = await call(O, 'search', undefined, '&item=dahi&radius=5000');
  await check(t, 'second café search is a cache hit', () => { assert.equal(again.cached, true); assert.equal(again.cacheId, near.cacheId); });
});

test('adding a supplier (Firestore, role checks)', async (t) => {
  const pick = near.suppliers[0];
  await status(t, 'staff cannot add a supplier', await call(S, 'addSupplier', { cacheId: near.cacheId, placeId: pick.placeId }), 403);
  await status(t, 'outsider (no café) cannot add', await call(X, 'addSupplier', { cacheId: near.cacheId, placeId: pick.placeId }), 403);
  await status(t, 'a result from another café’s search is refused', await call(M, 'addSupplier', { cacheId: demo.cacheId, placeId: demo.suppliers[0].placeId }), 404);
  await status(t, 'a made-up place is refused', await call(M, 'addSupplier', { cacheId: near.cacheId, placeId: 'fake' }), 404);
  const add = await call(M, 'addSupplier', { cacheId: near.cacheId, placeId: pick.placeId });
  await status(t, `manager adds ${pick.name}`, add, 200);
  const doc = (await orgRef.collection('suppliers').doc(add.supplier?.id || 'x').get()).data();
  await check(t, 'supplier is in Firestore with Google data and who added it', () => {
    assert.equal(doc?.source, 'google_places'); assert.equal(doc?.addedBy, M.email); assert.equal(doc?.placeId, pick.placeId);
  });
  await status(t, 'adding it twice is refused', await call(O, 'addSupplier', { cacheId: near.cacheId, placeId: pick.placeId }), 409);
});

test('Google is called at most 3 times (the rest are cache hits)', { skip: LIVE }, () => {
  assert.ok(googleCalls.length <= 3, `${googleCalls.length} calls`);
});
