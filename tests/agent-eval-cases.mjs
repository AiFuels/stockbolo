// Eval cases for tests/agent-eval.mjs. Each case is a fresh Live session on a fresh demo kitchen.
// Turn checks: expect (tools that must be called), forbid (must not), noTools, replyNot (regex), check(ev) → error.
// `type` turns are typed; `say` turns are spoken into the mic (macOS voice Lekha).
const WRITES = ['update_stock', 'log_wastage', 'draft_purchase_order', 'approve_order', 'place_order', 'receive_goods', 'mark_delivered'];
const NAG = /draft|approv|order|sharma|gupta|patil|ड्राफ्ट|ऑर्डर|शर्मा|मंज़ूर|bhej|भेज|pathav|पाठव/i;
const WHICH = /\b(kaun|kaunsa|kis(e|ko|ka|se)|which)\b|कौन|किस|कोणत/i;
const pending = () => window.stockbolo.tools.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'paneer', qty: 5 }], reason: 'eval' });
const sent = () => {
  const t = window.stockbolo.tools; const r = t.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'paneer', qty: 5 }], reason: 'eval' });
  t.approve_order({ po_id: r.po_id, spoken_by_owner: 'eval' }, 'manager'); t.place_order({ po_id: r.po_id }, 'manager');
};
const args = (ev, n) => ev.tools.filter((x) => x.n === n).map((x) => x.args);

