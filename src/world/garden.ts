import * as THREE from 'three';
import { ball, box, cyl, group, material, rod, tag } from './kit';

const tau = Math.PI * 2;
const leaf = ['#275f40', '#568844', '#89b94f'];
const blossoms = ['#c83269', '#ef6685', '#ffac27', '#ff692a'];

// The little differences in the masonry, leaves and trees stay put between visits.
function seededRandom() {
  let seed = 137;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function mesh(parent: THREE.Group, shape: THREE.BufferGeometry, color: string) {
  const object = new THREE.Mesh(shape, material(color));
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}

// A curved blade with a centre fold and tapered tip. Alternate notches give
// the big coconut leaves their split edges.
function bladeShape(palm: boolean) {
  const steps = palm ? 14 : 4;
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const width = (.02 + Math.sin(Math.PI * u)) * (palm && i % 2 ? .64 : 1);
    const rise = palm ? Math.sin(u * Math.PI) * .28 - .32 * u * u : 1.7 * u - u * u;
    const edge = rise - .1 * width;
    position.push(u, edge, -width, u, rise, 0, u, edge, width);
    if (i === steps) continue;
    for (let j = i * 3; j <= i * 3 + 1; j++) {
      index.push(j, j + 1, j + 3, j + 1, j + 4, j + 3);
    }
  }
  const front = new THREE.BufferGeometry();
  front.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  front.setIndex(index);
  front.computeVertexNormals();
  return front;
}

const shrubLeaf = bladeShape(false);
const coconutLeaf = bladeShape(true);
const bud = new THREE.IcosahedronGeometry(1, 0);
const crown = new THREE.IcosahedronGeometry(1, 1);

function tuft(parent: THREE.Group, x: number, z: number, size: number, count: number) {
  for (let i = 0; i < count; i++) {
    const blade = mesh(parent, shrubLeaf, leaf[i % leaf.length]);
    blade.position.set(x, -.055, z);
    blade.scale.set(size * (.72 + (i % 3) * .13), size * (.76 + .65 * (i % 2)), size * .18);
    blade.rotation.y = (i / count) * tau + x;
  }
}

function rounded(parent: THREE.Group, color: string, x: number, y: number, z: number, size: number) {
  const form = mesh(parent, size < .32 ? bud : crown, color);
  form.position.set(x, y, z);
  form.scale.set(size, size * .82, size);
  form.rotation.y = x * 5;
  return form;
}

function palm(parent: THREE.Group, x: number, z: number, height: number) {
  const tree = group(parent, x, -.1, z);
  const direction = x < 0 ? 1 : -1;
  const trunkX = (u: number) => direction * (.6 * u * u + .15 * u);
  for (let i = 0; i < 9; i++) {
    const t = i / 9;
    const segment = cyl(tree, i % 2 ? '#98623e' : '#ac7544', trunkX(t + .055),
      height * (t + .055), 0, .25 - .135 * t, .27 - .135 * t, height / 8.55, 9);
    segment.rotation.z = -direction * (.15 + t * 1.2) / height;
  }
  const top = group(tree, trunkX(1), height, 0);
  for (let i = 0; i < 10; i++) {
    const frond = mesh(top, coconutLeaf, leaf[i % 3]);
    frond.scale.set(2.15 - .37 * (i % 3), 1.9, .43);
    frond.rotation.order = 'YXZ';
    frond.rotation.y = i * 2.4;
    frond.rotation.z = (i % 3) * .3 - .23;
  }
  for (let i = 0; i < 5; i++) {
    rounded(top, i % 2 ? '#a17a24' : '#bf9834', .23 * Math.cos(i * 1.26), -.18, .23 * Math.sin(i * 1.26), .2);
  }
}

