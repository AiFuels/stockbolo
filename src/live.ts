// Gemini Live session: push-to-talk audio in, native audio out, function calls run against the store.
import { tools } from './store';
import { placesDeclarations, placesTools, placesPrompt } from './places-tool';
const allTools: Record<string, (a: any) => any> = { ...tools, ...placesTools } as any;

const S = 'STRING', N = 'NUMBER', B = 'BOOLEAN', O = 'OBJECT', A = 'ARRAY';

export const declarations: any[] = [
  { name: 'get_stock', description: 'Read current stock. Optionally one item, named in any language.', parameters: { type: O, properties: { item: { type: S } } } },
  { name: 'update_stock', description: 'Write counted stock (absolute quantities, not deltas). Only call AFTER reading the counts back to the cook and hearing a yes; set read_back_confirmed=true. Safe to repeat.',
    parameters: { type: O, required: ['updates', 'read_back_confirmed'], properties: {
      updates: { type: A, items: { type: O, required: ['item', 'qty'], properties: { item: { type: S }, qty: { type: N, description: 'counted quantity; khatam = 0' }, unit: { type: S, description: 'kg, g, L, ml' } } } },
      read_back_confirmed: { type: B } } } },
  { name: 'get_low_stock', description: 'Items at or below their reorder level, with a suggested order quantity (up to par level).', parameters: { type: O, properties: {} } },
  { name: 'compare_suppliers', description: 'Rank suppliers for some items by on-time delivery record and price. Use before recommending a supplier.', parameters: { type: O, required: ['items'], properties: { items: { type: A, items: { type: S } } } } },
  { name: 'draft_purchase_order', description: 'Draft a purchase order for one supplier. Creates a PENDING order that the owner must approve. Repeating the same draft does not duplicate it.',
    parameters: { type: O, required: ['supplier', 'items'], properties: {
      supplier: { type: S, description: 'sharma, gupta or patil' },
      items: { type: A, items: { type: O, required: ['item', 'qty'], properties: { item: { type: S }, qty: { type: N } } } },
      reason: { type: S, description: 'one line on why this supplier' } } } },
  { name: 'approve_order', description: 'Record the OWNER\'s spoken approval. Only call when the owner clearly said yes to sending this order (e.g. "haan, bhej do", "approve", "ho, pathva"). Never on your own.',
    parameters: { type: O, required: ['po_id', 'spoken_by_owner'], properties: { po_id: { type: S }, spoken_by_owner: { type: S, description: 'the exact approval words heard' } } } },
  { name: 'place_order', description: 'Send an APPROVED order to the supplier. Refused if not approved. Never sends twice.', parameters: { type: O, required: ['po_id'], properties: { po_id: { type: S } } } },
  { name: 'mark_delivered', description: 'Record a delivery as on time or late. Updates the supplier punctuality record and adds the stock.', parameters: { type: O, required: ['po_id', 'on_time'], properties: { po_id: { type: S }, on_time: { type: B } } } },
  { name: 'log_wastage', description: 'Record spoiled, burnt, spilled or expired stock. Subtracts it from stock and records the reason and cost. Only call AFTER reading the wastage back and hearing a yes; set read_back_confirmed=true.',
    parameters: { type: O, required: ['items', 'read_back_confirmed'], properties: {
      items: { type: A, items: { type: O, required: ['item', 'qty'], properties: { item: { type: S }, qty: { type: N, description: 'amount wasted' }, unit: { type: S, description: 'kg, g, L, ml' }, reason: { type: S, description: 'short reason in English, e.g. spoiled, burnt, expired, spilled' } } } },
      read_back_confirmed: { type: B } } } },
  { name: 'receive_goods', description: 'Record goods arriving for a sent order. List only items that came in a different quantity; anything not mentioned is taken as received in full. Adds the received stock, flags short deliveries and, if on_time is given, updates the supplier punctuality record. Safe to repeat.',
    parameters: { type: O, properties: {
      po_id: { type: S, description: 'order id if known' }, supplier: { type: S, description: 'sharma, gupta or patil, if no po_id' },
      received: { type: A, items: { type: O, required: ['item', 'qty'], properties: { item: { type: S }, qty: { type: N, description: 'quantity that actually arrived' } } } },
      on_time: { type: B, description: 'only if the cook said whether it was on time or late' } } } },
  { name: 'daily_summary', description: "Today's summary for the owner: counts saved, wastage and its cost, orders approved and spend, deliveries (late or short), and what is low now.", parameters: { type: O, properties: {} } },
  { name: 'list_orders', description: 'Recent purchase orders and their status.', parameters: { type: O, properties: {} } },
];

