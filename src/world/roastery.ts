import * as T from 'three';
import { ball, box, cyl, group, material, rod, tag } from './kit';

const stone = '#c8c6bf';
const slab = '#dad7cf';
const mortar = '#84837e';
const steel = '#262934';
const silver = '#acb8bf';
const cobalt = '#1649cf';
const ink = '#112e82';
const birch = '#d69b60';
const veneer = '#ad7143';
const porcelain = '#fff6e4';
const leather = '#c6622f';
const brass = '#cf9143';
const bulb = '#ffdf83';
const coffee = '#421f17';
const tau = Math.PI * 2;

function terrazzo(parent: T.Group) {
  const floor = group(parent, -2, 0, .45);
  tag(floor, 'walk', 'Terrazzo floor');
  box(floor, mortar, 0, -.21, 0, 12, .36, 9.9);
  for (let ix = 0; ix < 6; ix++) {
    for (let iz = 0; iz < 5; iz++) {
      box(floor, ['#cdc9c1', '#d4d0c7', '#cfcbc2'][(ix * 3 + iz * 5 + ix * iz) % 3],
        ix * 2 - 5, -.046, iz * 1.98 - 3.96, 1.988, .092, 1.968);
    }
  }
  // A single, reproducible aggregate surface, baked with the floor at batch time.
  let seed = 345;
  function sample() {
    seed = Math.imul(seed, 16807) >>> 0;
    return seed / 4294967296;
  }
  const aggregate = ['#979594', '#ece5db', '#b49d87', '#acaeaa', '#edebe6', '#737a83'];
  for (let i = 0; i < 820; i++) {
    const chip = cyl(floor, aggregate[i % aggregate.length], 11.96 * (sample() - .5), .001,
      9.85 * (sample() - .5), .015 + sample() * .04, .01, .003, 3 + i % 3);
    chip.rotation.y = sample() * tau;
    chip.scale.z *= .65;
  }
  box(floor, steel, 0, -.183, 4.953, 12, .1, .025);
  box(floor, cobalt, 0, -.305, 4.953, 12, .054, .025);
}

function portal(parent: T.Group) {
  const frame = group(parent, -1.66, 2.53, -4.57);
  tag(frame, 'time', 'Daylight through the oculus');
  const arch = new T.Shape();
  arch.moveTo(-2.14, -2.54);
  arch.lineTo(2.14, -2.54);
  arch.lineTo(2.14, 1.89);
  arch.lineTo(-2.14, 1.89);
  arch.closePath();
  const aperture = new T.Path();
  aperture.absarc(0, 0, 1.54, 0, tau, true);
  arch.holes.push(aperture);
  frame.add(Object.assign(new T.Mesh(new T.ExtrudeGeometry(arch, { depth: .42, bevelEnabled: false, curveSegments: 30 }), material(stone)), { castShadow: true }));
  for (const x of [-1.91, 1.91]) {
    for (let y = -2.25; y < 1.9; y += .87) {
      cyl(frame, mortar, x, y, .42, .046, .046, .012, 10).rotation.x = Math.PI / 2;
    }
  }
  const collar = new T.Mesh(new T.TorusGeometry(1.518, .055, 8, 56), material(steel));
  collar.position.z = .405;
  collar.castShadow = true;
  frame.add(collar);

  // The two blue cast-metal halves of a coffee seed are suspended in the opening.
  const emblem = group(frame, 0, .03, .18);
  tag(emblem, 'theme', 'Roastery emblem');
  rod(emblem, steel, [0, -1.56, 0], [0, 1.56, 0], .027);
  for (const sign of [-1, 1]) {
    const half = new T.Shape();
    half.moveTo(-.04, -.87);
    half.bezierCurveTo(-.89, -.73, -.87, .66, -.04, .87);
    half.bezierCurveTo(-.37, .15, .23, -.2, -.04, -.87);
    const seed = new T.Mesh(new T.ExtrudeGeometry(half, {
      depth: .14, bevelEnabled: true, bevelSegments: 2, bevelThickness: .023, bevelSize: .015, curveSegments: 18,
    }), material(cobalt));
    seed.castShadow = true;
    seed.rotation.z = .66 + (sign > 0 ? Math.PI : 0);
    emblem.add(seed);
  }
  const rim = new T.Mesh(new T.TorusGeometry(1.455, .025, 6, 56), material(bulb));
  rim.position.z = .36;
  rim.castShadow = true;
  frame.add(rim);
}

