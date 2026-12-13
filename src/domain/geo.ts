// Distances from the café. Pure functions: the café comes in as an argument, never from a module constant.
import type { CafeContext, LatLng } from './types';

const R = 6371, RAD = Math.PI / 180;
const valid = (p: Partial<LatLng> | null | undefined): p is LatLng =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/** Great-circle distance in km, one decimal. NaN when either point is unknown. */
export function straightKm(a: Partial<LatLng> | null | undefined, b: Partial<LatLng> | null | undefined): number {
  if (!valid(a) || !valid(b)) return Number.NaN;
  const dLat = (b.lat - a.lat) * RAD, dLng = (b.lng - a.lng) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
}

// Road distance ≈ 1.35 × straight line; city delivery ≈ 20 km/h + 20 min loading.
/** Road distance from the café to a supplier in km, or NaN when either location is unknown. */
export function distanceKm(s: Partial<LatLng>, cafe: CafeContext): number {
  const km = straightKm(cafe.location, s);
  return Number.isFinite(km) ? Math.round(km * 1.35 * 10) / 10 : Number.NaN;
}

/** Expected delivery time in minutes, or NaN when the distance is unknown. */
export const etaMin = (s: Partial<LatLng>, cafe: CafeContext): number => Math.round(20 + (distanceKm(s, cafe) / 20) * 60);
