// The /api/account contract: Firestore document shapes and the request and response of every op.
// Imported by the browser (cloud.ts, the account screens) and the server (api/account.ts), so a
// renamed field fails the typecheck instead of breaking at runtime.
import type { Role } from './roles';

export const SCHEMA = 2;

// ---------- Firestore documents (orgs/{orgId}/...) ----------
export type LatLngDoc = { lat: number; lng: number; label?: string; setBy?: string; setAt?: number };
export type OrgDoc = {
  name: string; ownerEmail: string; ownerName?: string; createdAt: number; lastActive?: number; itemCount?: number;
  location?: LatLngDoc | null;
  /** Last PO number handed out (orders get PO-{seq}). */
  orderSeq?: number;
  /** Bumped by every change, so a poll can tell whether anything moved. */
  rev?: number;
  /** Data layout version; below SCHEMA the café needs op=migrate. */
  schema?: number;
};
/** key: the canonical item id (pictures, Hindi name) when the item matches a known kitchen item. */
export type ItemDoc = {
  name: string; unit: string; stock: number; reorder: number; par?: number; supplier?: string; key?: string; hi?: string; aliases?: string[];
  updatedAt?: number; countedBy?: string; countedAt?: number;
};
export type DeliveryDoc = { po?: string; date: string; onTime: boolean; mins: number; at?: number };
/** prices: rupees per unit, keyed by item document id. recent: the last 10 deliveries, oldest first. */
export type SupplierDoc = {
  name: string; owner?: string; phone?: string; area?: string; address?: string; lat?: number | null; lng?: number | null;
  prices?: Record<string, number>; outToday?: string[]; recent?: DeliveryDoc[];
  /** Lifetime on-time share (0..1) and number of deliveries. */
  onTime?: number | null; deliveries?: number;
  priceNote?: string; source?: string; placeId?: string; rating?: number | null; reviews?: number; distanceKm?: number; mapsUrl?: string; hours?: string[];
  addedBy?: string; addedAt?: number;
};
export type LineDoc = { name: string; qty: number; unit: string; rate: number; itemId?: string };
export type OrderStatusDoc = 'pending' | 'approved' | 'placed' | 'delivered' | 'rejected';
export type OrderDoc = {
  seq?: number; supplier: string; lines: LineDoc[]; total: number; status: OrderStatusDoc; createdAt: number; createdBy?: string; reason?: string;
  approvedAt?: number; approvedBy?: string; placedAt?: number; message?: string; decidedAt?: number;
  deliveredAt?: number; receivedBy?: string; onTime?: boolean; got?: number[];
};
export type LogDoc = { at: number; tool: string; args: string; ok: boolean; summary: string; by: 'agent' | 'manager' | 'system'; email: string };
export type WasteDoc = { at: number; itemId: string; name: string; qty: number; unit: string; reason: string; cost: number; by: string };
export type MemberDoc = { email: string; name: string; picture: string; role: Role; lastActive?: number; joinedAt?: number; invitedBy?: string };
export type InviteDoc = {
  orgId: string; orgName: string; email: string; role: Role; status: 'pending' | 'accepted' | 'revoked';
  createdBy: string; createdAt: number; expiresAt: number; acceptedBy?: string; acceptedAt?: number; revokedAt?: number; revokedBy?: string;
};
export type UserDoc = { email: string; name: string; picture: string; orgId: string | null; orgs: Record<string, string>; createdAt: number; lastActive: number };

type WithId<T> = T & { id: string };

// ---------- commands (POST ?op=cmd) ----------
/** One change, addressed by Firestore ids. The server checks the role and applies a batch in one transaction. */
export type Cmd =
  | { op: 'count'; id: string; qty: number }
  | { op: 'waste'; id: string; qty: number; reason: string; cost: number }
  | { op: 'draft'; supplier: string; lines: LineDoc[]; reason?: string; seq?: number }
  | { op: 'approve'; id: string; by?: string }
  | { op: 'reject'; id: string }
  | { op: 'place'; id: string; message?: string }
  | { op: 'receive'; id: string; got?: number[]; onTime?: boolean; mins?: number };
export type CmdOp = Cmd['op'];
export type LogInput = { tool: string; args?: unknown; ok: boolean; summary: string; by: 'agent' | 'manager' | 'system' };
export type CmdRequest = { cmds: Cmd[]; log?: LogInput };
/** One result per command: drafts get their new document id and PO number. */
export type CmdResult = { id?: string; seq?: number };
export type CmdResponse = { ok: true; results: CmdResult[] };

// ---------- responses ----------
export type ErrorResponse = { error: string; code?: string };
export type OkResponse = { ok: true };
export type OrgInfo = { id: string; name: string; location: LatLngDoc | null; schema: number; rev: number };
export type DataResponse = {
  org: OrgInfo;
  items: WithId<ItemDoc>[]; suppliers: WithId<SupplierDoc>[]; orders: WithId<OrderDoc>[];
  log: WithId<LogDoc>[]; waste: WithId<WasteDoc>[];
};
export type SinceResponse = { changed: false; rev: number } | ({ changed: true } & DataResponse);
export type MeResponse = {
  user: UserDoc; org: (WithId<OrgDoc>) | null; role: Role | null; orgs: { id: string; name: string }[];
  invites: { token: string; orgName: string; role: Role; invitedBy: string; expiresAt: number }[]; isAdmin: boolean;
};
export type TeamResponse = {
  members: MemberDoc[]; me: string; role: Role;
  invites: { token: string; email: string; role: Role; createdAt: number; expiresAt: number; expired: boolean; createdBy: string }[];
};
export type InviteResponse = { ok: true; token: string; expiresAt: number };
export type OnboardResponse = { ok: true; orgId: string };
export type DraftResponse = { ok: true; id: string; seq: number };
export type MigrateResponse = { ok: true; migrated: boolean };

// ---------- requests ----------
export type Requests = {
  me: Record<string, never>;
  onboard: { cafe: string };
  switch: { orgId: string };
  acceptInvite: { token: string };
  data: Record<string, never>;
  since: Record<string, never>;
  cmd: CmdRequest;
  migrate: Record<string, never>;
  count: { id: string; stock: number };
  draft: { supplier: string; lines: LineDoc[]; reason?: string };
  item: { id?: string; name: string; unit?: string; stock?: number; reorder?: number; par?: number; supplier?: string; price?: number };
  delItem: { id: string };
  order: { id: string; status: 'approved' | 'rejected' };
  receive: { id: string; onTime?: boolean };
  team: Record<string, never>;
  invite: { email: string; role: Role };
  revokeInvite: { token: string };
  setRole: { email: string; role: Role };
  removeMember: { email: string };
  renameOrg: { name: string };
  deleteOrg: { confirm: string };
};
export type Op = keyof Requests;
export type Responses = {
  me: MeResponse; onboard: OnboardResponse; switch: OkResponse; acceptInvite: { ok: true; orgId: string };
  data: DataResponse; since: SinceResponse; cmd: CmdResponse; migrate: MigrateResponse;
  count: OkResponse; draft: DraftResponse; item: OkResponse; delItem: OkResponse; order: OkResponse; receive: OkResponse;
  team: TeamResponse; invite: InviteResponse; revokeInvite: OkResponse; setRole: OkResponse; removeMember: OkResponse;
  renameOrg: OkResponse; deleteOrg: OkResponse;
};