function facade(parent: T.Group) {
  const wall = group(parent);
  tag(wall, 'inventory', 'Coffee store');
  box(wall, mortar, -5.9, 1.88, -4.47, 4.2, 3.76, .17);
  for (let i = 0; i < 3; i++) {
    const x = -7.3 + i * 1.4;
    for (let row = 0; row < 2; row++) {
      const y = .94 + row * 1.88;
      box(wall, row === i ? stone : '#bdbeb8', x, y, -4.29, 1.388, 1.866, .2);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        cyl(wall, mortar, x + sx * .48, y + sy * .68, -4.188, .043, .043, .012, 8).rotation.x = Math.PI / 2;
      }
    }
  }
  box(wall, slab, -5.92, 3.77, -3.83, 4.48, .31, 1.54);
  box(wall, stone, -7.86, 1.87, -3.2, .29, 3.74, 2.25);
  box(wall, mortar, -5.85, 3.57, -3.36, 3.96, .12, .17);
  const lights = group(wall);
  tag(lights, 'lights', 'Switch lighting');
  box(lights, bulb, -5.85, 3.58, -3.26, 3.88, .065, .06);
  portal(parent);

  const glazing = group(parent);
  tag(glazing, 'time', 'Steel windows');
  box(glazing, slab, 2.25, 3.85, -4, 3.56, .34, 1.33);
  for (const x of [.62, 3.83]) box(glazing, stone, x, 1.9, -4.26, .3, 3.8, .54);
  for (let col = 0; col <= 4; col++) {
    box(glazing, steel, .77 + col * .738, 1.88, -4.25, .055, 3.7, .09);
  }
  for (let row = 0; row <= 4; row++) {
    box(glazing, steel, 2.23, .12 + row * .89, -4.25, 3.04, .066, .094);
  }
  for (let i = 0; i < 7; i++) {
    const fin = box(glazing, i === 0 ? cobalt : slab, 3.82, 1.84, -3.85 + i * .305, .45, 3.68, .095);
    fin.rotation.y = -.57;
  }
  box(glazing, stone, 3.78, 3.86, -3.1, .56, .32, 2.69);

  // Cantilevered rail and a pair of folded-metal task lights.
  const rail = group(lights, -5.94, 0, 0);
  for (const z of [-.95, 4.38]) {
    cyl(rail, steel, -1.89, 1.65, z, .043, .043, 3.3, 8);
    rod(rail, steel, [-1.89, 3.26, z], [0, 3.26, z], .039);
  }
  rod(rail, steel, [0, 3.26, -.95], [0, 3.26, 4.38], .039);
  for (const z of [.26, 3.02]) {
    cyl(rail, steel, 0, 2.94, z, .019, .019, .64, 8);
    cyl(rail, cobalt, 0, 2.54, z, .11, .414, .228, 24);
    cyl(rail, ink, 0, 2.425, z, .416, .416, .025, 24);
    ball(rail, bulb, 0, 2.421, z, .145, .142, .145);
  }
}

function cup(parent: T.Group, x: number, y: number, z: number, color = porcelain) {
  const mug = group(parent, x, y, z);
  cyl(mug, color, 0, .023, 0, .197, .151, .04, 16);
  cyl(mug, color, 0, .126, 0, .126, .078, .185, 16);
  cyl(mug, coffee, 0, .219, 0, .108, .107, .008, 16);
  for (const sign of [-1, 1]) ball(mug, '#f6d6a9', sign * .025, .226, 0, .037, .006, .059).rotation.y = sign * .46;
  const handle = new T.Mesh(new T.TorusGeometry(.053, .016, 5, 12), material(color));
  handle.position.set(.13, .144, 0);
  handle.castShadow = true;
  mug.add(handle);
  return mug;
}

function espressoMachine(parent: T.Group) {
  const bar = group(parent, -1.34, 1.062, -.045);
  tag(bar, 'cook', 'Pull a double espresso', 'Pulling a double espresso');
  box(bar, ink, 0, .105, 0, 1.56, .18, .88, .06);
  box(bar, silver, 0, .197, .2, 1.38, .025, .48);
  box(bar, ink, 0, .452, -.24, 1.5, .66, .39, .055);
  box(bar, cobalt, 0, .81, 0, 1.65, .35, .83, .1);
  for (const side of [-1, 1]) {
    box(bar, cobalt, side * .746, .478, -.04, .143, .836, .756, .061);
    cyl(bar, steel, side * .554, .804, .404, .09, .09, .109).rotation.x = Math.PI / 2;
    cyl(bar, brass, side * .554, .804, .467, .051, .051, .022).rotation.x = Math.PI / 2;
    const x = side * .267;
    cyl(bar, silver, x, .586, .2, .144, .112, .13);
    rod(bar, steel, [x, .57, .243], [x + side * .147, .57, .545], .031);
    cup(bar, x, .209, .231);
    for (let j = 0; j < 3; j++) {
      box(bar, j === 1 ? bulb : porcelain, x + (j - 1) * .083, .8, .42, .056, .056, .025);
    }
  }
  for (let i = 0; i < 5; i++) {
    cyl(bar, porcelain, (i - 2) * .263, 1.072, -.111, .082, .114, .18);
  }
  for (const z of [-.34, .167]) rod(bar, silver, [-.68, 1.053, z], [.68, 1.053, z], .024);
  const pour = group(bar);
  pour.userData.moving = true;
  for (const x of [-.267, .267]) cyl(pour, '#aa572d', x, .481, .21, .019, .014, .159, 8);
  return pour;
}

