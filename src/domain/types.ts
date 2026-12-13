// The kitchen domain model, shared by the demo store, the cloud mapping and the voice tools.
// Plain data only: no DOM, no storage, no network.

export type LatLng = { lat: number; lng: number };

/**
 * The café the tools speak for: its name (purchase orders, the map pin) and where it is (distances).
 * approx: the location is only a stand-in (the café has not saved one), so distances are not quoted.
 */
export type CafeContext = { name: string; location: LatLng | null; approx?: boolean };

// rid / supplier: set when the item comes from a signed-in café (Firestore document id, usual supplier).
export type Item = {
  id: string; name: string; hi: string; unit: string; qty: number; reorder: number; par: number; aliases: string[];
  rid?: string; supplier?: string;
};
export type Delivery = { po?: string; date: string; onTime: boolean; mins: number };
/**
 * lat/lng: NaN when the café never recorded where the supplier is (no made-up positions).
 * stats: the supplier's lifetime record when the café has no itemised history for it (older cafés).
 * history: the most recent deliveries, oldest first.
 */
export type Supplier = {
  id: string; name: string; owner: string; phone: string; area: string; lat: number; lng: number;
  prices: Record<string, number>; outToday: string[]; history: Delivery[]; stats?: { onTime: number; deliveries: number };
};
export type Line = { item: string; name: string; qty: number; unit: string; rate: number };
export type OrderStatus = 'pending' | 'approved' | 'placed' | 'delivered' | 'rejected';
export type Received = { item: string; name: string; ordered: number; got: number; unit: string };
export type Order = {
  id: string; supplier: string; lines: Line[]; total: number; status: OrderStatus; createdAt: number;
  reason?: string; approvedBy?: string; approvedAt?: number; placedAt?: number; message?: string;
  deliveredAt?: number; onTime?: boolean; rid?: string; received?: Received[];
};
export type Actor = 'agent' | 'manager' | 'system';
// args: the arguments as the model or the screen sent them, kept for display only (free-form by nature).
// biome-ignore lint/suspicious/noExplicitAny: display-only record of untyped model input
export type LogEntry = { id: number; at: number; tool: string; args: any; ok: boolean; summary: string; by: Actor };
export type Waste = { at: number; item: string; name: string; qty: number; unit: string; reason: string; cost: number };
export type State = {
  items: Item[]; suppliers: Supplier[]; orders: Order[]; log: LogEntry[]; seq: number; logSeq: number; version: number;
  waste?: Waste[]; cafe?: CafeContext;
};

/** What a tool hands back to the model (and to the buttons that share it). */
export type ToolResult = { ok?: boolean; error?: string; [k: string]: unknown };

/**
 * One change a mutating tool made, as an intent the server can apply on its own.
 * Ids are the store's ids (item ids, PO ids); the cloud layer maps them to Firestore ids.
 * receive.got is the quantity that arrived for each order line, in line order.
 */
export type Command =
  | { op: 'count'; item: string; qty: number }
  | { op: 'waste'; item: string; qty: number; unit: string; reason: string; cost: number }
  | { op: 'draft'; po: string; seq: number; supplier: string; lines: Line[]; total: number; reason?: string }
  | { op: 'approve'; po: string; by: string }
  | { op: 'reject'; po: string }
  | { op: 'place'; po: string; message: string }
  | { op: 'receive'; po: string; got: number[]; onTime?: boolean; mins?: number };