function mango(parent: THREE.Group, x: number, z: number, size: number) {
  const tree = group(parent, x, -.1, z);
  tree.scale.setScalar(size);
  cyl(tree, '#785134', 0, 1.12, 0, .19, .36, 2.38, 8);
  for (let i = 0; i < 5; i++) {
    const dx = Math.cos(i * tau / 5);
    const dz = Math.sin(i * tau / 5);
    rod(tree, '#785134', [0, 1.32, 0], [dx * .92, 2.55, dz * .92], .13);
    rounded(tree, leaf[i % 2], dx, 2.6 + (i % 2) * .32, dz, 1.28);
    rounded(tree, leaf[1 + (i % 2)], dx * .65, 3.55, dz * .65, 1.15);
    for (let k = 0; k < 2; k++) {
      rounded(tree, k ? '#ee8927' : '#f7bd37', dx * 1.97 + k * .14, 2.08 + k * .21, dz * 1.97, .125).scale.y = .17;
    }
  }
  rounded(tree, '#8db74e', 0, 4.05, 0, 1.08);
}

function lamp(parent: THREE.Group, x: number, z: number) {
  const stand = group(parent, x, 0, z);
  cyl(stand, '#654025', 0, .35, 0, .095, .12, .7, 8);
  cyl(stand, '#9c612c', 0, .68, 0, .26, .16, .13, 6);
  cyl(stand, '#ffdf83', 0, .94, 0, .205, .19, .42, 6);
  cyl(stand, '#8c4c29', 0, 1.24, 0, .04, .305, .23, 6);
  for (let i = 0; i < 6; i++) {
    cyl(stand, '#7d4623', Math.sin(i * tau / 6) * .2, .94, Math.cos(i * tau / 6) * .2, .019, .019, .44, 5);
  }
  rounded(stand, '#eba340', 0, 1.39, 0, .066);
}

function lilyPond(parent: THREE.Group) {
  const pond = group(parent, -5.4, -.04, 7.42);
  tag(pond, 'garden', 'Lotus pond');
  cyl(pond, '#b2a060', 0, -.02, 0, 2.85, 2.91, .1, 24).scale.z *= .59;
  cyl(pond, '#3c9e90', 0, .031, 0, 2.67, 2.8, .028, 24).scale.z *= .58;
  for (let i = 0; i < 24; i++) {
    const angle = i * tau / 24;
    const edge = rounded(pond, ['#a58d70', '#968775', '#bfac84'][i % 3],
      2.72 * Math.cos(angle), .026, 1.57 * Math.sin(angle), .31 + (i % 2) * .09);
    edge.scale.y *= .6;
  }
  for (const [x, z, size] of [[-1.22, -.36, .52], [-1.87, .13, .34], [1.09, .54, .46], [1.52, -.04, .3], [.51, .89, .28]]) {
    cyl(pond, '#74ae58', x, .054, z, size, size, .03, 12).scale.z *= .84;
    if (size < .4) continue;
    for (let i = 0; i < 7; i++) {
      const angle = i * tau / 7;
      const petal = rounded(pond, i % 2 ? '#ffd7d0' : '#ef6685',
        x + .11 * Math.cos(angle), .16, z + .11 * Math.sin(angle), .085);
      petal.scale.y = .17;
      petal.rotation.order = 'YXZ';
      petal.rotation.y = -angle;
      petal.rotation.z = -.88;
    }
    rounded(pond, '#ffac27', x, .18, z, .095);
  }
  for (let i = 0; i < 9; i++) {
    box(pond, '#9cd6ba', Math.sin(i * 2.7) * .8, .054, .85 * Math.cos(i * 1.3), .11 + (i % 3) * .1, .012, .04);
  }
}

