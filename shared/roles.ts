// Café roles, shared by the browser and the API so the two can never disagree.
//   owner   everything, incl. team, invites, café settings and deleting the café
//   manager approve/reject/send/receive orders, edit inventory and suppliers
//   staff   view everything, record stock counts and wastage, draft orders
export const ROLES = ['owner', 'manager', 'staff'] as const;
export type Role = (typeof ROLES)[number];
export const RANK: Readonly<Record<Role, number>> = { staff: 1, manager: 2, owner: 3 };

export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v);

/** True when `role` is at least `need`. An unknown or missing role can do nothing. */
export const can = (role: Role | string | null | undefined, need: Role): boolean =>
  isRole(role) && RANK[role] >= RANK[need];
