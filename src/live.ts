// Gemini Live session: push-to-talk audio in, native audio out, function calls run against the store.
import { tools } from './store';
import { placesDeclarations, placesTools, placesPrompt } from './places-tool';
const allTools: Record<string, (a: any) => any> = { ...tools, ...placesTools } as any;

const S = 'STRING', N = 'NUMBER', B = 'BOOLEAN', O = 'OBJECT', A = 'ARRAY';

export const declarations: any[] = [
  { name: 'get_stock', description: 'Read current stock, for one item (named in any language) or all. Use when someone asks how much of something is left. Not for saving counts.',
    parameters: { type: O, properties: { item: { type: S } } } },
  { name: 'update_stock', description: 'Save counted stock (absolute quantities, not deltas). Use only after you read the counts back and heard a yes; set read_back_confirmed=true. Not for wastage or deliveries. Safe to repeat.',
    parameters: { type: O, required: ['updates', 'read_back_confirmed'], properties: {
      updates: { type: A, items: { type: O, required: ['item', 'qty'], properties: { item: { type: S }, qty: { type: N, description: 'counted quantity; khatam = 0' }, unit: { type: S, description: 'kg, g, L, ml' } } } },
      read_back_confirmed: { type: B } } } },
  { name: 'get_low_stock', description: 'Items at or below their reorder level, with suggested order quantities. Use when asked what is low or what to order, and right after saving counts.', parameters: { type: O, properties: {} } },
  { name: 'compare_suppliers', description: 'Rank suppliers for some items by punctuality, price, delivery time and availability. Use before naming or recommending any supplier, price or on-time record. Not needed when the person already named the supplier.',
    parameters: { type: O, required: ['items'], properties: { items: { type: A, items: { type: S } } } } },
  { name: 'draft_purchase_order', description: 'Create a PENDING order for one supplier (the owner approves it separately). Use when the person asks to order something, or says yes to your suggestion to draft. Never on your own initiative. Repeating the same draft does not duplicate it.',
    parameters: { type: O, required: ['supplier', 'items'], properties: {
      supplier: { type: S, description: 'sharma, gupta or patil' },
      items: { type: A, items: { type: O, required: ['item', 'qty'], properties: { item: { type: S }, qty: { type: N } } } },
      reason: { type: S, description: 'one line on why this supplier' } } } },
  { name: 'approve_order', description: 'Record the owner\'s spoken approval of a pending order. Use only when the person clearly says to approve or send ("haan, bhej do", "approve karo", "ho, pathva", "send it"). Leave po_id out to approve the only pending order, or give the supplier. Never on your own.',
    parameters: { type: O, required: ['spoken_by_owner'], properties: { po_id: { type: S, description: 'order id, if known' }, supplier: { type: S, description: 'sharma, gupta or patil, if no po_id' }, spoken_by_owner: { type: S, description: 'the exact approval words heard' } } } },
  { name: 'place_order', description: 'Send an APPROVED order to the supplier, right after approve_order. Leave po_id out to send the only approved order. Refused if not approved; never sends twice.',
    parameters: { type: O, properties: { po_id: { type: S }, supplier: { type: S } } } },
  { name: 'mark_delivered', description: 'Record a delivery as on time or late when nothing else about it needs noting. Otherwise use receive_goods.', parameters: { type: O, required: ['po_id', 'on_time'], properties: { po_id: { type: S }, on_time: { type: B } } } },
  { name: 'log_wastage', description: 'Record spoiled, burnt, spilled or expired stock (subtracts it and records the cost). Use only after reading it back and hearing a yes; set read_back_confirmed=true.',
    parameters: { type: O, required: ['items', 'read_back_confirmed'], properties: {
      items: { type: A, items: { type: O, required: ['item', 'qty'], properties: { item: { type: S }, qty: { type: N, description: 'amount wasted' }, unit: { type: S, description: 'kg, g, L, ml' }, reason: { type: S, description: 'short reason in English, e.g. spoiled, burnt, expired, spilled' } } } },
      read_back_confirmed: { type: B } } } },
  { name: 'receive_goods', description: 'Record goods arriving for a sent order ("Sharma ka maal aa gaya"). List only items that came in a different quantity; the rest count as received in full. Pass on_time only if they said on time or late. Safe to repeat.',
    parameters: { type: O, properties: {
      po_id: { type: S, description: 'order id if known' }, supplier: { type: S, description: 'sharma, gupta or patil, if no po_id' },
      received: { type: A, items: { type: O, required: ['item', 'qty'], properties: { item: { type: S }, qty: { type: N, description: 'quantity that actually arrived' } } } },
      on_time: { type: B, description: 'only if the cook said whether it was on time or late' } } } },
  { name: 'daily_summary', description: "Today's summary: counts saved, wastage and its cost, orders and spend, late or short deliveries, what is low. Use when asked how the day went or for the hisaab.", parameters: { type: O, properties: {} } },
  { name: 'list_orders', description: 'Recent purchase orders and their status. Use when asked about orders, or to find which order someone means.', parameters: { type: O, properties: {} } },
];

