import type { Group } from 'three';
import { ball, box, cyl, group, rod, tag } from './kit';

const hair = '#321b1a';
const brass = '#efa837';
const cotton = '#fff0cd';
const saffron = '#fa7822';
const teal = '#0e9b90';
const darkTeal = '#09605e';
const mint = '#45c6ad';
const sides = [-1, 1] as const;

function joint(parent: Group, x: number, y: number, z: number) {
  const pivot = group(parent, x, y, z);
  pivot.userData.moving = true;
  return pivot;
}

function face(parent: Group, porter: boolean, skin: string) {
  const head = joint(parent, 0, 1.675, .035);
  ball(head, skin, 0, 0, 0, .43, .424, .398);
  ball(head, skin, 0, -.102, .025, .41, .313, .393);
  ball(head, hair, 0, .093, -.066, .464, .397, .419);
  const eyes = joint(head, 0, .005, 0);

  for (const s of sides) {
    ball(head, skin, s * .414, -.033, 0, .085, .109, .08);
    ball(head, '#af502f', s * .441, -.04, .06, .037, .061, .024);
    ball(head, hair, s * .384, .087, .091, .052, .145, .103);
    const x = s * .166;
    ball(eyes, '#371c1a', x, 0, .37, .044, .063, .028);
    ball(eyes, '#fff7df', x - .01, .025, .393, .014);
    ball(head, hair, x, .113, .351, .073, .022, .022).rotation.z = -.095 * s;
    ball(head, '#d36b43', s * .282, -.094, .302, .065, .029, .016).rotation.y = s * .75;
    if (!porter) {
      ball(head, hair, s * .088, -.145, .416, .114, .049, .044).rotation.z = -.19 * s;
      ball(head, hair, s * .178, -.143, .394, .052, .029, .026).rotation.z = .52 * s;
    }
  }
  const smile = porter ? -.164 : -.212;
  const lip = porter ? .397 : .375;
  for (const s of sides) {
    ball(head, '#60211b', s * .047, smile, lip, .063, .017, .019).rotation.z = s * .43;
  }
  ball(head, '#60211b', 0, smile - .017, lip, .047, .012, .015);
  ball(head, skin, 0, -.079, .415, .065, .061, .058);
  if (porter) {
    // Overlapping folds with a tucked tail at the back.
    ball(head, '#b52b20', 0, .304, -.03, .5, .264, .48);
    for (const s of sides) {
      ball(head, s > 0 ? '#ec4821' : '#ff6e1c', s * .077, .303, .048, .442, .14, .46).rotation.z = s * .31;
    }
    ball(head, '#fb5a1a', .12, .502, -.07, .22, .108, .239);
    box(head, '#de3d1a', -.38, .023, -.265, .12, .5, .12, .032).rotation.z = -.27;
    ball(head, brass, 0, .251, .5, .048, .053, .018);
  } else {
    // Side-parted curls, with enough separation to read from above.
    for (let i = 0; i < 5; i++) {
      const offset = (i - 2) * .146;
      ball(head, i % 2 === 0 ? '#3e231e' : hair, offset, .344 - .72 * offset ** 2, .2 - offset ** 2, .167, .162, .198);
    }
    ball(head, '#492621', -.104, .313, .294, .224, .122, .14).rotation.z = .27;
    ball(head, '#ab2e17', 0, .128, .38, .018, .036, .013);
  }
  return { head, eyes };
}

