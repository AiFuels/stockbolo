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
//    safely under the free caps. Past that, searches answer from cache only.
import { createHash } from 'node:crypto';
import { FieldValue, type Firestore } from '@google-cloud/firestore';
import { fs, whoIs, body, sender, type Who } from './_lib/accounts.js';

export const DEMO_CAFE = { lat: 18.5362, lng: 73.8940, label: 'Kesar Café, Koregaon Park, Pune' };
const TTL = 24 * 3600_000;
const MONTHLY_CAP = { search: 900, locate: 900 };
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
export function queryFor(item?: string): { query: string; kind: string } {
  const it = String(item || '').trim();
  for (const [re, q] of KINDS) if (re.test(it)) return { query: q, kind: q };
  return it ? { query: `${it.slice(0, 40)} wholesaler`, kind: 'wholesaler' } : { query: 'restaurant supplies wholesaler', kind: 'restaurant supplies' };
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
}
const clampRadius = (v: any) => Math.round(Math.min(15000, Math.max(1000, Number(v) || 5000)) / 1000) * 1000;
const validLatLng = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

// ---------- limits ----------
const burst = new Map<string, number[]>();
function bursting(who: string) {
  const now = Date.now(); const r = (burst.get(who) || []).filter((t) => now - t < 60_000); r.push(now); burst.set(who, r);
  return r.length > 10;
}
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);
// Reserves one Google call against the monthly and per-user daily caps. Returns an error message when over.
async function reserve(db: Firestore, kind: 'search' | 'locate', who: string): Promise<string | null> {
  const mRef = db.collection('placesUsage').doc(month());
  const uRef = db.collection('placesUsage').doc(month()).collection('users').doc(`${day()}_${who.replace(/\//g, '_').slice(0, 120)}`);
  return db.runTransaction(async (tx) => {
    const [m, u] = await Promise.all([tx.get(mRef), tx.get(uRef)]);
    if ((m.get(kind) || 0) >= MONTHLY_CAP[kind]) return 'Supplier search has used this month’s free quota. Try again next month.';
    if ((u.get('calls') || 0) >= DAILY_PER_USER) return 'You have searched a lot today. Try again tomorrow.';
    tx.set(mRef, { [kind]: FieldValue.increment(1), updatedAt: Date.now() }, { merge: true });
    tx.set(uRef, { calls: FieldValue.increment(1), who }, { merge: true });
    return null;
  });
}

// ---------- Google ----------
async function google(body: any, mask: string) {
  const key = process.env.PLACES_KEY;
  if (!key) throw Object.assign(new Error('PLACES_KEY is not set on the server'), { code: 500 });
  const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST', headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': mask }, body: JSON.stringify(body),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error('Places: ' + (j?.error?.message || r.status)), { code: 502 });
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
function shape(p: any, cafe: { lat: number; lng: number }): Place {
  const loc = { lat: p.location?.latitude, lng: p.location?.longitude };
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
type Ctx = { me: Who | null; orgId: string | null; role: 'owner' | 'manager' | 'staff' | null; org: any; who: string };
async function context(db: Firestore, me: Who | null, ip: string): Promise<Ctx> {
  if (!me) return { me, orgId: null, role: null, org: null, who: 'ip:' + ip };
  const orgId = (await db.collection('users').doc(me.email).get()).get('orgId') || null;
  if (!orgId) return { me, orgId: null, role: null, org: null, who: me.email };
  const orgRef = db.collection('orgs').doc(orgId);
  const [o, m] = await Promise.all([orgRef.get(), orgRef.collection('members').doc(me.email).get()]);
  const org = o.data() || null;
  const role = org && m.exists ? m.get('role') : org && org.ownerEmail === me.email ? 'owner' : null;
  return { me, orgId: role ? orgId : null, role, org: role ? org : null, who: me.email };
}
const RANK = { staff: 1, manager: 2, owner: 3 } as const;
const atLeast = (c: Ctx, r: keyof typeof RANK) => !!c.role && RANK[c.role] >= RANK[r];

export default async function handler(req: any, res: any) {
  const me = await whoIs(req);
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0].trim();
  return handle(me, ip, req, res);
}

