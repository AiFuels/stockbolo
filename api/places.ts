// Supplier discovery with Google Places API (New). Server only: the browser never sees PLACES_KEY.
//
//   GET  ?op=search&item=paneer&radius=5000  -> real wholesalers near the café             (any role, or the demo)
//   POST ?op=locate {q}                      -> look up an address, returns {lat,lng,label} (owner)
//   POST ?op=setLocation {lat,lng,label}     -> save the café location                      (owner)
//   POST ?op=addSupplier {cacheId, placeId}  -> add a search result as a supplier           (manager+; staff can't)
//
// Signed-in callers search around their café's saved location. Callers who aren't signed in (the voice demo
// on the home page) can only search around the demo café, so nobody can use this as a free Places proxy.
//
// Cost control (free monthly caps, per SKU: Text Search Enterprise 1,000, Text Search Pro 5,000):
//  - field masks ask only for the fields we show (rating, hours and phone make a search an Enterprise call);
//  - results are cached in Firestore per café + query + radius for 24 h (placesCache/{id});
//  - each user/IP gets 10 requests a minute and 15 Google calls a day;
//  - a monthly counter (placesUsage/{YYYY-MM}) stops Google calls at 900 searches and 900 lookups,
//    safely under the free caps. Past that, searches answer from cache only;
//  - callers who aren't signed in share a sub-cap of 100 Google searches a month, and can only search
//    for the fixed kinds below (no free text), so the cache answers most of them.
import { createHash } from 'node:crypto';
import { FieldValue, type Firestore } from '@google-cloud/firestore';
import type { OrgDoc, SupplierDoc } from '../shared/api-types';
import { can } from '../shared/roles';
import { DEMO_CAFE as DEMO } from '../shared/seed';
import { straightKm } from '../src/domain/geo';
import { body, clientIp, context, fail, fs, HttpError, logLine, sender, whoIs, type Ctx, type Req, type Res, type Who } from './_lib/accounts.js';

export const DEMO_CAFE = { lat: (DEMO.location as { lat: number }).lat, lng: (DEMO.location as { lng: number }).lng, label: DEMO.label };
const TTL = 24 * 3600_000;
const MONTHLY_CAP = { search: 900, locate: 900 };
const ANON_MONTHLY_CAP = 100;
const DAILY_PER_USER = 15;
const SEARCH_MASK = ['id', 'displayName', 'formattedAddress', 'shortFormattedAddress', 'location', 'rating', 'userRatingCount',
  'currentOpeningHours.openNow', 'regularOpeningHours.weekdayDescriptions', 'nationalPhoneNumber', 'internationalPhoneNumber', 'googleMapsUri', 'businessStatus']
  .map((f) => 'places.' + f).join(',');
const LOCATE_MASK = 'places.displayName,places.formattedAddress,places.location';

// What to search for, by kind of item. Indian wholesale markets go by these names on Maps.
const KINDS: [RegExp, string][] = [
  [/paneer|doodh|dudh|milk|dahi|curd|yog|butter|makhan|ghee|ghi|cream|malai|cheese|khoya|dairy/i, 'dairy wholesaler'],
  [/tamatar|tomato|pyaaz|pyaz|onion|kanda|aloo|alu|potato|batata|adrak|ginger|mirch|chill|lahsun|garlic|dhaniya|coriander|palak|sabzi|sabji|vegetable|bhaji/i, 'sabzi mandi wholesale vegetables'],
  [/fruit|phal|kela|banana|apple|seb|mango|aam|nimbu|lemon/i, 'fruit wholesale market'],
  [/chicken|murgi|mutton|meat|gosht|fish|machli|egg|anda/i, 'chicken and egg wholesaler'],
  [/masala|spice|haldi|turmeric|jeera|cumin|garam|elaichi|mirchi powder/i, 'masala wholesale'],
  [/atta|maida|besan|sooji|rava|chawal|rice|basmati|dal|daal|cheeni|chini|sugar|shakkar|oil|tel|salt|namak|kirana|grocery|grain/i, 'kirana wholesale grocery'],
  [/bread|pav|bun|bakery/i, 'bakery wholesale'],
  [/packag|parcel|container|box|carry bag|tissue|napkin/i, 'food packaging wholesale'],
  [/gas|cylinder|lpg/i, 'commercial LPG gas agency'],
];
/** The Places text query for an item. freeText=false (anonymous callers) allows only the fixed kinds. */
export function queryFor(item?: string, freeText = true): { query: string; kind: string } {
  const it = String(item || '').trim();
  for (const [re, q] of KINDS) if (re.test(it)) return { query: q, kind: q };
  return it && freeText ? { query: `${it.slice(0, 40)} wholesaler`, kind: 'wholesaler' } : { query: 'restaurant supplies wholesaler', kind: 'restaurant supplies' };
}