function person(parent: Group, porter: boolean) {
  const root = joint(parent, 0, 0, 0);
  const skin = porter ? '#ae5935' : '#cf7843';
  const uniform = porter ? '#2a5965' : '#ad3921';
  const shirt = porter ? '#f9ba48' : cotton;
  const body = joint(root, 0, 0, 0);
  const { head, eyes } = face(body, porter, skin);
  cyl(body, skin, 0, 1.312, 0, .164, .167, .177);
  ball(body, shirt, 0, .975, 0, .345, .38, .248);
  cyl(body, uniform, 0, .835, 0, .331, .362, .437).scale.z *= .769;
  box(body, uniform, 0, 1.062, .187, .456, .36, .142, .042);
  box(body, '#6d3321', 0, .918, .253, .487, .06, .035);
  box(body, brass, 0, .918, .282, .095, .07, .023);
  box(body, porter ? '#1b394d' : '#8a2a17', 0, .76, .268, .252, .14, .033, .015);
  for (const s of sides) {
    box(body, uniform, s * .194, 1.22, .14, .069, .237, .075, .018).rotation.x = -.69;
    ball(body, brass, s * .186, 1.186, .26, .027);
  }

  const limbs = sides.map(s => {
    const leg = joint(root, s * .151, .685, 0);
    cyl(leg, '#433636', 0, -.254, 0, .119, .098, .502, 10);
    cyl(leg, '#59453b', 0, -.478, 0, .109, .108, .069, 10);
    box(leg, '#392321', 0, -.578, .048, .234, .186, .344, .06);
    box(leg, '#231e22', 0, -.647, .048, .243, .064, .351, .024);
    const shoulder = joint(body, s * .298, 1.208, 0);
    ball(shoulder, shirt, 0, -.095, 0, .123, .182, .125);
    cyl(shoulder, shirt, 0, -.221, 0, .112, .107, .123, 12);
    cyl(shoulder, porter ? '#ba5221' : '#e7ce9f', 0, -.255, 0, .121, .121, .068, 12);
    const elbow = joint(shoulder, 0, -.297, 0);
    ball(elbow, skin, 0, -.102, 0, .09, .176, .092);
    ball(elbow, skin, 0, -.294, .01, .102, .119, .094);
    ball(elbow, skin, -s * .068, -.26, .072, .055, .072, .049);
    return { shoulder, elbow, leg, s };
  });
  return { root, body, head, eyes, limbs };
}

function parcel(parent: Group, x: number, y: number, z: number) {
  const crate = group(parent, x, y, z);
  box(crate, '#bf632a', 0, 0, 0, .669, .445, .48, .024);
  for (const side of sides) {
    for (const edge of sides) {
      box(crate, '#873f1e', side * .313, 0, edge * .221, .066, .489, .067);
    }
    box(crate, '#ffe5a6', side * .19, 0, 0, .039, .463, .487);
    box(crate, '#e0893d', 0, side * .155, 0, .708, .094, .513);
  }
  box(crate, cotton, 0, .013, .246, .202, .128, .017);
  box(crate, '#813c1c', 0, .013, .258, .086, .032, .01);
  return crate;
}

