// Supplier scorecards: punctuality, price, speed and availability. Pure: state and café come in as arguments.
import { distanceKm, etaMin } from './geo';
import type { CafeContext, Item, State, Supplier } from './types';

export const WEIGHTS = { onTime: 0.4, price: 0.3, speed: 0.15, availability: 0.15 };
export const WEIGHTS_TEXT = 'score = 40% on-time record + 30% price + 15% delivery speed + 15% availability today, scaled by the share of items they can supply';
/** On-time share assumed for a supplier with no delivery record at all, so a new supplier is neither best nor worst. */
export const UNKNOWN_ON_TIME = 0.5;
const DAY = 864e5;

/** Share of the last 10 deliveries that were on time (falls back to the lifetime figure, then to UNKNOWN_ON_TIME). */
export function onTimeRate(s: Supplier): number {
  const last = s.history.slice(-10);
  if (last.length) return last.filter((h) => h.onTime).length / last.length;
  return s.stats && s.stats.deliveries > 0 && Number.isFinite(s.stats.onTime) ? s.stats.onTime : UNKNOWN_ON_TIME;
}
export const lateThisMonth = (s: Supplier, now = Date.now()) =>
  s.history.filter((h) => !h.onTime && now - Date.parse(h.date) < 28 * DAY).length;
export const isLow = (i: Item) => i.qty <= i.reorder;

/** Average minutes of the last 10 deliveries; with no record, the travel estimate (60 when even that is unknown). */
export function avgMins(s: Supplier, cafe: CafeContext): number {
  const last = s.history.slice(-10);
  if (last.length) return Math.round(last.reduce((a, h) => a + (h.mins || 0), 0) / last.length);
  const eta = etaMin(s, cafe);
  return Number.isFinite(eta) ? eta : 60;
}

export type Scorecard = {
  s: Supplier; score: number; rate: number; price: number; speed: number; availability: number;
  available: Item[]; missing: Item[]; cost: number; avgMins: number; km: number; late: number;
};

/** One scorecard per supplier for a set of items, best first. Every criterion is 0..1, higher is better. */
export function scorecards(state: Pick<State, 'suppliers'>, its: Item[], cafe: CafeContext): Scorecard[] {
  const can = (s: Supplier, i: Item) => s.prices[i.id] != null && !s.outToday.includes(i.id);
  const priceOf = (s: Supplier, i: Item) => s.prices[i.id] as number;
  const cheapest = (i: Item) => Math.min(...state.suppliers.filter((x) => can(x, i)).map((x) => priceOf(x, i)));
  const fastest = Math.min(...state.suppliers.map((s) => avgMins(s, cafe)));
  return state.suppliers.map((s) => {
    const available = its.filter((i) => can(s, i));
    const missing = its.filter((i) => !can(s, i));
    const rate = onTimeRate(s), mins = avgMins(s, cafe);
    const price = available.length ? available.reduce((a, i) => a + cheapest(i) / priceOf(s, i), 0) / available.length : 0;
    const speed = fastest / Math.max(1, mins);
    const availability = its.length ? available.length / its.length : 0;
    const score = Math.round((WEIGHTS.onTime * rate + WEIGHTS.price * price + WEIGHTS.speed * speed + WEIGHTS.availability * availability) * availability * 100);
    const cost = available.reduce((a, i) => a + priceOf(s, i) * Math.max(1, i.par - i.qty), 0);
    return { s, score, rate, price, speed, availability, available, missing, cost, avgMins: mins, km: distanceKm(s, cafe), late: lateThisMonth(s) };
  }).sort((a, b) => b.score - a.score);
}