export const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => straightKm(a, b);
const clampRadius = (v: unknown) => Math.round(Math.min(15000, Math.max(1000, Number(v) || 5000)) / 1000) * 1000;
const validLatLng = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

// ---------- limits ----------
const burst = new Map<string, number[]>();
let pruned = 0;
function bursting(who: string) {
  const now = Date.now();
  // Forget callers idle for a minute, at most once a minute, so the map cannot grow without bound.
  if (now - pruned > 60_000) { pruned = now; for (const [k, v] of burst) if (!v.some((t) => now - t < 60_000)) burst.delete(k); }
  const r = (burst.get(who) || []).filter((t) => now - t < 60_000); r.push(now); burst.set(who, r);
  return r.length > 10;
}
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);
// Reserves one Google call against the monthly and per-user daily caps. Returns an error message when over.
async function reserve(db: Firestore, kind: 'search' | 'locate', who: string, anonymous = false): Promise<string | null> {
  const mRef = db.collection('placesUsage').doc(month());
  const uRef = db.collection('placesUsage').doc(month()).collection('users').doc(`${day()}_${who.replace(/\//g, '_').slice(0, 120)}`);
  return db.runTransaction(async (tx) => {
    const [m, u] = await Promise.all([tx.get(mRef), tx.get(uRef)]);
    if ((m.get(kind) || 0) >= MONTHLY_CAP[kind]) return 'Supplier search has used this month’s free quota. Try again next month.';
    if ((u.get('calls') || 0) >= DAILY_PER_USER) return 'You have searched a lot today. Try again tomorrow.';
    if (anonymous && (m.get('anonSearch') || 0) >= ANON_MONTHLY_CAP) return 'The demo has used this month’s searches. Sign in to search near your own café.';
    tx.set(mRef, { [kind]: FieldValue.increment(1), ...(anonymous ? { anonSearch: FieldValue.increment(1) } : {}), updatedAt: Date.now() }, { merge: true });
    tx.set(uRef, { calls: FieldValue.increment(1), who }, { merge: true });
    return null;
  });
}

// ---------- Google ----------
type GooglePlace = {
  id: string; displayName?: { text?: string }; formattedAddress?: string; shortFormattedAddress?: string;
  location?: { latitude: number; longitude: number }; rating?: number; userRatingCount?: number;
  currentOpeningHours?: { openNow?: boolean }; regularOpeningHours?: { weekdayDescriptions?: string[] };
  nationalPhoneNumber?: string; internationalPhoneNumber?: string; googleMapsUri?: string; businessStatus?: string;
};
async function google(body: object, mask: string): Promise<GooglePlace[]> {
  const key = process.env.PLACES_KEY;
  if (!key) throw new HttpError(503, 'Supplier search is not set up on this server');
  const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST', headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': mask }, body: JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as { places?: GooglePlace[]; error?: { message?: string } };
  if (!r.ok) { logLine('ERROR', `Places ${r.status}: ${j?.error?.message || ''}`); throw new HttpError(502, 'Google Maps search failed. Try again.'); }
  return j.places || [];
}
// A box around the café, so results stay inside the radius (Text Search restricts by rectangle only).
function box(c: { lat: number; lng: number }, radiusM: number) {
  const dLat = radiusM / 111_320, dLng = radiusM / (111_320 * Math.cos(c.lat * Math.PI / 180));
  return { rectangle: { low: { latitude: c.lat - dLat, longitude: c.lng - dLng }, high: { latitude: c.lat + dLat, longitude: c.lng + dLng } } };
}