function tempo(parent: Group) {
  const truck = joint(parent, 6.45, 0, -1.4);
  tag(truck, 'suppliers', 'Supplier tempo');
  const tyres = [[0, 1.385], [-.777, -.945], [.777, -.945]].map(([x, z]) => {
    const wheel = joint(truck, x, .335, z);
    cyl(wheel, '#252331', 0, 0, 0, .335, .335, .215, 20).rotation.z = Math.PI / 2;
    for (const s of sides) {
      cyl(wheel, '#514341', s * .11, 0, 0, .235, .235, .027).rotation.z = Math.PI / 2;
      cyl(wheel, '#efcd91', s * .13, 0, 0, .161, .161, .035).rotation.z = Math.PI / 2;
      cyl(wheel, darkTeal, s * .155, 0, 0, .091, .091, .058, 8).rotation.z = Math.PI / 2;
      box(wheel, brass, s * .189, .049, 0, .019, .057, .028);
    }
    return wheel;
  });
  box(truck, '#413838', 0, .443, -.223, 1.437, .18, 2.462, .045);
  box(truck, darkTeal, 0, .563, -.091, 1.568, .199, 2.457, .04);
  box(truck, teal, 0, .938, .777, 1.62, .724, 1.324, .156);
  box(truck, '#17404a', 0, 1.515, .764, 1.53, .742, 1.222, .128);
  box(truck, '#33636b', 0, 1.533, 1.331, 1.365, .532, .113, .045).rotation.x = -.126;
  box(truck, teal, 0, 1.516, 1.394, .052, .612, .078).rotation.x = -.126;
  box(truck, teal, 0, 1.952, .754, 1.722, .255, 1.448, .123);
  box(truck, '#fee095', 0, 1.852, .84, 1.737, .075, 1.352, .034);
  box(truck, '#ffc141', 0, 1.794, 1.41, 1.742, .113, .305, .039).rotation.x = .192;
  box(truck, mint, 0, 1.19, 1.424, 1.442, .08, .078, .026);
  // A marigold garland curves down from the sun visor.
  for (let i = -5; i <= 5; i++) {
    const y = 1.531 + .009 * i * i;
    ball(truck, i % 2 ? '#fec340' : '#fb6718', i * .124, y, 1.448, .067, .072, .052);
  }
  ball(truck, '#cf3822', 0, 1.427, 1.469, .056, .079, .048);
  box(truck, '#f4ba38', 0, .973, 1.456, .401, .15, .035, .015);
  box(truck, '#343134', 0, .973, 1.481, .251, .046, .036);
  box(truck, darkTeal, 0, .608, 1.377, 1.479, .145, .173, .065);
  box(truck, teal, 0, .689, 1.518, .388, .132, .613, .063);
  for (const s of sides) {
    rod(truck, '#66564a', [s * .189, .335, 1.385], [s * .189, .725, 1.247], .038);
    box(truck, teal, s * .739, 1.516, 1.302, .114, .711, .141, .045).rotation.x = -.147;
    box(truck, teal, s * .732, 1.524, .286, .145, .727, .251, .038);
    box(truck, mint, s * .811, 1.166, .74, .05, .051, .982);
    box(truck, '#322725', s * .823, 1.063, .437, .039, .049, .193);
    rod(truck, '#452c29', [s * .745, 1.396, 1.277], [s * .959, 1.551, 1.226], .022);
    box(truck, '#234347', s * .983, 1.581, 1.226, .145, .213, .074, .033);
    box(truck, '#6b9998', s * .983, 1.581, 1.267, .111, .164, .028, .012);
    rod(truck, '#213239', [s * .24, 1.272, 1.445], [s * .538, 1.433, 1.426], .017);
    ball(truck, brass, s * .518, .956, 1.396, .178, .178, .126);
    ball(truck, '#fff6c5', s * .518, .956, 1.462, .132, .132, .093);
    ball(truck, saffron, s * .72, 1.115, 1.379, .073, .052, .064);
    box(truck, '#edb635', s * .536, .633, 1.474, .142, .135, .059, .012);
    rod(truck, '#679e9c', [s * .396, 1.49, 1.405], [s * .55, 1.622, 1.391], .017);
    rod(truck, '#679e9c', [s * .493, 1.484, 1.405], [s * .596, 1.57, 1.393], .009);
  }

  // Slatted cargo bed with hand-painted bands and a pair of grain sacks.
  box(truck, darkTeal, 0, .696, -.798, 1.765, .161, 1.731, .055);
  for (const s of sides) {
    for (let row = 0; row < 3; row++) {
      box(truck, row === 2 ? mint : teal, s * .838, .846 + row * .176, -.791, .078, .151, 1.704);
      box(truck, teal, 0, .846 + row * .176, -1.629, 1.723, .148, .064);
    }
    for (const z of [-1.567, -.771, -.015]) {
      box(truck, darkTeal, s * .886, 1.002, z, .065, .532, .071);
      ball(truck, brass, s * .92, 1.191, z, .03);
    }
    box(truck, brass, s * .871, 1.289, -.79, .092, .059, 1.729);
    box(truck, '#cc3721', s * .693, .628, -1.676, .203, .112, .066);
    const x = s * .365;
    ball(truck, s === 1 ? '#edc277' : '#faded0', x, 1.202, -1.162, .361, .531, .335);
    cyl(truck, '#efc481', x, 1.745, -1.162, .145, .061, .152, 10);
    cyl(truck, '#8f5029', x, 1.679, -1.162, .105, .105, .047, 10);
    parcel(truck, x, 1.014, -.32);
  }
  parcel(truck, -.24, 1.493, -.32);
  return { truck, tyres };
}

const ease = (a: number, b: number, t: number) => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

function blink(t: number) {
  return 1 - .91 * Math.max(0, 1 - Math.abs((t % 4.6) - 4.4) / .096);
}

