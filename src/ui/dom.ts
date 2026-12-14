// DOM helpers for the page. One `$`, which throws when the id is missing, so a renamed id fails at the
// line that uses it instead of as a null dereference somewhere later.

/** The element with this id. Throws if the page has none. */
export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from the page`);
  return el as T;
}

/** The element with this id, or null when that part of the page is not drawn (a closed book). */
export const maybe = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

/** The first element matching a selector under root. Throws if there is none. */
export function one<T extends Element = HTMLElement>(root: ParentNode, sel: string): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`${sel} is missing from the page`);
  return el;
}

/** Parses an HTML string into nodes. */
export function nodes(html: string): Node[] {
  const t = document.createElement('template');
  t.innerHTML = html;
  return [...t.content.childNodes];
}

// The html each patched element was last drawn from.
const drawnFrom = new WeakMap<Element, string>();

/** Replaces root's children with html, unless it already shows exactly that (keeps focus and scroll). */
export function setHtml(root: HTMLElement, html: string) {
  if (drawnFrom.get(root) === html) return false;
  root.innerHTML = html;
  drawnFrom.set(root, html);
  return true;
}

/**
 * Patches root's children to match rows, keyed by `data-key`: a card is replaced only when its html
 * changed, stale cards go, the rest are moved into order. `keep(key)` leaves a card exactly as it is
 * (an open edit form). New cards get the class `new` when markNew is set. Returns how many cards were drawn.
 */
export function patchKeyed(root: HTMLElement, rows: { key: string; html: string }[], keep: (key: string) => boolean = () => false, markNew = false) {
  const want = new Set(rows.map((r) => r.key));
  for (const el of [...root.children] as HTMLElement[]) if (!el.dataset.key || !want.has(el.dataset.key)) el.remove();
  let drawn = 0;
  rows.forEach((r, k) => {
    const cur = [...root.children].find((c) => (c as HTMLElement).dataset.key === r.key) as HTMLElement | undefined;
    let el = cur;
    if (!cur || (drawnFrom.get(cur) !== r.html && !keep(r.key))) {
      el = nodes(r.html.trim()).find((n): n is HTMLElement => n instanceof HTMLElement);
      if (!el) return;
      el.dataset.key = r.key;
      drawnFrom.set(el, r.html);
      if (cur) cur.replaceWith(el);
      else if (markNew) el.classList.add('new');
      drawn++;
    }
    if (el && root.children[k] !== el) root.insertBefore(el, root.children[k] || null);
  });
  return drawn;
}