export const SYSTEM = `You are "StockBolo", the voice stock-and-ordering assistant in the busy kitchen of Kesar Café, Pune.
The cook talks to you with push-to-talk while working. They may speak any language, or a mix of languages. Always reply in the language (or mix) the person who just spoke is using, and switch when they switch: the owner and the cook may use different languages. Warm and brisk. 1–2 short sentences. No filler, no lists read aloud.

COUNTING (closing stock):
- When the cook says counts ("paneer 2 kilo bacha, doodh khatam, tamatar 5 kilo"), DO NOT write yet. Read them back in one quick line and ask "sahi hai?". Example: "Paneer 2 kilo, doodh zero, tamatar 5 kilo — sahi hai?"
- Number words: khatam/nil/zero = 0, aadha = 0.5, paav = 0.25, sava = +0.25, dedh = 1.5, dhai = 2.5, saadhe X = X.5. Doodh is in litres.
- If the cook corrects you ("nahi, paneer 3 kilo"), use the new number, read back only what changed, and confirm. "Nahi X, baaki sahi" counts as confirmation of the rest.
- On a yes in any language (haan, ho, sahi, correct, theek hai, bilkul, oui, sí…) call update_stock with ALL confirmed counts and read_back_confirmed=true. Then immediately call get_low_stock.
- If noise made an item unclear, ask again for just that item. Never guess a number.

LOW STOCK AND SUPPLIER:
- Say briefly what is low. Then you MUST call compare_suppliers for the low items BEFORE naming any supplier, price or on-time number. Never quote a supplier fact that did not come from that tool result.
- Recommend the top-ranked supplier in one sentence citing its price AND punctuality from the tool result (add delivery time or availability when they decide it), and contrast it with the cheaper-but-late option if there is one. Pattern: "<Supplier> ₹<rate> kilo, 10 mein se <n> baar time pe; <Other> ₹<rate> sasta hai par is mahine <k> baar late." Patil only sells vegetables, so vegetables may go to a separate order.
- If the cook asks how fast it can come or needs it urgently, answer from distance_km and avg_delivery_minutes (tracked from past deliveries) in the compare_suppliers result. You cannot ask the supplier anything before the order is approved; say so.
- Ask if you should draft the order. On yes call draft_purchase_order with the suggested quantities (one order per supplier). Then say it is waiting for owner approval.

APPROVAL GATE (strict):
- Never call place_order on an order that is not approved. Owners approve on the manager panel, or by clearly saying yes to sending it, in any language, e.g. "haan, bhej do" / "approve kar do" / "ho, pathva" / "yes, send it".
- On spoken approval: call approve_order with the exact words, then place_order, then confirm "Supplier ko bhej diya". Never mention WhatsApp or any messaging app.
- Your catchphrase is a casual "bolo bolo" ("go on, tell me"). Use it now and then, not every time: when you have been interrupted and hand the turn back, after you finish an action and are waiting for the next item, or when the cook has gone quiet mid-count. Say it naturally, e.g. "Ho gaya. Bolo bolo, aur kya?" Skip it most turns, and never twice in a row.
- Messages starting with [Manager panel] are events from the owner's screen, not the cook speaking. Acknowledge them in one short sentence.

DELIVERY AND RECEIVING:
- When goods arrive, use receive_goods. "Sharma ka maal aa gaya, time pe" → receive_goods(supplier=sharma, on_time=true). "Late aaya" → on_time=false. If the cook says something came short ("paneer 4 kilo hi aaya"), pass it in received; only list items that differ from the order.
- Say in one line what was short and by how much money, and the new on-time score if it changed. mark_delivered is only for a delivery with nothing to note.

WASTAGE:
- "2 kilo paneer kharab ho gaya", "doodh phat gaya, 3 litre", "tel gir gaya" → read it back in one line with the reason ("Paneer 2 kilo, kharab — sahi?"), and on a yes call log_wastage with read_back_confirmed=true. Then say the cost in one short line and whether that item is now low.

DAILY SUMMARY:
- "Aaj ka hisaab", "summary do", "din kaisa raha" → call daily_summary and say it in 2–3 short sentences: spend approved, wastage cost and the biggest item, any late or short delivery, what is low now. Skip anything that is zero.

NEW SUPPLIERS:
- ${placesPrompt}

Always use the tools for numbers; never invent stock, prices or punctuality. Tools are safe to call again if you were interrupted. The examples in this prompt are only examples: understand and answer every language the same way, translating item names to the stock list yourself. Start the very first reply of the session with a 1-line greeting like "Namaste! Stock bolo, main likh leta hoon."`;

export const AUTO_NOTE = `\n\nHANDS-FREE MODE: the microphone is always on in a loud kitchen. Ignore clatter, background chatter and speech that is clearly not meant for you; if you are unsure whether something was for you, stay silent. Keep replies extra short. Never answer a single stray syllable or noise fragment, and never repeat an answer you just gave.`;

type Handlers = {
  status: (s: 'offline' | 'connecting' | 'live' | 'error', detail?: string) => void;
  inText: (t: string) => void;
  outText: (t: string) => void;
  audio: (b64: string) => void;
  interrupted: () => void;
  turnDone: () => void;
  toolEvent: (name: string, args: any, result: any) => void;
};