export type Place = {
  placeId: string; name: string; address: string; area: string; lat: number; lng: number; distanceKm: number;
  rating: number | null; reviews: number; openNow: boolean | null; hours: string[]; phone: string; mapsUrl: string;
};
function shape(p: GooglePlace, cafe: { lat: number; lng: number }): Place {
  const loc = { lat: p.location?.latitude ?? Number.NaN, lng: p.location?.longitude ?? Number.NaN };
  return {
    placeId: p.id, name: p.displayName?.text || 'Unnamed', address: p.formattedAddress || '', area: p.shortFormattedAddress || p.formattedAddress || '',
    lat: loc.lat, lng: loc.lng, distanceKm: distanceKm(cafe, loc),
    rating: typeof p.rating === 'number' ? p.rating : null, reviews: p.userRatingCount || 0,
    openNow: typeof p.currentOpeningHours?.openNow === 'boolean' ? p.currentOpeningHours.openNow : null,
    hours: p.regularOpeningHours?.weekdayDescriptions || [], phone: p.nationalPhoneNumber || p.internationalPhoneNumber || '',
    mapsUrl: p.googleMapsUri || `https://www.google.com/maps/place/?q=place_id:${p.id}`,
  };
}

// ---------- caller ----------
const atLeast = (c: Ctx, r: 'staff' | 'manager' | 'owner') => can(c.role, r);

export default async function handler(req: Req, res: Res) {
  const me = await whoIs(req);
  return handle(me, clientIp(req), req, res);
}