export function createStaff(parent: Group) {
  const owner = person(parent, false);
  const porter = person(parent, true);
  const { truck, tyres } = tempo(parent);
  tag(owner.root, 'greet', 'Wave to the owner');
  tag(porter.root, 'deliveries', 'Check incoming deliveries');
  porter.root.scale.setScalar(.92);

  const load = joint(parent, 0, 0, 0);
  parcel(load, 0, 0, 0);
  tag(load, 'deliveries', 'Review delivered goods');

  let clock = 0;
  let arrival = -Infinity;
  let greeting = -Infinity;
  function update(t: number, reduced: boolean) {
    clock = t;
    const idle = reduced ? 0 : t;
    const hello = reduced || !Number.isFinite(greeting) ? 0 : t - greeting;
    const wave = ease(0, .34, hello) - ease(1.32, 1.73, hello);
    owner.head.rotation.set(-.23 + .042 * Math.sin(idle * 1.65), .17 * Math.sin(idle * .74), -.09 * wave);
    owner.body.position.y = .012 * Math.sin(idle * 2);
    owner.eyes.scale.y = blink(idle);
    for (const { shoulder, elbow, s } of owner.limbs) {
      const lift = s > 0 ? wave : 0;
      shoulder.rotation.order = 'ZXY';
      shoulder.rotation.x = -1.04 * (1 - lift);
      shoulder.rotation.z = s * .25 + lift * 1.24;
      elbow.rotation.x = -.85 * (1 - lift);
      elbow.rotation.z = lift * (1.53 + .43 * Math.sin(hello * 14));
    }

    // Back down the lane, unload, set the crate on the step, then walk back.
    const elapsed = reduced ? Infinity : t - arrival;
    const remaining = 1 - ease(0, 1.85, elapsed);
    truck.position.z = -1.4 + remaining * 10;
    for (const tyre of tyres) tyre.rotation.x = remaining * 10 / .335;
    const outward = ease(1.88, 3.23, elapsed);
    const returning = ease(3.94, 5.34, elapsed);
    const progress = outward - returning;
    const pace = 1 - Math.abs(progress * 2 - 1);
    const turn = ease(3.55, 4.03, elapsed) - ease(5.18, 5.78, elapsed);
    const step = Math.sin((progress + returning * 2) * Math.PI * 4) * Math.min(1, pace * 3);
    const carrying = ease(1.5, 1.9, elapsed) - ease(3.46, 3.75, elapsed);
    const crouch = ease(3.16, 3.5, elapsed) - ease(3.56, 3.91, elapsed);
    porter.root.position.set(4.74 - progress * .92, 0, .095 + progress * .57);
    porter.root.rotation.y = -.56 - progress * .15 + Math.PI * turn;
    porter.body.position.y = .035 * Math.abs(step) - .248 * crouch + .01 * Math.sin(idle * 2);
    porter.body.rotation.x = .24 * crouch;
    porter.eyes.scale.y = blink(idle + 1.73);
    porter.head.rotation.set(-.21 + .27 * crouch, .21 * Math.sin(idle * .83), .039 * step);
    for (const { shoulder, elbow, leg, s } of porter.limbs) {
      leg.rotation.x = s * step * .44;
      leg.position.y = .685 - .09 * crouch;
      shoulder.rotation.x = -.08 - .65 * carrying - .29 * step * s * (1 - carrying);
      shoulder.rotation.z = s * (.18 + .15 * carrying);
      elbow.rotation.x = -.19 - .92 * carrying + .82 * crouch;
    }
    const drop = ease(3.13, 3.53, elapsed);
    load.visible = Number.isFinite(arrival) && elapsed >= 1.52;
    load.scale.setScalar(.78 + .22 * ease(1.52, 1.83, elapsed));
    load.rotation.y = -.65;
    load.position.set(4.516 - .916 * outward, .925 + .027 * Math.abs(step) * (1 - drop) - .682 * drop, .46 + .54 * outward);
  }

  update(0, true);
  return {
    update,
    receive() { arrival = clock; },
    greet() { greeting = clock; },
  };
}