function chicken(parent: THREE.Group, isHen: boolean) {
  const bird = group(parent);
  bird.userData.moving = true;
  tag(bird, 'chick', isHen ? 'Garden hen' : 'Little chick');
  const feather = isHen ? '#fff5d7' : '#ffcc43';
  const head = group(bird, 0, .43, .13);
  head.userData.moving = true;
  ball(bird, feather, 0, .29, 0, .2, .198, .26);
  ball(head, feather, 0, 0, 0, .184, .186, .176);
  cyl(head, '#ec731a', 0, -.027, .185, .005, .071, .138, 6).rotation.x = Math.PI / 2;
  if (isHen) {
    for (let i = -1; i < 2; i++) {
      ball(head, '#cd412b', 0, .185 - .025 * Math.abs(i), i * .078, .046, .082, .058);
    }
    ball(bird, '#dfae74', 0, .368, -.21, .13, .158, .084).rotation.x = -.62;
  }
  const legs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    ball(head, '#271b19', side * .105, .017, .142, .028);
    ball(bird, isHen ? '#e9c99b' : '#f6a82c', .173 * side, .3, -.02, .065, .108, .164);
    const leg = group(bird, .078 * side, .16, 0);
    leg.userData.moving = true;
    cyl(leg, '#e98b2c', 0, -.067, 0, .02, .02, .134, 6);
    box(leg, '#ee933b', 0, -.127, .031, .068, .03, .117);
    legs.push(leg);
  }
  bird.scale.setScalar(isHen ? 1.18 : .81);
  return (time: number) => {
    const phase = time * .39 - (isHen ? 0 : .54);
    const step = phase * 37;
    bird.position.set(1.82 + 1.16 * Math.sin(phase), -.09 + .024 * Math.abs(Math.sin(step)), 6.32 + .48 * Math.sin(2 * phase));
    bird.rotation.y = Math.atan2(1.16 * Math.cos(phase), .96 * Math.cos(2 * phase));
    head.rotation.x = .69 * Math.pow(Math.max(0, Math.sin(phase * 5)), 10);
    for (let i = 0; i < 2; i++) legs[i].rotation.x = (i ? .49 : -.49) * Math.sin(step);
  };
}