// Everything after the Google sign-in check. Exported so tests can drive it with test identities.
export async function handle(me: Who | null, ip: string, req: Req, res: Res, db: Firestore = fs()) {
  const send = sender(res);
  const url = new URL(req.url || '/', 'http://x');
  const op = url.searchParams.get('op') || 'search';
  try {
    const c = await context(db, me, ip);
    if (bursting(c.who)) return send(429, { error: 'Too many searches, wait a minute' });

    if (op === 'search') {
      // The café: its saved location when signed in; the demo café otherwise.
      let cafe: { lat: number; lng: number; label?: string } = DEMO_CAFE, scope = 'demo';
      if (me) {
        if (!c.orgId) return send(403, { error: 'Join or create a café first' });
        if (!c.org?.location) return send(409, { error: 'Set your café location first', code: 'no_location' });
        cafe = c.org.location; scope = c.orgId;
      }
      const radius = clampRadius(url.searchParams.get('radius'));
      const { query, kind } = queryFor(url.searchParams.get('item') || '', !!me);
      const cacheId = createHash('sha1').update([scope, cafe.lat.toFixed(4), cafe.lng.toFixed(4), query, radius].join('|')).digest('hex').slice(0, 24);
      const ref = db.collection('placesCache').doc(cacheId);
      const hit = (await ref.get()).data();
      const out = (d: { fetchedAt: number; places: Place[] }, cached: boolean) => send(200, { ok: true, cached, cacheId, query, kind, radiusKm: radius / 1000, cafe: { label: cafe.label, lat: cafe.lat, lng: cafe.lng }, fetchedAt: d.fetchedAt, suppliers: d.places });
      if (hit && Date.now() - hit.fetchedAt < TTL) return out(hit as { fetchedAt: number; places: Place[] }, true);
      const over = await reserve(db, 'search', c.who, !me);
      if (over) return hit ? out(hit as { fetchedAt: number; places: Place[] }, true) : send(429, { error: over });
      const raw = await google({ textQuery: query, pageSize: 8, locationRestriction: box(cafe, radius), languageCode: 'en', regionCode: 'IN' }, SEARCH_MASK);
      const places = raw.filter((p) => p.businessStatus !== 'CLOSED_PERMANENTLY').map((p) => shape(p, cafe))
        .filter((p: Place) => Number.isFinite(p.lat) && p.distanceKm <= radius / 1000 * 1.05)
        .sort((a: Place, b: Place) => a.distanceKm - b.distanceKm);
      const doc = { scope, query, radius, places, fetchedAt: Date.now() };
      await ref.set(doc);
      return out(doc, false);
    }

    if (!me) return send(401, { error: 'Sign in with Google first' });
    if (!c.orgId) return send(403, { error: 'Join or create a café first' });
    const raw = req.method === 'POST' ? await body(req) : {};
    const b = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const orgRef = db.collection('orgs').doc(c.orgId);
    const rev = () => Math.max(Date.now(), ((c.org as OrgDoc | null)?.rev || 0) + 1);

    if (op === 'locate') {
      if (!atLeast(c, 'owner')) return send(403, { error: 'Only an owner can set the café location' });
      const q = String(b.q || '').trim().slice(0, 120);
      if (q.length < 3) return send(400, { error: 'Type an address or area' });
      const over = await reserve(db, 'locate', c.who);
      if (over) return send(429, { error: over });
      const [p] = await google({ textQuery: q, pageSize: 1, regionCode: 'IN' }, LOCATE_MASK);
      if (!p?.location) return send(404, { error: 'Could not find that place' });
      return send(200, { ok: true, lat: p.location.latitude, lng: p.location.longitude, label: [p.displayName?.text, p.formattedAddress].filter(Boolean).join(', ').slice(0, 160) });
    }

    if (op === 'setLocation') {
      if (!atLeast(c, 'owner')) return send(403, { error: 'Only an owner can set the café location' });
      const lat = Number(b.lat), lng = Number(b.lng);
      if (!validLatLng(lat, lng)) return send(400, { error: 'Bad location' });
      const location = { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, label: String(b.label || '').slice(0, 160), setBy: me.email, setAt: Date.now() };
      await orgRef.update({ location, rev: rev() });
      return send(200, { ok: true, location });
    }

    if (op === 'addSupplier') {
      if (!atLeast(c, 'manager')) return send(403, { error: 'Only an owner or manager can add suppliers' });
      // The supplier comes from our own cached search for this café, never from what the browser sends.
      const cache = (await db.collection('placesCache').doc(String(b.cacheId || '').replace(/\//g, '')).get()).data();
      const p: Place | undefined = cache?.scope === c.orgId ? (cache.places as Place[]).find((x) => x.placeId === b.placeId) : undefined;
      if (!p) return send(404, { error: 'That search result has expired. Search again.' });
      const id = 'gp_' + p.placeId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
      const ref = orgRef.collection('suppliers').doc(id);
      if ((await ref.get()).exists) return send(409, { error: `${p.name} is already a supplier` });
      // No prices or delivery record yet: those come from the café's own orders, never made up.
      const doc: SupplierDoc = {
        name: p.name, owner: p.name, area: p.area, address: p.address, phone: p.phone, lat: p.lat, lng: p.lng, distanceKm: p.distanceKm,
        rating: p.rating, reviews: p.reviews, hours: p.hours, mapsUrl: p.mapsUrl, placeId: p.placeId,
        source: 'google_places', onTime: null, deliveries: 0, prices: {}, recent: [], outToday: [], addedBy: me.email, addedAt: Date.now(),
      };
      await ref.set(doc);
      await orgRef.update({ rev: rev() });
      return send(200, { ok: true, supplier: { id, ...doc } });
    }
    return send(400, { error: 'Unknown op' });
  } catch (e) {
    return fail(send, e, 'places', req);
  }
}
