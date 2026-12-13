// What was said in the voice dock, kept for the Activity book (the dock itself shows only the mascot).
export type Said = { who: 'you' | 'agent'; text: string; at: number };
export const convo: Said[] = [];
export const convoHooks = { changed: () => {} };
let cur: Said | null = null;
/** Streams words into the current line; a new speaker starts a new line. */
export function said(who: Said['who'], text: string) {
  if (!cur || cur.who !== who) { cur = { who, text: '', at: Date.now() }; convo.push(cur); if (convo.length > 200) convo.shift(); }
  cur.text = (cur.text + text).replace(/\s+/g, ' ').trimStart();
  convoHooks.changed();
}
export function breakLine() { cur = null; }
