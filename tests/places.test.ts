// Supplier discovery (/api/places) against the real Firestore and Places API (New), with throwaway test users.
// Run: npm run test:places
//   needs GCP_SA_JSON (e.g. "$(personal-secret /gemini AIFUELS_LABS_SA_JSON)") and PLACES_KEY ("$(personal-secret /stockbolo PLACES_KEY)").
// Makes at most 3 Google calls (demo search, café search, address lookup); the rest are cache hits.
import { handle } from '../api/places';
import { fs } from '../api/_lib/accounts';

const run = Date.now().toString(36);
const who = (n: string) => ({ email: `${n}.${run}@test.stockbolo.invalid`, name: `Test ${n}`, picture: '', sub: n });
const O = who('owner'), M = who('manager'), S = who('staff'), X = who('outsider');
const db = fs();
let failed = 0, passed = 0;

async function call(u: ReturnType<typeof who> | null, op: string, body?: any, qs = '') {
  let out = '';
  const res: any = { statusCode: 200, setHeader() {}, end(s: string) { out = s; } };
  await handle(u, '203.0.113.' + (u ? 1 : 9), { url: `/api/places?op=${op}${qs}`, method: body ? 'POST' : 'GET', headers: {}, body: body || {} }, res, db);
  return { status: res.statusCode as number, ...JSON.parse(out || '{}') };
}
function expect(label: string, ok: boolean, extra: any = '') {
  if (ok) { passed++; console.log(`  ok    ${label}`); } else { failed++; console.log(`  FAIL  ${label}`, extra); }
}

const orgId = `test-${run}`;
const orgRef = db.collection('orgs').doc(orgId);
try {
  console.log('Setup: a café with an owner, a manager and a staff member');
  await orgRef.set({ name: `Places Test ${run}`, ownerEmail: O.email, createdAt: Date.now() });
  for (const [u, role] of [[O, 'owner'], [M, 'manager'], [S, 'staff']] as const) {
    await orgRef.collection('members').doc(u.email).set({ email: u.email, role });
    await db.collection('users').doc(u.email).set({ email: u.email, orgId, orgs: { [orgId]: 'x' } });
  }

  console.log('Demo (not signed in): searches around the demo café only');
  const d1 = await call(null, 'search', undefined, '&item=paneer&radius=5000');
  expect(`demo search returns real dairies (${d1.suppliers?.length}, cached=${d1.cached})`, d1.status === 200 && d1.suppliers?.length > 0, d1);
  if (d1.suppliers?.[0]) console.log('        e.g.', d1.suppliers.slice(0, 3).map((p: any) => `${p.name} · ${p.distanceKm} km · ${p.rating ?? '-'}★ (${p.reviews}) · ${p.openNow ? 'open' : 'closed'} · ${p.phone || 'no phone'}`).join('\n             '));
  const d2 = await call(null, 'search', undefined, '&item=doodh&radius=5000');
  expect('second demo search (doodh → same dairy query) is a cache hit', d2.status === 200 && d2.cached === true, d2.cached);
  const dAdd = await call(null, 'addSupplier', { cacheId: d1.cacheId, placeId: d1.suppliers?.[0]?.placeId });
  expect('demo cannot add suppliers', dAdd.status === 401, dAdd.status);

  console.log('Café location');
  const noLoc = await call(O, 'search', undefined, '&item=paneer');
  expect('search before a location is set asks for it (409 no_location)', noLoc.status === 409 && noLoc.code === 'no_location', noLoc);
  expect('staff cannot look up an address', (await call(S, 'locate', { q: 'Camp, Pune' })).status === 403);
  const loc = await call(O, 'locate', { q: 'Camp, Pune' });
  expect(`owner looks up "Camp, Pune" → ${loc.label} (${loc.lat?.toFixed?.(4)}, ${loc.lng?.toFixed?.(4)})`, loc.status === 200 && Math.abs(loc.lat - 18.51) < 0.05, loc);
  expect('manager cannot set the location', (await call(M, 'setLocation', loc)).status === 403);
  expect('owner sets the location', (await call(O, 'setLocation', loc)).status === 200);

  console.log('Search around the café');
  const s1 = await call(S, 'search', undefined, '&item=paneer&radius=5000');
  expect(`staff can search: ${s1.suppliers?.length} ${s1.kind} near Camp (cached=${s1.cached})`, s1.status === 200 && s1.suppliers?.length > 0 && s1.cached === false, s1);
  expect('all results inside 5 km', (s1.suppliers || []).every((p: any) => p.distanceKm <= 5.25), s1.suppliers?.map((p: any) => p.distanceKm));
  const s2 = await call(O, 'search', undefined, '&item=dahi&radius=5000');
  expect('second café search is a cache hit', s2.status === 200 && s2.cached === true && s2.cacheId === s1.cacheId);
  const pick = s1.suppliers[0];

  console.log('Adding a supplier (Firestore, role checks)');
  expect('staff cannot add a supplier', (await call(S, 'addSupplier', { cacheId: s1.cacheId, placeId: pick.placeId })).status === 403);
  expect('outsider (no café) cannot add', (await call(X, 'addSupplier', { cacheId: s1.cacheId, placeId: pick.placeId })).status === 403);
  expect('a result from another café’s search is refused', (await call(M, 'addSupplier', { cacheId: d1.cacheId, placeId: d1.suppliers[0].placeId })).status === 404);
  expect('a made-up place is refused', (await call(M, 'addSupplier', { cacheId: s1.cacheId, placeId: 'fake' })).status === 404);
  const add = await call(M, 'addSupplier', { cacheId: s1.cacheId, placeId: pick.placeId });
  expect(`manager adds ${pick.name}`, add.status === 200, add);
  const doc = (await orgRef.collection('suppliers').doc(add.supplier?.id || 'x').get()).data();
  expect('supplier is in Firestore with Google data and who added it', !!doc && doc.source === 'google_places' && doc.addedBy === M.email && doc.placeId === pick.placeId, doc);
  expect('adding it twice is refused', (await call(O, 'addSupplier', { cacheId: s1.cacheId, placeId: pick.placeId })).status === 409);
} finally {
  console.log('Cleanup');
  const docs = (await Promise.all(['members', 'suppliers'].map((c) => orgRef.collection(c).get()))).flatMap((s) => s.docs);
  const cache = (await db.collection('placesCache').where('scope', '==', orgId).get()).docs;
  for (const d of [...docs, ...cache]) await d.ref.delete();
  await orgRef.delete();
  for (const u of [O, M, S, X]) await db.collection('users').doc(u.email).delete();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
