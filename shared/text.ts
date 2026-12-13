// Text helpers shared by the browser and the API: one HTML escape, one name normaliser.

/** Escapes text for HTML element content and quoted attributes (both quote kinds). */
export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/**
 * Lower-case, accent-folded, punctuation turned into single spaces. Keeps Latin letters, digits and
 * Devanagari, so "Doodh (milk)" → "doodh milk" and "पनीर" stays "पनीर".
 */
export const norm = (s: unknown): string =>
  String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ऀ-ॿ ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Units we accept from clients: letters, digits, space and dot, at most 10 characters. */
export const UNIT = /^[\p{L}\p{N} .]{1,10}$/u;