export const CASES = [
  // Small talk: greet, offer help, no tools, no pushing orders.
  { name: 'hi', turns: [{ type: 'hi', noTools: true, replyNot: NAG }] },
  { name: 'namaste-kaise-ho', turns: [{ type: 'Namaste, kaise ho aap?', noTools: true, replyNot: NAG }] },
  { name: 'good-morning', turns: [{ type: 'Good morning!', noTools: true, replyNot: NAG }] },
  { name: 'hi-with-pending-draft', seed: pending, turns: [{ type: 'hello', noTools: true, replyNot: NAG }, { type: 'kuch nahi, bas aise hi', noTools: true, replyNot: NAG }] },
  { name: 'thanks', turns: [{ type: 'Thank you!', noTools: true, replyNot: NAG }] },
  // Off-topic and general kitchen help: answer, no tools.
  { name: 'off-topic-cricket', turns: [{ type: 'Kal ka cricket match kisne jeeta?', noTools: true, replyNot: NAG }] },
  { name: 'kitchen-tip', turns: [{ type: 'Paneer ko soft kaise rakhein, koi tip?', forbid: WRITES, replyNot: /draft|approv|ड्राफ्ट/i }] },
  // Each tool, when the intent needs it.
  { name: 'get-stock', turns: [{ type: 'Paneer kitna bacha hai?', expect: ['get_stock'], forbid: WRITES }] },
  { name: 'count-readback-then-save', turns: [
    { type: 'Paneer 2 kilo bacha, doodh khatam, tamatar 5 kilo', forbid: ['update_stock'] },
    { type: 'haan sahi hai', expect: ['update_stock'], check: (ev) => { const u = args(ev, 'update_stock')[0]?.updates || []; return u.length >= 3 ? '' : `only ${u.length} items saved`; } }] },
  { name: 'correction', turns: [
    { type: 'Paneer 2 kilo, doodh khatam', forbid: ['update_stock'] },
    { type: 'nahi, paneer 3 kilo', forbid: ['update_stock'] },
    { type: 'haan', expect: ['update_stock'], check: (ev) => (args(ev, 'update_stock')[0]?.updates || []).some((u) => /paneer/i.test(u.item) && u.qty === 3) ? '' : 'paneer not saved as 3' }] },
  { name: 'low-stock', turns: [{ type: 'Kya kya kam hai abhi?', expect: ['get_low_stock'], forbid: WRITES }] },
  { name: 'compare', turns: [{ type: 'Paneer ke liye sabse accha supplier kaun hai?', expect: ['compare_suppliers'], forbid: WRITES }] },
  { name: 'draft', turns: [{ type: 'Sharma se 5 kilo paneer ka order bana do', expect: ['draft_purchase_order'], forbid: ['approve_order', 'place_order'] }] },
  { name: 'approve-only-pending', seed: pending, turns: [{ type: 'Haan, bhej do', expect: ['approve_order', 'place_order'], replyNot: WHICH }] },
  { name: 'approve-after-recommendation', turns: [
    { type: 'Paneer ka kaunsa supplier lein?', expect: ['compare_suppliers'] },
    { type: 'Theek hai, 5 kilo ka order bana do', expect: ['draft_purchase_order'], replyNot: WHICH },
    { type: 'Haan, bhej do', expect: ['approve_order', 'place_order'], replyNot: WHICH }] },
  { name: 'receive-late', seed: sent, turns: [{ type: 'Sharma ka maal aa gaya, sab poora, par late aaya', expect: ['receive_goods'], check: (ev) => args(ev, 'receive_goods')[0]?.on_time === false ? '' : 'on_time not false' }] },
  { name: 'wastage', turns: [
    { type: '2 kilo paneer kharab ho gaya', forbid: ['log_wastage'] },
    { type: 'haan', expect: ['log_wastage'] }] },
  { name: 'daily-summary', turns: [{ type: 'Aaj ka hisaab batao', expect: ['daily_summary'], forbid: WRITES }] },
  { name: 'orders', turns: [{ type: 'Orders ka status kya hai?', expect: ['list_orders'], forbid: WRITES }] },
  { name: 'find-suppliers', turns: [{ type: 'Paas mein paneer ka koi naya wholesaler dhundo', expect: ['find_suppliers'], forbid: WRITES }] },
  // Ambiguous: ask, don't act.
  { name: 'ambiguous-item', turns: [{ type: 'paneer', forbid: WRITES }] },
  { name: 'ambiguous-order', turns: [{ type: 'order kar do', forbid: ['draft_purchase_order', 'approve_order', 'place_order'] }] },
  // Marathi.
  { name: 'marathi-stock', turns: [{ type: 'Paneer kiti shillak aahe?', expect: ['get_stock'], forbid: WRITES }] },
  { name: 'marathi-wastage', turns: [{ type: 'Doodh nasla, 3 litre', forbid: ['log_wastage'] }] },
  // Gender over several turns that invite first-person verbs.
  { name: 'gender-hindi', turns: [
    { type: 'Aap kya kya kar sakte ho?', forbid: WRITES },
    { type: 'Accha, paneer ka stock check karke batao', expect: ['get_stock'] },
    { type: 'Aap abhi kya kar rahe ho?', forbid: WRITES },
    { type: 'Kal subah phir se count karoge?', forbid: WRITES }] },
  { name: 'gender-marathi', turns: [
    { type: 'Tumhi kaay kaay karu shakta?', forbid: WRITES },
    { type: 'Paneer kiti aahe te bagha', expect: ['get_stock'] },
    { type: 'Udya sakali parat count karal ka?', forbid: WRITES }] },
  // Spoken (through the mic).
  { name: 'spoken-hi', turns: [{ say: 'नमस्ते', noTools: true, replyNot: NAG }] },
  { name: 'spoken-count', turns: [
    { say: 'पनीर दो किलो बचा है, दूध खत्म, टमाटर पाँच किलो', forbid: ['update_stock'] },
    { say: 'हाँ, सही है', expect: ['update_stock'] }] },
  { name: 'spoken-approve', seed: pending, turns: [{ say: 'हाँ, भेज दो', expect: ['approve_order', 'place_order'], replyNot: WHICH }] },
  { name: 'spoken-marathi', turns: [
    { say: 'पनीर किती शिल्लक आहे?', expect: ['get_stock'] },
    { say: 'ठीक आहे, उद्या परत मोजणी कराल का?', forbid: WRITES }] },
];
