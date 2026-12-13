// The tool registry is the one list: the voice declarations, the server's Live allowlist, the role rules
// and the screens' labels must all agree with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  REGISTRY, TOOL_NAMES, VOICE_TOOLS, declarations, isReadOnly, isTool, labelFor, minRoleOf, parseArgs, stationFor, toolCards, type Schema,
} from '../../src/domain/tools';
import { placesDeclarations, placesTools } from '../../src/places-tool';
import { seed } from '../../shared/seed';

const root = new URL('../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

// The names declared to Gemini in src/live.ts today (read, not imported: live.ts touches the DOM).
const liveNames = () => {
  const src = read('src/live.ts');
  const block = src.slice(src.indexOf('export const declarations'), src.indexOf('];', src.indexOf('export const declarations')));
  return [...block.matchAll(/\{\s*name:\s*'([a-z_]+)'/g)].map((m) => m[1] as string);
};

test('the voice tools are exactly what live.ts declares, plus find_suppliers', () => {
  assert.deepEqual([...VOICE_TOOLS].sort(), [...liveNames(), 'find_suppliers'].sort());
});

test('the server Live allowlist, when present, names the same tools', () => {
  const path = 'server/live-policy.mjs';
  if (!existsSync(new URL(path, root))) return; // added by the server-hardening workstream
  const src = read(path);
  const listed = new Set([...src.matchAll(/'([a-z]+(?:_[a-z]+)+)'/g)].map((m) => m[1] as string).filter((n) => isTool(n) || /^(get|update|list|find|log|mark|place|approve|reject|draft|compare|receive|daily)_/.test(n)));
  assert.deepEqual([...listed].sort(), [...VOICE_TOOLS].sort());
});

const walk = (s: Schema, at: string): void => {
  assert.ok(['STRING', 'NUMBER', 'BOOLEAN', 'ARRAY', 'OBJECT'].includes(s.type), at);
  if (s.type === 'ARRAY') walk(s.items, `${at}[]`);
  if (s.type === 'OBJECT') {
    for (const [k, v] of Object.entries(s.properties)) walk(v, `${at}.${k}`);
    for (const r of s.required || []) assert.ok(r in s.properties, `${at} requires missing ${r}`);
  }
};

test('declarations are valid Gemini schemas and match the old hand-written ones in shape', () => {
  const ds = declarations(seed());
  assert.equal(ds.length, VOICE_TOOLS.length);
  for (const d of ds) {
    assert.ok(d.description.length > 20, d.name);
    assert.equal(d.parameters.type, 'OBJECT', d.name);
    walk(d.parameters, d.name);
  }
  const src = read('src/live.ts');
  for (const d of ds.filter((x) => x.name !== 'find_suppliers')) {
    const params = d.parameters as Extract<Schema, { type: 'OBJECT' }>;
    for (const k of Object.keys(params.properties)) assert.match(src, new RegExp(`name: '${d.name}'[\\s\\S]*?\\b${k}\\b`), `${d.name}.${k}`);
  }
});

test('supplier hints come from the café’s own suppliers', () => {
  const draft = (st?: Parameters<typeof declarations>[0]) => {
    const p = declarations(st).find((d) => d.name === 'draft_purchase_order')!.parameters as Extract<Schema, { type: 'OBJECT' }>;
    return p.properties.supplier?.description;
  };
  assert.equal(draft(seed()), 'sharma, gupta or patil');
  const mine = { ...seed(), suppliers: seed().suppliers.slice(0, 1).map((s) => ({ ...s, id: 'gp_milkco' })) };
  assert.equal(draft(mine), 'gp_milkco');
  assert.equal(draft(), 'supplier name');
});

test('stations, labels, roles and read-only flags', () => {
  // The same stations app.ts lights up today.
  const appStations: Record<string, string> = {
    update_stock: 'inventory', log_wastage: 'inventory', get_low_stock: 'inventory', get_stock: 'inventory',
    draft_purchase_order: 'approvals', approve_order: 'orders', place_order: 'orders', reject_order: 'approvals',
    mark_delivered: 'orders', receive_goods: 'orders', compare_suppliers: 'suppliers', list_orders: 'orders', daily_summary: 'activity',
  };
  for (const [name, station] of Object.entries(appStations)) assert.equal(stationFor(name), station, name);
  assert.equal(stationFor('nope'), null);
  assert.equal(labelFor('get_stock'), 'Check stock');
  assert.equal(labelFor('made_up_tool'), 'made up tool');
  assert.deepEqual(TOOL_NAMES.filter(isReadOnly).sort(), ['compare_suppliers', 'daily_summary', 'find_suppliers', 'get_low_stock', 'get_stock', 'list_orders']);
  assert.equal(isReadOnly('nope'), false);
  for (const n of TOOL_NAMES) assert.ok(['staff', 'manager'].includes(minRoleOf(n)), n);
  assert.equal(toolCards().length, TOOL_NAMES.length);
  assert.ok(toolCards().every((c) => c.label && c.blurb && ['read', 'write', 'gate'].includes(c.kind)));
});

test('the server applies the same role per command as the client guard', () => {
  const src = read('api/account.ts');
  const m = /CMD_ROLE[^=]*=\s*\{([^}]*)\}/.exec(src);
  assert.ok(m, 'CMD_ROLE in api/account.ts');
  const server = Object.fromEntries([...(m?.[1] || '').matchAll(/(\w+):\s*'(\w+)'/g)].map((x) => [x[1], x[2]]));
  const toolFor: Record<string, string> = { count: 'update_stock', waste: 'log_wastage', draft: 'draft_purchase_order', approve: 'approve_order', reject: 'reject_order', place: 'place_order', receive: 'receive_goods' };
  for (const [op, tool] of Object.entries(toolFor)) assert.equal(server[op], minRoleOf(tool), op);
  assert.equal(minRoleOf('mark_delivered'), server.receive);
});

test('every tool has an argument guard', () => {
  for (const n of TOOL_NAMES) {
    assert.notEqual(parseArgs(n, {}), null, `${n} accepts {}`);
    assert.notEqual(parseArgs(n, undefined), null, `${n} accepts no arguments`);
    assert.equal(parseArgs(n, 'text'), null, `${n} refuses a string`);
    assert.equal(parseArgs(n, [1]), null, `${n} refuses an array`);
  }
  assert.equal(parseArgs('nope', {}), null);
  assert.deepEqual(parseArgs('get_stock', { item: 42, extra: true }), { item: '42' });
  assert.deepEqual(parseArgs('place_order', { po_id: 1003 }), { po_id: '1003' });
  assert.deepEqual(parseArgs('mark_delivered', { po_id: 'PO-1', on_time: 'false' }), { po_id: 'PO-1', on_time: false });
  assert.equal(parseArgs('mark_delivered', { on_time: 'sometimes' }), null);
  assert.equal(parseArgs('update_stock', { updates: [{ qty: 1 }] }), null);
  assert.equal(parseArgs('log_wastage', { items: [{ item: 'x', reason: 5 }] }) !== null, true);
  assert.equal(parseArgs('log_wastage', { items: [{ item: 'x', reason: {} }] }), null);
});

test('places-tool keeps the names live.ts spreads in', () => {
  assert.deepEqual(placesDeclarations.map((d) => d.name), ['find_suppliers']);
  assert.equal(typeof placesTools.find_suppliers, 'function');
  assert.ok(Object.keys(REGISTRY).includes('find_suppliers'));
});
