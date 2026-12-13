// @ts-check
// What a browser may ask Gemini Live to do through our proxy. The server owns the model; the client
// may only declare StockBolo's own tools and send a bounded system prompt. Anything else is dropped,
// so the proxy cannot be used as a general-purpose Gemini endpoint on our bill.

/** Function names the app declares (src/live.ts and src/places-tool.ts). Keep in step with them. */
export const ALLOWED_TOOLS = new Set([
  'get_stock', 'update_stock', 'get_low_stock', 'compare_suppliers', 'draft_purchase_order', 'approve_order',
  'place_order', 'mark_delivered', 'log_wastage', 'receive_goods', 'daily_summary', 'list_orders', 'find_suppliers',
]);

/** The app's prompt is about 6 KB; this leaves room for growth but not for an essay-sized jailbreak. */
export const MAX_SYSTEM_CHARS = 16_000;
/** Largest single frame from the browser (an audio chunk is a few KB). */
export const MAX_PAYLOAD = 256 * 1024;
/** Frames held while the upstream socket opens: whichever limit comes first. */
export const MAX_QUEUE_FRAMES = 64;
export const MAX_QUEUE_BYTES = 1024 * 1024;
/** Close the browser socket when it cannot keep up with Gemini's audio. */
export const MAX_CLIENT_BUFFER = 4 * 1024 * 1024;
export const PING_MS = 30_000;
/** Session length limits, in seconds. */
export const FULL_SESSION_S = Number(process.env.LIVE_FULL_SESSION_S || 15 * 60);
export const DEMO_SESSION_S = Number(process.env.LIVE_DEMO_SESSION_S || 5 * 60);
/** Anonymous demo sessions per IP per day, and live sessions per instance. */
export const DEMO_SESSIONS_PER_DAY = Number(process.env.DEMO_SESSIONS_PER_DAY || 3);
export const MAX_LIVE_SESSIONS = Number(process.env.MAX_LIVE_SESSIONS || 20);

/** Setup fields the client may set. Everything else (for example a custom model or extra tool types) is dropped. */
const SETUP_KEYS = new Set([
  'generationConfig', 'systemInstruction', 'tools', 'realtimeInputConfig', 'inputAudioTranscription',
  'outputAudioTranscription', 'sessionResumption', 'contextWindowCompression', 'proactivity',
]);

export class PolicyError extends Error {}

/**
 * Rebuild a client's setup message under the server's rules. Throws PolicyError if it breaks one.
 * @param {any} setup  the client's `setup` object
 * @param {string} model  the server's model resource name
 * @returns {Record<string, unknown>}
 */
export function sanitizeSetup(setup, model) {
  if (!setup || typeof setup !== 'object' || Array.isArray(setup)) throw new PolicyError('setup must be an object');
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [k, v] of Object.entries(setup)) if (SETUP_KEYS.has(k)) out[k] = v;
  out.model = model; // always the server's choice

  const sys = setup.systemInstruction;
  if (sys !== undefined) {
    const parts = Array.isArray(sys?.parts) ? sys.parts : null;
    if (!parts || parts.some((/** @type {any} */ p) => typeof p?.text !== 'string' || Object.keys(p).length !== 1)) throw new PolicyError('systemInstruction must be text parts');
    const chars = parts.reduce((/** @type {number} */ n, /** @type {{ text: string }} */ p) => n + p.text.length, 0);
    if (chars > MAX_SYSTEM_CHARS) throw new PolicyError(`systemInstruction is over ${MAX_SYSTEM_CHARS} characters`);
    out.systemInstruction = { parts: parts.map((/** @type {{ text: string }} */ p) => ({ text: p.text })) };
  }

  if (setup.tools !== undefined) {
    if (!Array.isArray(setup.tools)) throw new PolicyError('tools must be a list');
    /** @type {unknown[]} */
    const decls = [];
    for (const t of setup.tools) {
      // Only function declarations: no Google Search, code execution or URL context on our bill.
      if (!t || typeof t !== 'object' || Object.keys(t).some((k) => k !== 'functionDeclarations')) throw new PolicyError('only functionDeclarations tools are allowed');
      for (const f of t.functionDeclarations || []) {
        if (!ALLOWED_TOOLS.has(f?.name)) throw new PolicyError(`tool ${String(f?.name).slice(0, 40)} is not allowed`);
        decls.push(f);
      }
    }
    out.tools = decls.length ? [{ functionDeclarations: decls }] : [];
  }
  return out;
}
