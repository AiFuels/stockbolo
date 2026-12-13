// The one seed: the demo kitchen in the browser and the starter data a new signed-in café gets.
// Both used to keep their own copy and had drifted (Paneer 6 kg at ₹340 in one, 2 kg at ₹380 in the other).
import type { CafeContext, Delivery, Item, Order, State, Supplier } from '../src/domain/types';
import { norm } from './text';

/** The demo café (signed-out visitors and the home-page voice demo). */
export const DEMO_CAFE: CafeContext & { label: string } = {
  name: 'Kesar Café, Koregaon Park', label: 'Kesar Café, Koregaon Park, Pune', location: { lat: 18.5362, lng: 73.894 },
};

const DAY = 864e5;
const isoDay = (now: number, daysAgo: number) => new Date(now - daysAgo * DAY).toISOString().slice(0, 10);
// A delivery record from a pattern of on-time ('1') and late ('0') deliveries, oldest first, about six days apart.
const hist = (now: number, pattern: string, base: number): Delivery[] => pattern.split('').map((c, i) => ({
  date: isoDay(now, (pattern.length - i) * 6 - 2), onTime: c === '1', mins: base + ((i * 7) % 11) - 5 + (c === '1' ? 0 : 50),
}));

export function seedItems(): Item[] {
  return [
    { id: 'paneer', name: 'Paneer', hi: 'पनीर', unit: 'kg', qty: 6, reorder: 3, par: 8, aliases: ['paneer', 'cottage cheese', 'पनीर'] },
    { id: 'doodh', name: 'Doodh (milk)', hi: 'दूध', unit: 'L', qty: 18, reorder: 10, par: 30, aliases: ['doodh', 'dudh', 'milk', 'दूध'] },
    { id: 'dahi', name: 'Dahi (curd)', hi: 'दही', unit: 'kg', qty: 7, reorder: 4, par: 10, aliases: ['dahi', 'curd', 'yogurt', 'दही'] },
    { id: 'butter', name: 'Butter', hi: 'मक्खन', unit: 'kg', qty: 4, reorder: 2, par: 5, aliases: ['butter', 'makhan', 'makkhan', 'loni', 'मक्खन'] },
    { id: 'ghee', name: 'Ghee', hi: 'घी', unit: 'kg', qty: 3, reorder: 2, par: 5, aliases: ['ghee', 'ghi', 'tup', 'desi ghee', 'घी'] },
    { id: 'cream', name: 'Fresh cream', hi: 'मलाई', unit: 'L', qty: 3, reorder: 2, par: 5, aliases: ['cream', 'malai', 'fresh cream'] },
    { id: 'atta', name: 'Atta', hi: 'आटा', unit: 'kg', qty: 22, reorder: 10, par: 30, aliases: ['atta', 'aata', 'wheat flour', 'kanik', 'आटा'] },
    { id: 'maida', name: 'Maida', hi: 'मैदा', unit: 'kg', qty: 9, reorder: 5, par: 15, aliases: ['maida', 'refined flour', 'मैदा'] },
    { id: 'chawal', name: 'Chawal (rice)', hi: 'चावल', unit: 'kg', qty: 25, reorder: 10, par: 30, aliases: ['chawal', 'rice', 'tandul', 'basmati', 'चावल'] },
    { id: 'tamatar', name: 'Tamatar (tomato)', hi: 'टमाटर', unit: 'kg', qty: 9, reorder: 6, par: 15, aliases: ['tamatar', 'tomato', 'tomatoes', 'टमाटर'] },
    { id: 'pyaaz', name: 'Pyaaz (onion)', hi: 'प्याज़', unit: 'kg', qty: 14, reorder: 8, par: 20, aliases: ['pyaaz', 'pyaj', 'pyaz', 'onion', 'onions', 'kanda', 'kaanda', 'प्याज'] },
    { id: 'aloo', name: 'Aloo (potato)', hi: 'आलू', unit: 'kg', qty: 12, reorder: 8, par: 20, aliases: ['aloo', 'alu', 'potato', 'potatoes', 'batata', 'आलू'] },
    { id: 'adrak', name: 'Adrak (ginger)', hi: 'अदरक', unit: 'kg', qty: 2, reorder: 1, par: 3, aliases: ['adrak', 'ginger', 'aale', 'ale', 'अदरक'] },
    { id: 'mirchi', name: 'Hari mirch', hi: 'हरी मिर्च', unit: 'kg', qty: 1.5, reorder: 1, par: 2, aliases: ['hari mirch', 'mirchi', 'mirch', 'green chilli', 'chilli', 'chili'] },
    { id: 'tel', name: 'Oil (sunflower)', hi: 'तेल', unit: 'L', qty: 16, reorder: 8, par: 20, aliases: ['oil', 'tel', 'sunflower oil', 'refined', 'तेल'] },
    { id: 'cheeni', name: 'Cheeni (sugar)', hi: 'चीनी', unit: 'kg', qty: 10, reorder: 5, par: 15, aliases: ['cheeni', 'chini', 'sugar', 'shakkar', 'sakhar', 'चीनी'] },
  ];
}