function counter(parent: T.Group) {
  const bar = group(parent, 0, 0, 1);
  tag(bar, 'orders', 'Coffee bar');
  for (const [y, h, r, color] of [
    [.087, .174, .455, steel], [.521, .745, .496, veneer],
    [.95, .09, .573, cobalt], [1.025, .074, .58, slab],
  ] as const) {
    box(bar, color, 0, y, 0, 3.48, h, r * 2);
    for (const x of [-1.74, 1.74]) cyl(bar, color, x, y, 0, r, r, h, 36);
  }
  // Tambour cladding wraps continuously around both radiused ends.
  for (const sign of [-1, 1]) {
    for (let i = 0; i <= 32; i++) box(bar, birch, -1.728 + i * .108, .531, sign * .506, .082, .749, .038);
    for (let i = 1; i < 15; i++) {
      const a = i * Math.PI / 15;
      box(bar, birch, sign * (1.74 + .506 * Math.sin(a)), .531, .506 * Math.cos(a), .082, .749, .038).rotation.y = a * sign;
    }
  }
  const pour = espressoMachine(bar);
  const register = group(bar, .659, 1.062, .036);
  tag(register, 'orders', 'Review orders');
  register.rotation.y = -.21;
  box(register, steel, 0, .027, 0, .48, .05, .31);
  box(register, steel, 0, .164, -.053, .11, .31, .09);
  const screen = group(register, 0, .368, 0);
  screen.rotation.x = -.41;
  box(screen, steel, 0, 0, 0, .717, .482, .063, .029);
  box(screen, '#e6ecfa', 0, 0, .034, .653, .422, .009);
  box(screen, cobalt, -.208, 0, .042, .204, .398, .008);
  for (let i = 0; i < 4; i++) box(screen, '#7d8eaa', .085, .124 - i * .077, .042, .304 - i * .046, .031, .008);
  const bell = group(bar, -.162, 1.062, .214);
  tag(bell, 'bell', 'Ring the counter bell');
  cyl(bell, steel, 0, .034, 0, .176, .196, .073);
  ball(bell, brass, 0, .068, 0, .152, .141, .152);
  cyl(bell, steel, 0, .214, 0, .043, .027, .067);

  const tray = group(bar, 1.577, 1.062, 0);
  tag(tray, 'deliveries', 'Delivery tickets');
  box(tray, steel, 0, .044, 0, .692, .089, .56);
  const tickets = group(tray);
  tickets.userData.moving = true;
  for (let i = 0; i < 5; i++) {
    box(tickets, i % 2 ? cobalt : porcelain, 0, .102 + i * .023, 0, .58, .022, .454).rotation.y = i * .055;
  }
  return { pour, tickets };
}

function preparation(parent: T.Group) {
  const back = group(parent, -1.55, 0, -3.47);
  tag(back, 'cook', 'Grind fresh coffee');
  box(back, steel, 0, .5, 0, 4.12, .97, 1);
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * .68;
    box(back, birch, x, .527, .5, .656, .8, .049);
    box(back, steel, x, .85, .54, .237, .032, .043);
  }
  box(back, steel, 0, .998, 0, 4.26, .11, 1.14);
  for (const x of [-1.57, -.95]) {
    const grinder = group(back, x, 1.053, -.049);
    box(grinder, steel, 0, .059, 0, .47, .115, .554, .034);
    cyl(grinder, steel, 0, .38, -.079, .171, .201, .59);
    cyl(grinder, cobalt, 0, .617, -.079, .222, .219, .165);
    cyl(grinder, '#623727', 0, .927, -.079, .232, .115, .47, 12);
    cyl(grinder, steel, 0, 1.172, -.079, .242, .242, .053, 12);
    rod(grinder, silver, [0, .57, .124], [0, .422, .211], .064);
    cyl(grinder, silver, 0, .228, .157, .116, .092, .229);
  }
  // Filter bar with copper pour-over cones and clear separation between vessel and dripper.
  for (let i = 0; i < 3; i++) {
    const x = .026 + i * .52;
    cyl(back, '#77513a', x, 1.192, .147, .109, .2, .27);
    cyl(back, porcelain, x, 1.357, .147, .182, .182, .04);
    cyl(back, brass, x, 1.494, .147, .206, .051, .242);
    cyl(back, coffee, x, 1.62, .147, .17, .169, .01);
  }
  for (const z of [-.216, .185]) for (let i = 0; i < 3; i++) {
    cyl(back, i % 2 ? cobalt : porcelain, 1.737, 1.155 + i * .118, z, .166, .115, .196);
  }
}

