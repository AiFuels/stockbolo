import { layouts, type Footprint } from './layout';
import type { Venue } from './themes';
import type { Group } from 'three';
import { ball, cyl, group, rod, tag } from './kit';

type Point = { x: number; z: number };
const ginger = '#f78b30';
const stripe = '#a54720';
const cream = '#fff1d1';
const ink = '#321f21';

function clear(x: number, z: number, fixtures: Footprint[]) {
  if (x < -7.4 || x > 3.6 || z < -.5 || z > 5.15 || (x > -2.65 && z < 1.98)) return false;
  return !fixtures.some(([cx,cz,rx,rz]) => Math.abs(x-cx) < rx+.22 && Math.abs(z-cz) < rz+.22);
}

// Search a small grid only when the owner clicks. Retain the closest reachable
// point even for taps underneath the counter or between the stools.
function route(start: Point, goal: Point, fixtures: Footprint[]) {
  const queue = [{ x: start.x, z: start.z, from: -1 }];
  const visited = new Set<string>();
  let best = 0;
  let distance = Infinity;
  for (let i = 0; i < queue.length; i++) {
    const { x, z } = queue[i];
    const d = Math.hypot(goal.x - x, goal.z - z);
    if (d < distance) {
      distance = d;
      best = i;
      if (d < .07) break;
    }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = (Math.round(x * 8) + dx) / 8;
      const nz = (Math.round(z * 8) + dz) / 8;
      const key = nx + ':' + nz;
      if (visited.has(key) || !clear(nx, nz, fixtures)) continue;
      visited.add(key);
      queue.push({ x: nx, z: nz, from: i });
    }
  }
  const path: Point[] = [];
  for (let i = best; i > 0; i = queue[i].from) path.push(queue[i]);
  return path;
}

function canCross(a: Point, b: Point, fixtures: Footprint[]) {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / .09);
  for (let i = 1; i < steps; i++) {
    if (!clear(a.x + (b.x - a.x) * i / steps, a.z + (b.z - a.z) * i / steps, fixtures)) return false;
  }
  return true;
}

function pivot(parent: Group, x: number, y: number, z: number) {
  const node = group(parent, x, y, z);
  node.userData.moving = true;
  return node;
}