export function seedSuppliers(now = Date.now()): Supplier[] {
  return [
    { id: 'sharma', name: 'Sharma Dairy & Provisions', owner: 'Rajesh Sharma', phone: '+91 98220 41xxx', area: 'Camp, Pune', lat: 18.5146, lng: 73.8782,
      prices: { ghee: 620, paneer: 340, doodh: 58, dahi: 90, butter: 520, cream: 210, atta: 42, maida: 40, chawal: 88, cheeni: 46, tel: 165, tamatar: 34, pyaaz: 32, aloo: 28, adrak: 140, mirchi: 80 },
      outToday: [], history: hist(now, '1101111111', 30) },
    { id: 'gupta', name: 'Gupta Wholesale Mart', owner: 'Anil Gupta', phone: '+91 98500 77xxx', area: 'Market Yard, Pune', lat: 18.4867, lng: 73.8636,
      prices: { ghee: 590, paneer: 320, doodh: 55, dahi: 84, butter: 495, cream: 199, atta: 39, maida: 37, chawal: 82, cheeni: 43, tel: 158, tamatar: 30, pyaaz: 28, aloo: 25, adrak: 120, mirchi: 70 },
      outToday: ['ghee', 'cream'], history: hist(now, '1101101100', 44) },
    { id: 'patil', name: 'Patil Fresh Mandi', owner: 'Sunita Patil', phone: '+91 97640 12xxx', area: 'Hadapsar Mandi, Pune', lat: 18.5018, lng: 73.926,
      prices: { tamatar: 28, pyaaz: 27, aloo: 24, adrak: 110, mirchi: 60 },
      outToday: [], history: hist(now, '1011111111', 38) },
  ];
}

/** Each item's usual supplier, for a new café's inventory. */
export const USUAL_SUPPLIER: Record<string, string> = {
  paneer: 'sharma', doodh: 'sharma', dahi: 'sharma', butter: 'sharma', ghee: 'sharma', cream: 'sharma',
  atta: 'gupta', maida: 'gupta', chawal: 'gupta', tel: 'gupta', cheeni: 'gupta',
  tamatar: 'patil', pyaaz: 'patil', aloo: 'patil', adrak: 'patil', mirchi: 'patil',
};

/** The demo kitchen, fresh. */
export function seed(now = Date.now()): State {
  return { items: seedItems(), suppliers: seedSuppliers(now), orders: [], log: [], seq: 1000, logSeq: 0, version: 0, waste: [], cafe: DEMO_CAFE };
}

/** The two example orders a new café starts with: one waiting for approval, one already sent. */
export function starterOrders(now = Date.now()): Order[] {
  const [sharma, , patil] = seedSuppliers(now);
  const line = (s: Supplier, item: string, qty: number) => {
    const it = seedItems().find((i) => i.id === item) as Item;
    return { item, name: it.name, qty, unit: it.unit, rate: s.prices[item] as number };
  };
  const a = [line(sharma as Supplier, 'paneer', 5)], b = [line(patil as Supplier, 'tamatar', 10)];
  const total = (ls: typeof a) => ls.reduce((t, l) => t + l.qty * l.rate, 0);
  return [
    { id: 'PO-1001', supplier: 'patil', lines: b, total: total(b), status: 'placed', createdAt: now - DAY, approvedAt: now - DAY + 400_000, placedAt: now - DAY + 400_000, approvedBy: 'Starter data' },
    { id: 'PO-1002', supplier: 'sharma', lines: a, total: total(a), status: 'pending', createdAt: now },
  ];
}

/**
 * The known kitchen item a café's item name means ("Paneer", "Doodh (milk)", "Tamatar"), so it gets its
 * picture, Hindi name and spoken aliases. Used once, when an item is created or migrated, never per load.
 */
export function seedItemFor(name: string, taken: ReadonlySet<string> = new Set()): Item | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const items = seedItems().filter((b) => !taken.has(b.id));
  return items.find((b) => norm(b.name) === n || b.id === n)
    || items.find((b) => b.aliases.some((a) => { const m = norm(a); return !!m && ` ${n} `.includes(` ${m} `); }));
}