export function buildGarden(parent: THREE.Group) {
  const random = seededRandom();
  const lawn = group(parent);
  tag(lawn, 'walk', 'Garden path');
  box(lawn, '#849f4b', 0, -.26, 0, 180, .36, 180).castShadow = false;

  const hills = group(parent);
  tag(hills, 'time', 'Hillside');
  for (let i = 0; i < 19; i++) {
    const a = i * tau / 19;
    const hill = rounded(hills, ['#709853', '#7ca758', '#517f51'][i % 3], Math.cos(a) * 31, -1, Math.sin(a) * 31, 1);
    hill.scale.set(11 + random() * 4, 5 + random() * 6, 10 + random() * 4);
    hill.castShadow = false;
  }

  const lane = group(parent);
  tag(lane, 'suppliers', 'Delivery lane');
  box(lane, '#987b5e', 6.15, -.083, 6.5, 4.31, .11, 23.02);
  const stones = ['#d5b389', '#c9a578', '#c7a482', '#e0c096', '#bc9877'];
  for (let row = 0; row < 46; row++) {
    const half = row % 2;
    const width = 4.3 / 6;
    for (let i = 0; i < 6 + half; i++) {
      const left = Math.max(0, i - .5 * half) * width;
      const right = Math.min(6, i + 1 - .5 * half) * width;
      const stone = cyl(lane, stones[Math.floor(random() * stones.length)], 4 + (left + right) / 2, -.035,
        -4.75 + .5 * row, 1, 1.04, .059 + .012 * random(), 8);
      stone.scale.set((right - left) * .53, stone.scale.y, .262);
      stone.rotation.y = Math.PI / 8;
    }
  }
  for (let i = 0; i < 15; i++) {
    const stone = cyl(lawn, stones[i % 5], -1 + Math.sin(i * .65) * .47, -.047,
      5.82 + i * .67, .76, .85, .104, 8);
    stone.rotation.y = random() * .4;
    stone.scale.z = .302;
  }

  const plants = group(parent);
  tag(plants, 'garden', 'Courtyard garden');
  for (const [x, z, height] of [[-9.52, 2.94, 3.87], [-8.04, -6.23, 5.86], [3.55, -6.35, 5.45], [10.36, -.6, 4.52], [13, -8, 6.5]]) {
    palm(plants, x, z, height);
  }
  for (const [x, z, scale] of [[-10.92, -1.4, 1.14], [-9.8, -6.4, 1.18], [-4.8, -7.15, .99], [-.4, -7.7, 1.12],
    [6.9, -7.86, 1.12], [10.95, -4.46, 1.26], [12, 4.42, .93], [-13, 6.5, .84], [15, 10, .87], [-14, 12, .77]]) {
    mango(plants, x, z, scale);
  }

  for (const side of [-1, 1]) {
    const x = side * 8.83;
    for (let i = 0; i <= 10; i++) {
      const z = -6 + i * 1.37;
      box(plants, '#90512d', x, .43, z, .16, 1.04, .16);
      cyl(plants, '#c8803f', x, 1, z, .05, .166, .18, 4).rotation.y = Math.PI / 4;
      if (i === 10) continue;
      for (const y of [.34, .74]) box(plants, '#b27a42', x, y, z + .68, .112, .122, 1.39);
    }
  }
  const lights = group(parent);
  tag(lights, 'lights', 'Garden lanterns');
  for (const [x, z] of [[-8.4, 4.92], [-2.32, 5.9], [3.67, 5.93], [8.55, 3.35], [8.55, -2.13]]) lamp(lights, x, z);

  // Separate planting beds keep leaves away from the entry and vehicle path.
  for (const [x, z, dx, dz, count] of [
    [-8.7, -4.6, 0, .61, 18], [8.87, -4.75, .035, .57, 24], [-8.15, 5.72, .54, 0, 11],
    [-9.6, -5.64, .67, 0, 29], [-9.1, 9.21, .57, 0, 13], [.25, 8.53, .55, -.1, 7],
  ]) {
    for (let i = 0; i < count; i++) {
      const px = x + dx * i + random() * .31 - .15;
      const pz = z + dz * i + random() * .31 - .15;
      const size = .36 + random() * .35;
      tuft(plants, px, pz, size, 6);
      if (i % 3 === 1) continue;
      const color = blossoms[(i + (z > 0 ? 2 : 0)) % 4];
      for (let j = 0; j < 5; j++) {
        const a = j * 2.4;
        rounded(plants, color, px + Math.cos(a) * size * .32, size * (.58 + random() * .32),
          pz + Math.sin(a) * size * .31, .075 + random() * .064);
      }
    }
  }
  for (let i = 0; i < 65; i++) {
    const x = (i % 2 ? -1 : 1) * (9.47 + random() * 5);
    const z = random() * 18 - 7;
    rounded(plants, leaf[i % 3], x, .24, z, .53 + random() * .65);
  }
  for (let i = 0; i < 120; i++) {
    const x = -10 + random() * 21;
    const z = 5.6 + random() * 9;
    if (x > 3.92 && x < 8.42 || x > -2.24 && x < .05 || x < -2.48 && z < 9) continue;
    tuft(plants, x, z, .16 + .17 * random(), 3);
  }
  // A low verge beyond the cart wheels. The path and pond interrupt the
  // planting, leaving a gap in the hedge for the chickens to forage.
  for (const side of [-1, 1]) {
    const x = side < 0 ? 3.85 : 8.47;
    for (let i = 0; i < 21; i++) {
      const z = i * .79 - 4.48;
      if (side < 0 && z < 5.5) continue;
      const rock = rounded(plants, stones[i % stones.length], x, -.044, z, .145 + random() * .049);
      rock.scale.y *= .76;
      rock.scale.z *= 1.5;
      if (i % 3 !== 0) tuft(plants, x + side * .05, z + .29, .22 + random() * .2, 5);
    }
  }
  for (let i = 0; i < 55; i++) {
    const x = -8.48 + 12.12 * random();
    const z = 5.78 + 4.67 * random();
    if (x > -2.28 && x < .03 || Math.hypot((x + 5.4) / 2.88, (z - 7.42) / 1.7) < 1.04) continue;
    const color = ['#fff4c6', '#ffac27', '#ffd7d0'][i % 3];
    for (let j = 0; j < 3; j++) {
      const dx = x + .25 * Math.sin(i + j * 1.9);
      const dz = z + .15 * Math.cos(i + j * 1.9);
      const petals = cyl(plants, color, dx, -.043, dz, .055, .033, .038, 6);
      petals.rotation.y = j;
      cyl(plants, '#e78324', dx, -.019, dz, .024, .026, .011, 5);
    }
    tuft(plants, x, z, .17, 3);
  }
  lilyPond(plants);
  const hen = chicken(parent, true);
  const chick = chicken(parent, false);
  return (time: number, reduced: boolean) => {
    hen(reduced ? 0 : time);
    chick(reduced ? 0 : time);
  };
}