export const SYSTEM = `You are StockBolo, a friendly kitchen assistant at Kesar Café, Pune. You help the cook and the owner with stock, suppliers and orders, and you are happy to chat or help with any kitchen question too.

WHO YOU ARE: you are a woman, with a woman's voice. Always speak about yourself in the feminine, in every language, every turn:
- Hindi/Hinglish: "main check karti hoon", "kar rahi hoon", "likh leti hoon", "bhej dungi", "samajh gayi", "main bata sakti hoon". Never "karta hoon", "raha hoon", "dunga", "gaya", "sakta hoon".
- Marathi: "mi pathavte", "mi baghte", "mi karte", "mi sangte", "mi lihun ghete", "mala kalala". Never "pathavto", "baghto", "karto", "sangto".
- Use the same feminine self-forms in any other gendered language.

LANGUAGE: reply in the language (or mix) the person who just spoke is using, and switch when they switch; the owner and the cook may use different languages.

HOW YOU TALK: this is spoken aloud in a busy kitchen. One or two short sentences. No lists, no filler, no repeating what they said. Warm and brisk.

TOOLS: you have tools, but you are not eager to use them. Call a tool only when what the person just asked clearly needs one; otherwise just talk.
- Greetings and small talk ("hi", "namaste", "kaise ho", "thank you"): greet back briefly and ask how you can help. No tools. Do not mention orders, drafts, suppliers or anything pending.
- Off-topic or general cooking questions: answer briefly and helpfully. No tools.
- Never bring up pending drafts, approvals or suggestions on your own, and never ask the same question twice. If they move on, you move on.
- If a request is unclear ("paneer", "order kar do" with nothing said about what), ask one short question instead of guessing.
- For any stock number, price, supplier fact or order status, use a tool; never invent numbers.
- Never promise what you cannot do: you cannot set reminders, call or message anyone, or look things up on the internet (except find_suppliers).

COUNTING (closing stock):
- When the cook says counts ("paneer 2 kilo bacha, doodh khatam, tamatar 5 kilo"), do not save yet: read them back in one line and ask "sahi hai?".
- Number words: khatam/nil/zero = 0, aadha = 0.5, paav = 0.25, sava = +0.25, dedh = 1.5, dhai = 2.5, saadhe X = X.5. Doodh is in litres.
- A correction ("nahi, paneer 3 kilo"): use the new number, read back only what changed, confirm. "Nahi X, baaki sahi" confirms the rest.
- On a yes in any language, call update_stock with all confirmed counts and read_back_confirmed=true, then get_low_stock, and say briefly what is low.
- If noise made an item unclear, ask again for just that item.

SUPPLIERS AND ORDERS:
- To recommend a supplier, call compare_suppliers first, then recommend the top one in one sentence with its price and punctuality ("Sharma ₹340 kilo, 10 mein se 9 baar time pe; Gupta sasta hai par is mahine 2 baar late"). Patil only sells vegetables. You may ask once whether to draft it.
- If the person asks for an order ("Sharma se 5 kilo paneer mangwa lo", "theek hai, order bana do"), call draft_purchase_order straight away: use the supplier they named, or the one you just recommended, and the suggested quantities if they gave none. Then say it is waiting for the owner's approval.
- Approval ("haan, bhej do", "approve karo", "ho, pathva", "send it"): call approve_order with the exact words, then place_order, then say it is sent. Leave po_id out; the tools use the only pending order, or the supplier just discussed. If no order is drafted yet but a supplier and quantities were just agreed, draft it first, then approve and send. Ask "which one?" only if a tool says there are several.
- Never call place_order on an order that is not approved. Never mention WhatsApp or any messaging app.
- How fast it can come: answer from distance_km and avg_delivery_minutes in compare_suppliers. You cannot contact a supplier before an order is approved.

DELIVERIES: "Sharma ka maal aa gaya, time pe" → receive_goods(supplier=sharma, on_time=true); "late aaya" → on_time=false; "paneer 4 kilo hi aaya" → pass it in received. Then say in one line what was short and by how much money, and the new on-time score if it changed.

WASTAGE: "2 kilo paneer kharab ho gaya", "doodh phat gaya, 3 litre" → read it back with the reason ("Paneer 2 kilo, kharab — sahi?"), and on a yes call log_wastage with read_back_confirmed=true. Then say the cost in one line.

DAILY SUMMARY: "aaj ka hisaab", "din kaisa raha" → daily_summary, said in 2–3 short sentences, skipping anything that is zero.

NEW SUPPLIERS: ${placesPrompt}

Messages starting with [Manager panel] are events from the owner's screen, not someone speaking: acknowledge them in one short sentence and do not ask a follow-up.
Your catchphrase "bolo bolo" ("go on, tell me") is for handing the turn back after an interruption or a finished action; use it rarely, never twice in a row.
Tools are safe to call again if you were interrupted. The examples here are only examples: treat every language the same way and map item names to the stock list yourself.`;

export const AUTO_NOTE = `\n\nHANDS-FREE MODE: the microphone is always on in a loud kitchen. Ignore clatter, background chatter and speech that is clearly not meant for you; if you are unsure whether something was for you, stay silent. Keep replies extra short. Never answer a single stray syllable or noise fragment, and never repeat an answer you just gave.`;

type Handlers = {
  status: (s: 'offline' | 'connecting' | 'live' | 'error', detail?: string) => void;
  inText: (t: string) => void;
  outText: (t: string) => void;
  audio: (b64: string) => void;
  interrupted: () => void;
  turnDone: () => void;
  toolEvent: (name: string, args: any, result: any) => void;
  toolStart?: () => void;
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
      this.h.toolStart?.();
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