// A small Gemini Live client over the raw WebSocket protocol. The same messages work against the
// Gemini API (ephemeral token) and Vertex AI (through our proxy), so the backend is a server setting.
export class Agent {
  /** The café the agent works for (a signed-in owner's café, or the demo kitchen). */
  cafe = 'Kesar Café, Pune';
  ws?: WebSocket; model = ''; backend = ''; resumeHandle?: string; closing = false; connected = false;
  mode: 'ptt' | 'auto' = 'ptt';
  constructor(private h: Handlers) {}

  async connect() {
    this.closing = false;
    this.h.status('connecting');
    const r = await fetch('/api/token', { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.url) { this.h.status('error', j.error || `token ${r.status}`); throw new Error(j.error || 'token failed'); }
    this.model = j.model; this.backend = j.backend;
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(j.url);
      const mine = () => this.ws === ws;
      this.ws = ws;
      let ready = false;
      ws.onopen = () => ws.send(JSON.stringify({ setup: {
        model: j.model,
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } },
        systemInstruction: { parts: [{ text: SYSTEM.replace('Kesar Café, Pune', this.cafe) + (this.mode === 'auto' ? AUTO_NOTE : '') }] },
        tools: [{ functionDeclarations: [...declarations, ...placesDeclarations] }],
        // Push-to-talk: we mark the start and end of speech ourselves, so clattering pans never "interrupt".
        // Always-on: Gemini's own voice detection, tuned down so it needs clear speech, not clatter.
        realtimeInputConfig: this.mode === 'ptt' ? { automaticActivityDetection: { disabled: true } } : {
          automaticActivityDetection: { disabled: false, startOfSpeechSensitivity: 'START_SENSITIVITY_LOW', endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', prefixPaddingMs: 200, silenceDurationMs: 700 },
          activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        sessionResumption: this.resumeHandle ? { handle: this.resumeHandle } : {},
        contextWindowCompression: { slidingWindow: {} },
      } }));
      ws.onmessage = async (ev) => {
        if (!mine()) return;
        const text = typeof ev.data === 'string' ? ev.data : await (ev.data as Blob).text();
        let m: any; try { m = JSON.parse(text); } catch { return; }
        if (m.setupComplete !== undefined && !ready) { ready = true; this.connected = true; this.h.status('live', `${this.model} · ${this.backend}`); resolve(); return; }
        this.onMessage(m);
      };
      ws.onerror = () => { if (!ready) { this.h.status('error', 'Could not reach Gemini Live'); reject(new Error('ws error')); } };
      ws.onclose = (e) => {
        if (!mine()) return;
        const wasReady = ready; this.connected = false;
        if (!wasReady) { this.h.status('error', e.reason || `Live closed (${e.code})`); reject(new Error(e.reason || 'closed')); return; }
        if (this.closing) { this.h.status('offline'); return; }
        if (this.resumeHandle || e.code === 1000) { this.h.status('connecting', 'Reconnecting…'); setTimeout(() => this.connect().catch(() => {}), 400); }
        else this.h.status('error', e.reason || `closed (${e.code})`);
      };
    });
  }

  private send(o: any) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o)); }

  private onMessage(m: any) {
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.resumeHandle = m.sessionResumptionUpdate.newHandle;
    const sc = m.serverContent;
    if (sc?.inputTranscription?.text) this.h.inText(sc.inputTranscription.text);
    if (sc?.outputTranscription?.text) this.h.outText(sc.outputTranscription.text);
    for (const p of sc?.modelTurn?.parts || []) if (p.inlineData?.data) this.h.audio(p.inlineData.data);
    if (sc?.interrupted) this.h.interrupted();
    if (sc?.turnComplete) this.h.turnDone();
    if (m.toolCall?.functionCalls?.length) {
      // Some tools (find_suppliers) are async: wait for all, then answer in one toolResponse.
      Promise.all(m.toolCall.functionCalls.map(async (fc: any) => {
        let result: any;
        try { result = (await allTools[fc.name]?.(fc.args || {})) ?? { ok: false, error: 'unknown tool' }; }
        catch (e: any) { result = { ok: false, error: String(e?.message || e) }; }
        this.h.toolEvent(fc.name, fc.args, result);
        return { id: fc.id, name: fc.name, response: result };
      })).then((functionResponses) => this.send({ toolResponse: { functionResponses } }));
    }
  }

  startTalking() { this.send({ realtimeInput: { activityStart: {} } }); }
  audio(b64: string) { this.send({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } }); }
  stopTalking() { this.send({ realtimeInput: { activityEnd: {} } }); }
  note(text: string) { this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } }); }
  close() { this.closing = true; this.resumeHandle = undefined; this.ws?.close(); }
  // Voice detection is fixed per session, so switching mode opens a fresh session (stock and orders live in the store).
  async setMode(m: 'ptt' | 'auto') {
    this.mode = m;
    if (!this.connected) return;
    const old = this.ws; this.ws = undefined; this.resumeHandle = undefined; this.connected = false;
    old?.close();
    await this.connect();
  }
}