function roaster(parent: T.Group) {
  const unit = group(parent, 2.03, 0, -3.08);
  tag(unit, 'cook', 'Roast coffee beans', 'Roasting a fresh batch');
  box(unit, steel, 0, .11, 0, 2.15, .22, 1.82, .08);
  box(unit, ink, .18, .74, -.21, 1.28, 1.17, 1.14, .09);
  const drum = group(unit, .19, 1.42, -.159);
  for (const [z, length, radius, color] of [
    [0, 1.267, .728, steel], [.14, .98, .741, cobalt], [.615, .097, .764, brass],
    [.698, .085, .69, steel], [.762, .112, .462, '#52575a'], [.83, .08, .315, brass], [.878, .024, .251, coffee],
  ] as const) {
    cyl(drum, color, 0, 0, z, radius, radius, length, 32).rotation.x = Math.PI / 2;
  }
  for (let i = 0; i < 8; i++) {
    const a = i * tau / 8;
    cyl(drum, silver, .571 * Math.cos(a), .571 * Math.sin(a), .756, .038, .038, .05, 6).rotation.x = Math.PI / 2;
  }
  cyl(unit, steel, .19, 2.118, -.11, .167, .157, .36);
  cyl(unit, brass, .19, 2.547, -.11, .553, .151, .626, 24);
  cyl(unit, coffee, .19, 2.865, -.11, .501, .495, .014, 24);
  cyl(unit, steel, -.764, 1.597, -.532, .112, .112, 2.88);
  rod(unit, steel, [-.764, 1.45, -.532], [0, 1.45, -.532], .108);
  for (const y of [.32, 1.7, 2.7, 3]) cyl(unit, silver, -.764, y, -.532, .132, .132, .078);
  cyl(unit, steel, -.764, 3.16, -.532, .033, .259, .19, 16);
  cyl(unit, silver, -.557, 1.916, .423, .151, .15, .082).rotation.x = Math.PI / 2;
  cyl(unit, porcelain, -.557, 1.916, .467, .121, .121, .012).rotation.x = Math.PI / 2;
  rod(unit, steel, [-.557, 1.914, .483], [-.51, 1.995, .483], .012);

  const tray = group(unit, -.169, .571, .778);
  cyl(tray, steel, 0, -.169, 0, .276, .237, .365, 18);
  cyl(tray, silver, 0, 0, 0, .616, .606, .223, 28);
  cyl(tray, coffee, 0, .112, 0, .559, .55, .01, 28);
  for (let i = 0; i < 24; i++) {
    const r = .495 * Math.sqrt(i / 24);
    const bean = cyl(tray, i % 2 ? '#683626' : '#875136', r * Math.cos(i * 2.4), .124, r * Math.sin(i * 2.4), .051, .05, .036, 7);
    bean.scale.x *= 1.42;
    bean.rotation.y = i;
  }
  const paddle = group(tray, 0, .174, 0);
  paddle.userData.moving = true;
  cyl(paddle, brass, 0, 0, 0, .089, .082, .159);
  for (let i = 0; i < 3; i++) {
    const arm = group(paddle);
    arm.rotation.y = i * tau / 3;
    box(arm, silver, .277, 0, 0, .531, .047, .046);
    box(arm, brass, .425, 0, -.053, .066, .079, .215);
  }
  return paddle;
}

function leaves(parent: T.Group) {
  const planter = group(parent, -7.52, 0, -1.66);
  planter.scale.setScalar(.69);
  tag(planter, 'garden', 'Rubber plant');
  cyl(planter, cobalt, 0, .387, 0, .435, .325, .744, 18);
  cyl(planter, coffee, 0, .764, 0, .386, .387, .016);
  for (let i = 0; i < 12; i++) {
    const stem = group(planter, 0, .735, 0);
    stem.rotation.y = i * 2.4;
    const y = .37 + i * .104;
    const x = .398 - i * .018;
    rod(stem, '#355741', [0, 0, 0], [x, y, 0], .022);
    const leaf = ball(stem, i % 2 ? '#2e6053' : '#517d50', x + .129, y + .086, 0, .348, .043, .17);
    leaf.rotation.z = .38 + i * .029;
  }
}