export function createCat(parent: Group) {
  const cat = pivot(parent, -2.4, .034, 2.2);
  cat.rotation.y = .46;
  tag(cat, 'pet', 'Pet the café cat');
  const torso = pivot(cat, 0, .283, 0);
  ball(torso, ginger, 0, 0, -.038, .197, .185, .33);
  ball(torso, cream, 0, -.019, .137, .164, .18, .164);
  for (const z of [-.203, -.085, .035]) {
    ball(torso, stripe, 0, .065, z, .189 - z * z, .129 - z * z, .031);
  }
  cyl(torso, '#006e63', 0, .119, .175, .168, .174, .058);
  ball(torso, '#ffc341', 0, .082, .346, .043);

  const head = pivot(torso, 0, .234, .205);
  ball(head, ginger, 0, 0, 0, .253, .214, .206);
  const eyes = pivot(head, 0, .009, 0);
  for (const s of [-1, 1]) {
    const ear = group(head, .162 * s, .172, -.015);
    ear.rotation.z = -.29 * s;
    cyl(ear, ginger, 0, .022, 0, .012, .125, .208, 4).scale.z *= .7;
    cyl(ear, '#e5886e', 0, .022, .04, .005, .08, .145, 4).scale.z *= .79;
    ball(eyes, ink, s * .102, 0, .184, .036, .045, .021);
    ball(eyes, '#fffaf5', s * .102 - .006, .015, .204, .01);
    ball(head, cream, s * .048, -.064, .177, .076, .065, .044);
    for (const offset of [-1, 1]) {
      rod(head, cream, [s * .11, -.061, .192], [s * .294, -.064 + offset * .042, .128], .006);
      ball(head, stripe, s * .227, offset * .039, .036, .025, .018, .082);
    }
  }
  for (const x of [-.066, 0, .066]) {
    ball(head, stripe, x, .156, .116, .021, .081, .033).rotation.x = -.73;
  }
  ball(head, '#7e392a', 0, -.041, .221, .033, .021, .019);
  const paws = [-1, 1].flatMap(side => [-1, 1].map(end => {
    const limb = pivot(cat, side * .108, .264, end * .184);
    cyl(limb, ginger, 0, -.11, 0, .069, .054, .188, 8);
    ball(limb, cream, 0, -.208, .02, .07, .054, .092);
    return { limb, phase: side * end };
  }));
  const tail = pivot(torso, 0, -.017, -.276);
  rod(tail, ginger, [0,0,0], [0,.127,-.187], .051);
  rod(tail, stripe, [0,.113,-.177], [0,.245,-.216], .052);
  rod(tail, ginger, [0,.231,-.216], [0,.386,-.193], .053);
  rod(tail, stripe, [0,.375,-.193], [.03,.439,-.151], .054);
  ball(tail, cream, .05, .441, -.129, .055, .055, .077);

  let venue: Venue = 'courtyard';
  let path: Point[] = [];
  let last = 0;
  let touched = -Infinity;
  let steps = 0;
  function go(x: number, z: number) {
    const start = { x: cat.position.x, z: cat.position.z };
    const reversed = route(start, { x, z }, layouts[venue].furniture);
    path = [];
    // String-pull over the grid so the cat walks smooth diagonals.
    let at = start;
    while (reversed.length) {
      const index = reversed.findIndex(point => canCross(at, point, layouts[venue].furniture));
      at = reversed[Math.max(0, index)];
      path.push(at);
      reversed.length = Math.max(0, index);
    }
    touched = -Infinity;
  }
  function update(t: number, reduced: boolean) {
    const dt = Math.min(.09, t - last);
    last = t;
    const time = reduced ? 0 : t;
    const age = t - touched;
    const hop = !reduced && age < .54 ? Math.sin(Math.PI * age / .54) : 0;
    const happy = !reduced && age < 1.5;
    const point = reduced ? path.at(-1) : path[0];
    if (point) {
      const dx = point.x - cat.position.x;
      const dz = point.z - cat.position.z;
      const distance = Math.hypot(dx, dz);
      const stride = reduced ? distance : Math.min(distance, dt * 1.94);
      cat.rotation.y = Math.atan2(dx, dz);
      if (distance > 0) {
        cat.position.x += dx * stride / distance;
        cat.position.z += dz * stride / distance;
      }
      steps += stride * 13;
      if (stride === distance) path.splice(0, reduced ? path.length : 1);
    }
    const walk = point && !reduced ? Math.sin(steps) : 0;
    const rug = venue === 'courtyard' && Math.abs(cat.position.x) < 2.825 && cat.position.z < 2.62;
    cat.position.y = (rug ? .034 : 0) + .017 * Math.abs(walk) + .26 * hop;
    for (const { limb, phase } of paws) limb.rotation.x = phase * walk * .59 + hop * .41;
    torso.rotation.x = -.225 * hop;
    head.rotation.x = (point ? -.08 : -.36) + .038 * Math.sin(time * 2.4) - .16 * hop;
    head.rotation.y = point ? 0 : .23 * Math.sin(time * 1.25);
    head.rotation.z = happy ? .22 * Math.sin(time * 8) : 0;
    eyes.scale.y = happy ? .13 : 1 - .91 * Math.max(0, 1 - Math.abs((time % 3.7) - 3.45) / .083);
    tail.rotation.z = happy ? .8 * Math.sin(time * 12) : .44 * Math.sin(time * 2.34);
  }
  update(0, true);
  function setLayout(key: Venue) {
    venue = key;
    path = [];
    touched = -Infinity;
    cat.position.set(-2.4,0,2.2);
    cat.rotation.y = .46;
  }
  return { update, go, setLayout, pet() { path = []; touched = last; } };
}
