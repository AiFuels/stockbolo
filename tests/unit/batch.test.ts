// batch(): buckets by (pivot, casts a shadow, needs both sides), picks the
// narrowest index type, never re-merges, and its fast raycast agrees with three's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, CylinderGeometry, DoubleSide, FrontSide, Group, Mesh, MeshLambertMaterial, Raycaster, Vector3 } from 'three';
import { batch, indexArray, isOpen } from '../../src/world/batch';
import { ball, box, group, tag } from '../../src/world/kit';
import { stockKey } from '../../src/world/pantry';

const merged = (root: Group) => {
  const out: Mesh<BufferGeometry, MeshLambertMaterial>[] = [];
  root.traverse(node => { if (node instanceof Mesh && node.userData.runs) out.push(node as Mesh<BufferGeometry, MeshLambertMaterial>); });
  return out;
};

test('parts are bucketed by pivot, shadow casting and sidedness', () => {
  const root = new Group();
  const stall = group(root);
  tag(stall, 'theme', 'Stall');
  box(stall, '#ff0000', 0, 0, 0, 1, 1, 1);
  box(stall, '#00ff00', 2, 0, 0, 1, 1, 1);
  box(stall, '#0000ff', 0, -1, 0, 9, .1, 9).castShadow = false;
  const cloth = new Mesh(new CylinderGeometry(.1, 1, 1, 3, 1, true), new MeshLambertMaterial());
  cloth.castShadow = true;
  stall.add(cloth);
  box(root, '#ffffff', 5, 0, 0, 1, 1, 1);

  const meshes = batch(root);
  assert.equal(meshes.length, 4);
  const onStall = merged(stall).filter(m => m.parent === stall);
  assert.equal(onStall.length, 3);
  const kinds = onStall.map(m => `${m.castShadow ? 'cast' : 'none'}/${m.material.side === DoubleSide ? 'double' : 'front'}`).sort();
  assert.deepEqual(kinds, ['cast/double', 'cast/front', 'none/front']);
  // The two casting boxes share one draw.
  const solid = onStall.find(m => m.castShadow && m.material.side === FrontSide)!;
  assert.equal(solid.userData.runs.length, 2);
  assert.equal(merged(root).filter(m => m.parent === root).length, 1);
});

test('anything under a moving node never casts, and actors can opt out wholesale', () => {
  const root = new Group();
  const arm = group(root);
  arm.userData.moving = true;
  box(arm, '#ff0000', 0, 0, 0, 1, 1, 1);
  const hand = group(arm);
  tag(hand, 'greet', 'Wave');
  box(hand, '#00ff00', 0, 1, 0, .2, .2, .2);
  batch(root);
  for (const mesh of merged(root)) assert.equal(mesh.castShadow, false);

  const actors = new Group();
  box(actors, '#ff0000', 0, 0, 0, 1, 1, 1);
  batch(actors, { shadows: false });
  assert.equal(merged(actors)[0].castShadow, false);
});

test('index width: Uint16 up to 65,535 vertices, Uint32 beyond', () => {
  assert.ok(indexArray(65535, 3) instanceof Uint16Array);
  assert.ok(indexArray(65536, 3) instanceof Uint32Array);

  const small = new Group();
  for (let i = 0; i < 10; i++) ball(small, '#ffffff', i, 0, 0, .5);
  batch(small);
  assert.ok(merged(small)[0].geometry.index!.array instanceof Uint16Array);

  const large = new Group();
  for (let i = 0; i < 800; i++) ball(large, '#ffffff', i % 40, 0, Math.floor(i / 40), .4);
  batch(large);
  const geo = merged(large)[0].geometry;
  assert.ok(geo.attributes.position.count > 65535);
  assert.ok(geo.index!.array instanceof Uint32Array);
});

test('batching again leaves merged meshes alone and only merges new parts', () => {
  const root = new Group();
  const shelf = group(root);
  tag(shelf, 'inventory', 'Shelves');
  box(shelf, '#ff0000', 0, 0, 0, 1, 1, 1);
  batch(root);
  const before = merged(root);
  const bay = group(shelf);
  tag(bay, 'item:1', 'Rice');
  box(bay, '#00ff00', 0, 1, 0, .3, .3, .3);
  batch(root);
  const after = merged(root);
  assert.equal(after.length, before.length + 1);
  assert.ok(before.every(mesh => after.includes(mesh)));
});

test('merged raycast finds the same nearest surface as three.js', () => {
  const root = new Group();
  const pivot = group(root, 1, 0, -2);
  pivot.rotation.y = .7;
  pivot.scale.set(1, 2, 1);
  tag(pivot, 'cook', 'Stove');
  for (let i = 0; i < 40; i++) box(pivot, '#ff0000', (i % 8) - 4, (i % 3) * .5, Math.floor(i / 8) - 2, .6, .6, .6, i % 2 ? .1 : 0);
  batch(root);
  root.updateMatrixWorld(true);
  const [mesh] = merged(root);
  const ray = new Raycaster();
  let hits = 0;
  for (let i = 0; i < 200; i++) {
    const origin = new Vector3((i % 20) / 2 - 5, 10, Math.floor(i / 20) / 2 - 3);
    ray.set(origin, new Vector3(.05, -1, .02).normalize());
    const fast = ray.intersectObject(mesh, false)[0];
    const slow = Mesh.prototype.raycast;
    const reference: { distance: number }[] = [];
    slow.call(mesh, ray, reference as never);
    reference.sort((a, b) => a.distance - b.distance);
    if (!reference.length) { assert.equal(fast, undefined); continue; }
    hits++;
    assert.ok(fast, `ray ${i} missed`);
    assert.ok(Math.abs(fast.distance - reference[0].distance) < 1e-4, `ray ${i}: ${fast.distance} vs ${reference[0].distance}`);
  }
  assert.ok(hits > 20);
});

test('open geometry is detected for double-sided buckets', () => {
  const material = new MeshLambertMaterial();
  assert.equal(isOpen(new Mesh(new CylinderGeometry(1, 1, 1, 8), material)), false);
  assert.equal(isOpen(new Mesh(new CylinderGeometry(1, 1, 1, 8, 1, true), material)), true);
  assert.equal(isOpen(new Mesh(new BufferGeometry(), material)), true);
});

test('the shelves key changes with anything they show, not with a new array', () => {
  const items = [{ id: 'a', name: 'Rice', stock: 3, unit: 'kg', reorder: 2 }];
  assert.equal(stockKey(items), stockKey(items.map(i => ({ ...i }))));
  for (const change of [{ stock: 4 }, { name: 'Basmati' }, { unit: 'g' }, { reorder: 5 }]) {
    assert.notEqual(stockKey(items), stockKey([{ ...items[0], ...change }]));
  }
});