function seating(parent: T.Group) {
  const nook = group(parent, -7.3, 0, 1.7);
  tag(nook, 'tea', 'Serve the banquette');
  box(nook, veneer, 0, .284, 0, 1.15, .53, 5.38);
  box(nook, birch, -.488, .838, 0, .16, 1.18, 5.38);
  for (let i = 0; i < 6; i++) {
    const z = (i - 2.5) * .89;
    box(nook, leather, .053, .612, z, 1.051, .185, .879, .062);
    box(nook, leather, -.32, 1.026, z, .237, .839, .879, .093).rotation.z = .124;
    for (const offset of [-.2, .2]) ball(nook, '#954424', -.197, 1.027, z + offset, .018, .027, .029);
  }
  const cups: T.Group[] = [];
  for (const z of [.26, 3.02]) {
    const table = group(parent, -6, 0, z);
    tag(table, 'tea', 'Serve espresso');
    cyl(table, steel, 0, .055, 0, .335, .392, .11);
    cyl(table, steel, 0, .523, 0, .074, .074, .958);
    cyl(table, porcelain, 0, .985, 0, .647, .647, .086, 32);
    cyl(table, brass, 0, .941, 0, .64, .64, .025, 32);
    const chair = group(table, 1.09, 0, 0);
    chair.rotation.y = z > 1 ? .14 : -.153;
    for (const side of [-1, 1]) {
      for (const sign of [-1, 1]) rod(chair, steel, [side * .274, 0, sign * .243], [side * .164, .518, sign * .207], .032);
      rod(chair, steel, [.189, .491, .238 * side], [.337, 1.05, .249 * side], .032);
    }
    box(chair, birch, 0, .556, 0, .662, .118, .703, .056);
    box(chair, cobalt, .327, .997, 0, .085, .277, .683, .042).rotation.z = -.155;
    cups.push(cup(table, -.216, 1.029, -.097, cobalt), cup(table, .235, 1.029, .12));
  }

  const communal = group(parent, 1.03, 0, 3.83);
  tag(communal, 'tea', 'Serve the tasting table');
  box(communal, birch, 0, .95, 0, 3.86, .135, .94, .046);
  for (const x of [-1.433, 1.433]) {
    box(communal, steel, x, .45, 0, .108, .892, .702);
    box(communal, cobalt, x, .046, 0, .358, .088, .782);
  }
  for (const x of [-1.18, 0, 1.18]) {
    for (const sign of [-1, 1]) {
      const stool = group(communal, x, 0, sign * .85);
      cyl(stool, steel, 0, .044, 0, .221, .254, .08);
      cyl(stool, steel, 0, .285, 0, .049, .061, .49);
      cyl(stool, birch, 0, .532, 0, .299, .298, .094, 20);
      cyl(stool, cobalt, 0, .591, 0, .268, .29, .066, 20);
    }
    box(communal, steel, x, 1.027, 0, .723, .022, .522);
    cups.push(cup(communal, x - .118, 1.043, 0));
    box(communal, porcelain, x + .19, 1.051, 0, .169, .014, .323).rotation.y = -.107;
  }
  for (const mug of cups) mug.userData.moving = true;
  return cups;
}

export function buildRoastery(parent: T.Group) {
  terrazzo(parent);
  facade(parent);
  preparation(parent);
  leaves(parent);
  const { pour, tickets } = counter(parent);
  const paddle = roaster(parent);
  const cups = seating(parent);
  let brewed = -10;
  let served = -10;
  let last = 0;
  return {
    stir(t: number) { brewed = t; },
    serve(t: number) { served = t; },
    setOrders(count: number) { tickets.visible = count > 0; },
    update(t: number, reduced: boolean) {
      const rush = Math.max(0, 1 - (t - brewed) / 3);
      if (!reduced) paddle.rotation.y += Math.min(.08, t - last) * (.42 + 9 * rush);
      last = t;
      pour.visible = !reduced && rush > 0;
      for (const [i, mug] of cups.entries()) {
        const u = (t - served - .09 * i) / .62;
        const lift = !reduced && u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0;
        mug.position.y = (i < 4 ? 1.029 : 1.043) + lift * .19;
        mug.rotation.y = lift * .36;
      }
    },
  };
}
