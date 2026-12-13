// Voice tool: find_suppliers. Real wholesalers near the café from Google Places, via our server (/api/places).
// Kept apart from the other tools so it merges cleanly; live.ts only spreads these in.
import { log } from './store';

const S = 'STRING', N = 'NUMBER', O = 'OBJECT';

export const placesDeclarations: any[] = [
  { name: 'find_suppliers',
    description: 'Find REAL new suppliers (wholesalers, mandis) near the café on Google Maps, e.g. when the cook says "paneer ka naya supplier dhoondo". Returns name, distance, rating, reviews, open now, phone. Only quote what this returns. It cannot add a supplier: tell the owner to tap "Add as supplier" in the dashboard.',
    parameters: { type: O, properties: {
      item: { type: S, description: 'what they need, e.g. paneer, sabzi, atta (optional)' },
      radius_km: { type: N, description: 'search radius in km, 1 to 15 (default 5)' } } } },
];

export const placesPrompt = 'New suppliers: call find_suppliers and quote only its results (name, distance, rating, open now). Never invent a supplier, rating or phone number. Adding one needs the owner\'s tap in the dashboard.';

export const placesTools = {
  async find_suppliers(args: { item?: string; radius_km?: number }) {
    const radius = Math.round(Math.min(15, Math.max(1, Number(args?.radius_km) || 5)) * 1000);
    try {
      const r = await fetch(`/api/places?op=search&item=${encodeURIComponent(args?.item || '')}&radius=${radius}`);
      const j = await r.json();
      if (!r.ok) { log('find_suppliers', args, false, j.error || `error ${r.status}`); return { ok: false, error: j.error || 'search failed' }; }
      const top = (j.suppliers || []).slice(0, 5);
      log('find_suppliers', args, true, top.length ? `${top.length} ${j.kind} near ${j.cafe?.label?.split(',')[0] || 'café'}: ${top.map((p: any) => p.name).slice(0, 2).join(', ')}…` : `No ${j.kind} within ${j.radiusKm} km`);
      return {
        ok: true, searched_for: j.kind, within_km: j.radiusKm, source: 'Google Maps',
        suppliers: top.map((p: any) => ({ name: p.name, distance_km: p.distanceKm, rating: p.rating, reviews: p.reviews, open_now: p.openNow, phone: p.phone || null, area: p.area })),
        note: 'Real businesses from Google Maps. Adding one as a supplier needs the owner to tap Add in the dashboard.',
      };
    } catch (e: any) {
      log('find_suppliers', args, false, 'network error');
      return { ok: false, error: String(e?.message || e) };
    }
  },
};
