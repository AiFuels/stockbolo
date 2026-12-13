// @ts-check
// The Gemini Live credit meter, priced at list rates (USD per 1M tokens).
// In production it lives in Firestore (usage/{YYYY-MM}), shared by every instance and surviving restarts:
// turns add to a pending total that is written with FieldValue.increment every 30 s and at shutdown.
// Elsewhere (dev, tests) it is in memory only. USAGE_STORE=firestore|memory overrides the choice.
import { PROD } from './security.mjs';
import { log, logError } from './log.mjs';

const PRICE = /** @type {const} */ ({ in: { TEXT: 0.5, AUDIO: 3, IMAGE: 3, VIDEO: 3 }, out: { TEXT: 2, AUDIO: 12 } });
const FLUSH_MS = 30_000;
const READ_CACHE_MS = 30_000;
const useFirestore = (process.env.USAGE_STORE || (PROD ? 'firestore' : 'memory')) === 'firestore';

/** @typedef {{ usd: number, tokens: number, turns: number }} Totals */
/** @typedef {{ modality?: string, tokenCount?: number }} TokenDetail */
/** @typedef {{ promptTokensDetails?: TokenDetail[], candidatesTokensDetails?: TokenDetail[], responseTokensDetails?: TokenDetail[], promptTokenCount?: number, totalTokenCount?: number }} UsageMetadata */

/** @type {Totals} not yet written to Firestore (or, in memory mode, everything) */
const pending = { usd: 0, tokens: 0, turns: 0 };
/** @type {{ at: number, totals: Totals, month: string } | null} */
let stored = null;
const since = new Date().toISOString();
/** @type {string | undefined} */
let updated;
/** @type {import('@google-cloud/firestore').Firestore | null} */
let db = null;
/** @type {typeof import('@google-cloud/firestore').FieldValue | null} */
let FV = null;

const month = () => new Date().toISOString().slice(0, 7);

/**
 * The cost of one Live turn's usageMetadata, in USD.
 * @param {UsageMetadata | undefined} u
 */
export function costOf(u) {
  let usd = 0;
  /** @type {Record<string, number>} */ const pin = PRICE.in;
  /** @type {Record<string, number>} */ const pout = PRICE.out;
  for (const d of u?.promptTokensDetails || []) usd += ((d.tokenCount || 0) * (pin[d.modality || ''] ?? 0.5)) / 1e6;
  for (const d of u?.candidatesTokensDetails || u?.responseTokensDetails || []) usd += ((d.tokenCount || 0) * (pout[d.modality || ''] ?? 2)) / 1e6;
  if (!u?.promptTokensDetails && u?.promptTokenCount) usd += (u.promptTokenCount * 0.5) / 1e6;
  return usd;
}

/**
 * Count one turn. Returns what it cost, so the Live session can keep its own total.
 * @param {UsageMetadata | undefined} u
 */
export function addUsage(u) {
  const usd = costOf(u);
  if (usd <= 0) return { usd: 0, tokens: 0 };
  const tokens = u?.totalTokenCount || 0;
  pending.usd += usd; pending.tokens += tokens; pending.turns += 1;
  updated = new Date().toISOString();
  return { usd, tokens };
}

/** Load Firestore (only in Firestore mode). Called before listen, so the import cost is paid at startup. */
export async function initUsage() {
  if (!useFirestore || db) return;
  const { Firestore, FieldValue } = await import('@google-cloud/firestore');
  db = new Firestore({ projectId: process.env.GCP_PROJECT || 'aifuels-labs', preferRest: true });
  FV = FieldValue;
  setInterval(() => { flushUsage().catch((e) => logError(e, 'usage.flush')); }, FLUSH_MS).unref();
}

/** Write the pending totals to this month's doc. Safe to call any time; a no-op in memory mode. */
export async function flushUsage() {
  if (!db || !FV || pending.turns === 0) return;
  const add = { ...pending };
  pending.usd = 0; pending.tokens = 0; pending.turns = 0;
  try {
    await db.doc(`usage/${month()}`).set({
      usd: FV.increment(add.usd), tokens: FV.increment(add.tokens), turns: FV.increment(add.turns), updated: new Date().toISOString(),
    }, { merge: true });
    if (stored) { stored.totals.usd += add.usd; stored.totals.tokens += add.tokens; stored.totals.turns += add.turns; }
  } catch (e) {
    // Put it back so the next flush retries instead of losing it.
    pending.usd += add.usd; pending.tokens += add.tokens; pending.turns += add.turns;
    throw e;
  }
}

/**
 * This month's totals: the stored doc (cached for 30 s) plus what this instance has not flushed yet.
 * @returns {Promise<Totals & { month: string, since: string, updated?: string, store: string }>}
 */
export async function usageTotals() {
  const m = month();
  if (db && (!stored || stored.month !== m || Date.now() - stored.at > READ_CACHE_MS)) {
    try {
      const snap = await db.doc(`usage/${m}`).get();
      const d = snap.data() || {};
      stored = { at: Date.now(), month: m, totals: { usd: Number(d.usd) || 0, tokens: Number(d.tokens) || 0, turns: Number(d.turns) || 0 } };
    } catch (e) {
      logError(e, 'usage.read');
      if (!stored) log('WARNING', 'usage doc unreadable; spend check uses this instance only');
    }
  }
  const base = stored?.month === m ? stored.totals : { usd: 0, tokens: 0, turns: 0 };
  return {
    usd: base.usd + pending.usd, tokens: base.tokens + pending.tokens, turns: base.turns + pending.turns,
    month: m, since: db ? `${m}-01` : since, updated, store: db ? 'firestore' : 'memory',
  };
}
