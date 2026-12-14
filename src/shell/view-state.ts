// What the page is showing and who is looking at it, in one place. Modules read and write `view`;
// cross-module actions go through `hooks`, which the module that owns them fills in at start-up, so
// the shell modules do not import each other in circles.
import type { MeResponse, TeamResponse } from '../../shared/api-types';
import type { Role } from '../../shared/roles';
import type { State } from '../store';
import { cafe } from '../store';
import { cloudActive, can as canCloud } from '../cloud';

export type Me = MeResponse;
export type Team = Pick<TeamResponse, 'members' | 'invites'>;

export const view = {
  /** The signed-in account; null in the demo kitchen. */
  me: null as Me | null,
  /** The team book's data; null until loaded (and after a change, to reload it). */
  team: null as Team | null,
  lastInvite: null as { email: string; link: string } | null,
  /** The open book ('overview' when none) and the one open before it, to return focus to. */
  tab: 'overview',
  previous: 'orders',
  /** The inventory card being edited: an item id, 'count:<id>', 'new', or null. */
  editing: null as string | null,
  /** An item picked on a 3D shelf, to highlight when the Inventory book opens. */
  showItem: '',
  deliveriesFirst: false,
  /** Station key → time its "the agent just used this" glow ends. */
  pinged: {} as Record<string, number>,
};

/** Render counts, for tests: one voice tool call should draw the stations and the open book once. */
export const renders = { stations: 0, book: 0 };

export const hooks = {
  render: (_receipt?: string) => {},
  openSignIn: (_reason?: string) => {},
  reloadCafe: async () => {},
  setSubtitle: (_text?: string) => {},
  enterCloud: async () => {},
};

export const signedIn = () => !!view.me?.org && cloudActive();
/** Role check; the demo kitchen can do everything. */
export const can = (need: Role) => !signedIn() || canCloud(need);
export const cafeName = () => view.me?.org?.name || cafe().name.split(',')[0];

export const ROLE_LABEL: Record<string, string> = { owner: 'Owner', manager: 'Manager', staff: 'Staff' };
export const ROLE_HELP: Record<string, string> = {
  owner: 'Everything, including the team and café settings',
  manager: 'Approve orders, receive deliveries, edit inventory',
  staff: 'View everything and record stock counts',
};

export const BOOK_LABEL: Record<string, string> = {
  approvals: 'Approvals', inventory: 'Inventory', orders: 'Orders', suppliers: 'Suppliers', actions: 'Actions', activity: 'Activity', team: 'Team',
};

/** One station book. mount() draws it once when it opens; update() patches it on later store changes. */
export type Book = {
  summary(s: State): string;
  mount(page: HTMLElement, s: State): void;
  update(page: HTMLElement, s: State): void;
};

// The order, supplier, action and activity books load on first open; the books' own CSS comes with ledger.ts.
let panelsMod: typeof import('../panels') | undefined;
export const panels = () => panelsMod;
export const panelsReady = () => panelsMod ? Promise.resolve(panelsMod) : import('../panels').then((m) => (panelsMod = m));
let ledgerMod: typeof import('../ledger') | undefined;
export const ledger = () => ledgerMod;
export const ledgerReady = () => ledgerMod ? Promise.resolve(ledgerMod) : import('../ledger').then((m) => (ledgerMod = m));
