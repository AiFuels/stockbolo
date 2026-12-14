// Line icons (stroke uses currentColor) and the item pictures, used instead of emoji.
import { esc } from '../../shared/text';

const path = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

/** The station buttons over the café. */
export const NAV_IC: Record<string, string> = {
  approvals: path('M4 12.5 9.5 18 20 6'),
  inventory: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>',
  orders: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/></svg>',
  suppliers: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  actions: path('M13 2 4 14h7l-1 8 9-12h-7z'),
  activity: path('M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01'),
  team: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 6 4.8"/></svg>',
};

/** The camera buttons, by their label. */
export const CAMERA: Record<string, string> = {
  'Rotate left': 'M4 5v6h6 M4 11a8 8 0 1 1 1 6', 'Rotate right': 'M20 5v6h-6 M20 11a8 8 0 1 0-1 6',
  'Zoom in': 'M5 12h14M12 5v14', 'Zoom out': 'M5 12h14',
  'Reset view': 'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6M10 12h4M12 10v4',
  Evening: 'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
  'How to play': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9a2.5 2.5 0 1 1 4 2l-1.5 1.5v.5M12 16.5h.01',
  'Simple view': 'M4 5h16v14H4zM4 9h16M9 9v10',
};
export const cameraButton = (label: string) => `<button title="${label}" aria-label="${label}">${path(CAMERA[label])}</button>`;

export const PEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/></svg>';
export const BIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
export const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';

// Items with a drawn picture in /items (webp, 112 px square); anything else shows its first letter.
const PICTURED = new Set(['paneer', 'doodh', 'dahi', 'butter', 'ghee', 'cream', 'atta', 'maida', 'chawal', 'tamatar', 'pyaaz', 'aloo', 'adrak', 'mirchi', 'tel', 'cheeni']);
export const itemIcon = (i: { id: string; name: string }) => PICTURED.has(i.id)
  ? `<img src="/items/${i.id}.webp" width="112" height="112" loading="lazy" decoding="async" alt="">`
  : `<span class="ini">${esc((i.name || '?')[0])}</span>`;

// The books' small icons.
const svg = (d: string) => `<svg class="icn" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICON = {
  box: svg('<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>'),
  pen: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  alert: svg('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>'),
  scale: svg('<path d="M12 3v18M5 21h14M4 8h16"/><path d="M4 8l-2.5 6a3 3 0 0 0 5 0zM20 8l-2.5 6a3 3 0 0 0 5 0z"/>'),
  doc: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h6M9 16h6M14 3v5h5"/>'),
  check: svg('<path d="M4 12.5 9.5 18 20 6"/>'),
  cross: svg('<path d="m6 6 12 12M6 18 18 6"/>'),
  send: svg('<path d="M3 11.5 21 3l-8.5 18-2-7.5z"/>'),
  truck: svg('<path d="M2 6h11v10H2zM13 10h4l4 4v2h-8z"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  inbox: svg('<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/>'),
  chart: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  list: svg('<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'),
  pin: svg('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  cafe: svg('<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/>'),
} as const;

/** The Actions book's icon for each tool (tools not listed get the list icon). */
export const TOOL_ICON: Record<string, string> = {
  get_stock: ICON.box, update_stock: ICON.pen, get_low_stock: ICON.alert, compare_suppliers: ICON.scale,
  draft_purchase_order: ICON.doc, approve_order: ICON.check, reject_order: ICON.cross, place_order: ICON.send,
  mark_delivered: ICON.truck, log_wastage: ICON.trash, receive_goods: ICON.inbox, daily_summary: ICON.chart,
  list_orders: ICON.list, find_suppliers: ICON.pin,
};