// Everything after the Google sign-in check. Exported so tests can drive it with test identities.
export async function handle(me: Who | null, ip: string, req: any, res: any, db: Firestore = fs()) {
  const send = sender(res);
  const url = new URL(req.url, 'http://x');
  const op = url.searchParams.get('op') || 'search';
  try {
    const c = await context(db, me, ip);
    if (bursting(c.who)) return send(429, { error: 'Too many searches, wait a minute' });

    if (op === 'search') {
      // The café: its saved location when signed in; the demo café otherwise.
      let cafe = DEMO_CAFE, scope = 'demo';
      if (me) {
        if (!c.orgId) return send(403, { error: 'Join or create a café first' });
        if (!c.org?.location) return send(409, { error: 'Set your café location first', code: 'no_location' });
        cafe = c.org.location; scope = c.orgId;
      }
      const radius = clampRadius(url.searchParams.get('radius'));
      const { query, kind } = queryFor(url.searchParams.get('item') || '');
      const cacheId = createHash('sha1').update([scope, cafe.lat.toFixed(4), cafe.lng.toFixed(4), query, radius].join('|')).digest('hex').slice(0, 24);
      const ref = db.collection('placesCache').doc(cacheId);
      const hit = (await ref.get()).data();
      const out = (d: any, cached: boolean) => send(200, { ok: true, cached, cacheId, query, kind, radiusKm: radius / 1000, cafe: { label: cafe.label, lat: cafe.lat, lng: cafe.lng }, fetchedAt: d.fetchedAt, suppliers: d.places });
      if (hit && Date.now() - hit.fetchedAt < TTL) return out(hit, true);
      const over = await reserve(db, 'search', c.who);
      if (over) return hit ? out(hit, true) : send(429, { error: over });
      const raw = await google({ textQuery: query, pageSize: 8, locationRestriction: box(cafe, radius), languageCode: 'en', regionCode: 'IN' }, SEARCH_MASK);
      const places = raw.filter((p: any) => p.businessStatus !== 'CLOSED_PERMANENTLY').map((p: any) => shape(p, cafe))
        .filter((p: Place) => Number.isFinite(p.lat) && p.distanceKm <= radius / 1000 * 1.05)
        .sort((a: Place, b: Place) => a.distanceKm - b.distanceKm);
      const doc = { scope, query, radius, places, fetchedAt: Date.now() };
      await ref.set(doc);
      return out(doc, false);
    }

    if (!me) return send(401, { error: 'Sign in with Google first' });
    if (!c.orgId) return send(403, { error: 'Join or create a café first' });
    const b = req.method === 'POST' ? await body(req) : {};
    const orgRef = db.collection('orgs').doc(c.orgId);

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
      await orgRef.update({ location });
      return send(200, { ok: true, location });
    }

    if (op === 'addSupplier') {
      if (!atLeast(c, 'manager')) return send(403, { error: 'Only an owner or manager can add suppliers' });
      // The supplier comes from our own cached search for this café, never from what the browser sends.
      const cache = (await db.collection('placesCache').doc(String(b.cacheId || '').replace(/\//g, '')).get()).data();
      const p: Place | undefined = cache?.scope === c.orgId ? cache.places.find((x: Place) => x.placeId === b.placeId) : undefined;
      if (!p) return send(404, { error: 'That search result has expired. Search again.' });
      const id = 'gp_' + p.placeId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
      const ref = orgRef.collection('suppliers').doc(id);
      if ((await ref.get()).exists) return send(409, { error: `${p.name} is already a supplier` });
      const doc = {
        name: p.name, area: p.area, address: p.address, phone: p.phone, lat: p.lat, lng: p.lng, distanceKm: p.distanceKm,
        rating: p.rating, reviews: p.reviews, hours: p.hours, mapsUrl: p.mapsUrl, placeId: p.placeId,
        source: 'google_places', onTime: null, deliveries: 0, priceNote: '', addedBy: me.email, addedAt: Date.now(),
      };
      await ref.set(doc);
      return send(200, { ok: true, supplier: { id, ...doc } });
    }
    return send(400, { error: 'Unknown op' });
  } catch (e: any) {
    console.error('places', e);
    return send(e?.code || 500, { error: e?.code ? e.message : 'server error' });
  }
}
