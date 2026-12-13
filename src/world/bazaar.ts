import * as T from 'three';
import { ball, box, cyl, group, material, rod, tag } from './kit';

const milk = '#fff0bb', gold = '#ffb321', red = '#c82e30', plum = '#7e2241';
const sea = '#007d78', blue = '#194966', iron = '#30293b', steel = '#bfcfd0';
const lime = '#a9bd31', coal = '#502834', bulb = '#ffdf83';
const sides = [-1, 1];
const turn = Math.PI * 2;

function pavement(parent: T.Group) {
  const floor = group(parent);
  tag(floor, 'walk', 'Street market');
  box(floor, '#91766b', -2, -.121, .45, 12, .18, 9.9);
  const pavers = ['#ceae91', '#dcbea3', '#dbb598', '#d7bca4', '#d1b094'];
  for (let row = 0; row < 15; row++) {
    const offset = row % 2;
    for (let i = 0; i < 12 + offset; i++) {
      const start = Math.max(0, i - .5 * offset);
      const end = Math.min(12, i + 1 - .5 * offset);
      const color = pavers[(i * 11 + row * 17 + (i + 1) * row) % pavers.length];
      box(floor, color, (start + end) / 2 - 8, -.028, -4.17 + row * .66, end - start - .014, .056, .646);
    }
  }
  for (let i = 0; i < 22; i++) {
    box(floor, i % 2 ? gold : '#4d4645', -7.72 + i * .545, -.062, 5.43, .54, .196, .174);
  }
  // Chalk rangoli in the open space between the two table groups.
  const chalk = group(parent, -1.75, .009, 3.8);
  tag(chalk, 'theme', 'Change street style');
  for (let i = 0; i < 12; i++) {
    const petal = group(chalk);
    petal.rotation.y = i * turn / 12;
    cyl(petal, milk, 0, 0, .665, .235, .235, .008, 4).scale.x *= .6;
    cyl(petal, i % 2 ? red : gold, 0, .007, .665, .16, .16, .008, 4).scale.x *= .54;
    cyl(petal, milk, 0, 0, .986, .044, .044, .01, 8);
  }
  for (const [i, color] of [milk, sea, gold, plum].entries()) {
    cyl(chalk, color, 0, .005 + i * .008, 0, .405 - .093 * i, .405 - .093 * i, .01, 12);
  }
}

function mintAwning(parent: T.Group) {
  const canopy = group(parent, -5.84, 0, -3.31);
  tag(canopy, 'inventory', 'Market stock');
  for (const side of sides) {
    const x = side * 2.11;
    cyl(canopy, blue, x, 1.554, 0, .049, .061, 3.108);
    rod(canopy, blue, [x, 2.02, 0], [x, 2.85, 1.1], .041);
    box(canopy, gold, x, 1.71, 0, .122, .223, .117);
  }
  box(canopy, '#075c65', 0, 1.49, -.137, 4.24, 2.97, .114);
  for (let i = 0; i < 12; i++) {
    const x = (i - 5.5) * .375;
    const color = i % 2 ? milk : sea;
    box(canopy, color, x, 3.11, .087, .376, .071, 2.318).rotation.x = .26;
    box(canopy, color, x, 2.714, 1.202, .376, .209, .064);
    cyl(canopy, color, x, 2.621, 1.203, .184, .184, .065, 12).rotation.x = Math.PI / 2;
  }
}

function wheel(parent: T.Group, x: number, z: number) {
  const rim = group(parent, x, .419, z);
  for (const [radius, width, color] of [[.38, .042, iron], [.335, .022, steel]] as const) {
    rim.add(Object.assign(new T.Mesh(new T.TorusGeometry(radius, width, 6, 20), material(color)), { castShadow: true }));
  }
  for (let i = 0; i < 6; i++) {
    const dx = .334 * Math.cos(i * Math.PI / 6);
    const dy = .334 * Math.sin(i * Math.PI / 6);
    rod(rim, '#899397', [-dx, -dy, 0], [dx, dy, 0], .014);
  }
  cyl(rim, gold, 0, 0, 0, .085, .085, .144, 10).rotation.x = Math.PI / 2;
}

function pushcart(parent: T.Group, x: number, z: number, width: number, color: string) {
  const cart = group(parent, x, 0, z);
  box(cart, iron, 0, .428, 0, width, .112, .94);
  box(cart, color, 0, .716, 0, width - .065, .54, 1.034, .045);
  for (const side of sides) {
    const axle = (width / 2 - .469) * side;
    rod(cart, iron, [axle, .419, -.626], [axle, .419, .626], .056);
    for (const edge of sides) wheel(cart, axle, edge * .585);
    box(cart, gold, 0, .93, side * .523, width - .112, .049, .021);
    box(cart, milk, 0, .855, side * .523, width - .112, .026, .019);
    rod(cart, iron, [width / 2, .835, side * .405], [width / 2 + .36, .948, side * .405], .039);
  }
  box(cart, steel, 0, 1.004, 0, width + .074, .098, 1.177, .035);
  return cart;
}

// Painted lettering on the enamel front panel. Each stroke is solid geometry.
function sign(cart: T.Group) {
  const board = group(cart, 0, .634, .548);
  box(board, gold, 0, 0, 0, 2.39, .563, .053);
  box(board, plum, 0, 0, .03, 2.334, .505, .027);
  const a = [[-1,-1,0,1],[0,1,1,-1],[-.6,-.2,.6,-.2]];
  const letters = [
    [[1,1,-1,1],[-1,1,-1,-1],[-1,-1,1,-1]],
    [[-1,1,-1,-1],[-1,0,1,0],[1,1,1,-1]], a, a, [[-1,1,1,1],[0,1,0,-1]]
  ];
  letters.forEach((strokes, i) => {
    const x = (i - 2) * .369;
    for (const [x1,y1,x2,y2] of strokes) {
      rod(board, milk, [x+x1*.116,y1*.157,.058], [x+x2*.116,y2*.157,.058], .031);
    }
  });
  for (const side of sides) box(board, gold, 1.045 * side, 0, .06, .111, .111, .022).rotation.z = Math.PI / 4;
}

function puriCase(cart: T.Group) {
  const display = group(cart, -1.362, 1.05, .025);
  tag(display, 'tea', 'Serve pani puri', 'Pani puri is ready!');
  for (const x of sides) for (const z of sides) box(display, steel, .63*x, .384, .422*z, .047, .768, .047);
  box(display, sea, 0, .762, 0, 1.39, .089, .933, .034);
  box(display, gold, 0, .766, .476, 1.344, .046, .02);
  for (const y of [.053, .391]) {
    box(display, '#7599a1', 0, y, 0, 1.31, .042, .886);
    for (let i=0; i<8; i++) {
      const x = (i%4 - 1.5) * .295;
      const z = i < 4 ? -.168 : .168;
      ball(display, i%3 ? '#f9a836' : '#ffcc57', x, y+.155, z, .146, .133, .141);
      ball(display, '#a65424', x, y+.269, z+.029, .062, .019, .047);
    }
    for (const x of [-.53,.35,.43]) rod(display, '#d9f6ee', [x,y+.039,.441], [x+.107,y+.229,.441], .009);
  }
}

function service(parent: T.Group) {
  const cart = pushcart(parent, 0, 1, 4.37, sea);
  tag(cart, 'orders', 'Chaat orders');
  sign(cart);
  puriCase(cart);
  const pad = group(cart, 0, 1.07, .086);
  pad.rotation.y = -.23;
  box(pad, plum, 0, 0, 0, .866, .046, .655);
  box(pad, milk, 0, .037, 0, .774, .04, .589);
  for (let i = 0; i < 4; i++) box(pad, '#b67b48', -.08, .058, -.16+.104*i, .435, .011, .018);
  rod(pad, blue, [.227,.075,.245], [.292,.075,-.21], .021);
  const bell = group(cart, .708, 1.054, .238);
  tag(bell, 'bell', 'Ring the service bell');
  cyl(bell, iron, 0, .041, 0, .168, .198, .082);
  ball(bell, gold, 0, .09, 0, .158, .125, .158);
  cyl(bell, coal, 0, .24, 0, .046, .023, .07);
  const slips = group(cart, .752, 1.064, -.245);
  tag(slips, 'deliveries', 'Check incoming goods');
  for (let i = 0; i < 6; i++) box(slips, i%2 ? milk : red, 0, i*.02, 0, .497, .021, .328).rotation.y = .063*i;
  const condiments = group(cart, 1.589, 1.058, .05);
  tag(condiments, 'inventory', 'Check chutneys and toppings');
  for (const [i, color] of [plum, lime, '#f6e8c6', '#e56b2e'].entries()) {
    const x = (i%2 - .5) * .467;
    const z = i < 2 ? -.218 : .218;
    cyl(condiments, steel, x, .151, z, .209, .164, .304);
    cyl(condiments, color, x, .306, z, .171, .169, .012);
    rod(condiments, '#9aafa9', [x, .31, z], [x+.136, .55, z-.037], .016);
  }
  return slips;
}

function tawaStall(parent: T.Group) {
  const stall = pushcart(parent, -1.95, -2.14, 3.05, red);
  tag(stall, 'cook', 'Flip the aloo tikkis');
  const burner = group(stall, -.571, 1.056, 0);
  cyl(burner, blue, 0, .102, 0, .456, .498, .2);
  cyl(burner, bulb, 0, .233, 0, .36, .429, .08);
  cyl(burner, iron, 0, .3, 0, .593, .527, .074, 24);
  for (const s of sides) box(burner, iron, s*.624, .322, 0, .172, .055, .108);
  const tikkis = Array.from({ length: 6 }, (_, i) => {
    const a = i * turn / 6;
    const patty = group(burner, .338 * Math.sin(a), .4, .338 * Math.cos(a));
    patty.userData.moving = true;
    cyl(patty, '#b6551e', 0, 0, 0, .147, .148, .101, 12);
    cyl(patty, '#ef9f30', 0, .053, 0, .127, .149, .031, 12);
    ball(patty, '#67872c', 0, .069, 0, .048, .013, .03);
    return patty;
  });
  const spatula = group(burner, .246, .371, .294);
  spatula.userData.moving = true;
  box(spatula, steel, 0, 0, 0, .229, .02, .239);
  rod(spatula, iron, [.084,0,.084], [.434,.19,.434], .035);
  const kettle = group(stall, .552, 1.057, .05);
  tag(kettle, 'tea', 'Pour cutting chai', 'Cutting chai is ready!');
  ball(kettle, steel, 0, .249, 0, .329, .256, .327);
  cyl(kettle, iron, 0, .467, 0, .228, .186, .064);
  ball(kettle, '#6c3925', 0, .532, 0, .065);
  rod(kettle, steel, [-.238,.194,0], [-.514,.488,0], .073);
  // Stand the kettle on a trivet, with a saffron stripe around the lid.
  cyl(kettle, iron, 0, .039, 0, .285, .269, .077);
  cyl(kettle, gold, 0, .47, 0, .216, .216, .026);
  const grip = new T.Mesh(new T.TorusGeometry(.245,.034,6,12,Math.PI), material(iron));
  grip.position.y = .431;
  grip.castShadow = true;
  kettle.add(grip);
  for (const z of [-.316,.026,.367]) {
    cyl(kettle, '#b8542e', .617,.142,z,.136,.094,.282);
    cyl(kettle, '#743e23', .617,.283,z,.106,.106,.012);
  }
  return { burner, tikkis, spatula };
}

function parasol(parent: T.Group) {
  const shade = group(parent, .626, 0, -.448);
  tag(shade, 'theme', 'Change street style');
  cyl(shade, '#663228', 0, 1.88, 0, .048, .062, 3.76);
  for (let i=0; i<12; i++) {
    const wedge = group(shade, 0, 3, 0);
    wedge.rotation.y = turn * i / 12;
    const color = [red, gold, '#ec4732', milk][i%4];
    const cloth = new T.CylinderGeometry(.027, 1.58, .694, 3, 1, true, -Math.PI/12, Math.PI/6);
    const panel = new T.Mesh(cloth, material(color));
    panel.position.y = .347;
    panel.castShadow = true;
    wedge.add(panel);
    box(wedge, color, 0, -.061, 1.523, .82, .139, .056);
    box(wedge, gold, 0, -.131, 1.524, .82, .029, .063);
    ball(wedge, milk, 0, -.17, 1.517, .058);
    rod(wedge, '#ffbf4d', [0,.69,0], [.407,.008,1.519], .018);
  }
  ball(shade, gold, 0, 3.756, 0, .112, .148, .112);
}

function lemonSoda(parent: T.Group) {
  const stall = pushcart(parent, 2.17, -2.46, 2.53, blue);
  tag(stall, 'suppliers', 'Lemon soda suppliers');
  parasol(stall);
  const stand = group(stall, 0, 1.054, 0);
  for (const [k, color] of ['#e44f26', '#259b76'].entries()) {
    const rack = group(stand, k * .736 - .768, 0, .129);
    box(rack, color, 0, .047, 0, .713, .094, .717);
    for (const s of sides) {
      box(rack, color, s*.335, .184, 0, .039, .28, .692);
      for (const y of [.138,.264]) box(rack, color, 0, y, s*.336, .695,.079,.033);
    }
    for (let i=0; i<9; i++) {
      const x = (i%3 - 1) * .205, z = (Math.floor(i/3) - 1) * .203;
      if (k) {
        const bottle = i%2 ? '#11774f' : '#2e9295';
        cyl(rack, bottle, x, .273, z, .079, .077, .358, 8);
        cyl(rack, bottle, x, .511, z, .041, .073, .125, 8);
        cyl(rack, gold, x, .599, z, .05, .049, .055, 8);
      } else {
        ball(rack, lime, x,.199,z,.104);
        ball(rack, i%2 ? '#f7df37' : lime, x,.371,z,.113);
      }
    }
  }
  for (const [x, z, height] of [[.826,.184,.73],[-.642,-.371,.514],[-.178,-.371,.478]]) {
    const r = height * .33;
    cyl(stand, steel, x,height/2,z,r,r,height);
    for (const y of [.05, height-.051, height]) cyl(stand, '#749299', x,y,z,r+.018,r+.018,.035);
    ball(stand, iron, x,height+.049,z,.061);
  }
  const clock = group(stall, -1.193, 2.21, -.23);
  tag(clock, 'time', 'Change time of day');
  rod(clock, iron, [0,-1.192,0], [0,0,0], .052);
  cyl(clock, red, 0,0,0,.335,.335,.127,24).rotation.x = Math.PI/2;
  cyl(clock, milk, 0,0,.071,.28,.28,.035,24).rotation.x = Math.PI/2;
  rod(clock, iron, [0,0,.1], [.13,.092,.1], .024);
  rod(clock, iron, [0,0,.1], [-.092,.189,.1], .017);
  ball(clock, gold, 0,0,.124,.036);
}

function seating(parent: T.Group, x: number, z: number, color: string) {
  const set = group(parent, x, 0, z);
  tag(set, 'tea', 'Serve chaat and chai');
  for (const s of sides) for (const corner of sides) {
    rod(set, iron, [.6*s,0,.42*corner], [.6*s,.88,-.42*corner], .036);
  }
  box(set, color, 0,.895,0,1.44,.129,1.08,.052);
  box(set, '#fff6d4', 0,.961,0,1.339,.016,.97);
  for (const [dx,dz] of [[-1.15,.08],[1.15,.08],[0,1]]) {
    const stool = group(set, dx, 0, dz);
    box(stool, color, 0,.532,0,.577,.138,.577,.052);
    box(stool, plum, 0,.602,0,.182,.008,.051,.003);
    for (const s of sides) for (const end of sides) {
      rod(stool, color, [.272*s,0,.272*end], [.209*s,.513,.209*end], .063);
    }
  }
  const tray = group(set, 0, .971, 0);
  tray.userData.moving = true;
  for (const s of sides) {
    const bowl = group(tray, .316*s, 0, .138*s);
    cyl(bowl, '#7d492a', 0,.071,0,.253,.162,.14,9);
    cyl(bowl, '#ec9827', 0,.14,0,.236,.213,.027,9);
    for (let i=0; i<5; i++) {
      ball(bowl, i%2 ? '#f6b532' : '#e88323', Math.cos(i*1.257)*.142,.195,Math.sin(i*1.257)*.142,.081);
    }
    ball(bowl, lime, 0,.207,0,.085,.026,.074);
    cyl(bowl, '#cc5d30', .149*s,.129,-.429*s,.109,.076,.257,10);
    cyl(bowl, '#784027', .149*s,.26,-.429*s,.094,.094,.019,10);
  }
  return tray;
}

function festivalLights(parent: T.Group) {
  const lights = group(parent, 0, 0, -4.23);
  tag(lights, 'lights', 'Switch festoon lights');
  for (const x of [-7.93,-3.64,3.74]) {
    cyl(lights, blue, x,2.22,0,.049,.07,4.44);
    ball(lights, gold, x,4.448,0,.098);
  }
  for (const [start, end, count] of [[-7.93,-3.64,9],[-3.64,3.74,15]]) {
    const y = (i: number) => 4.32 - Math.sin(i*Math.PI/count)*.51;
    const step = (end - start)/count;
    for (let i=0; i<count; i++) {
      const left = start + step*i;
      rod(lights, iron, [left,y(i),0], [left+step,y(i+1),0], .017);
      const flag = group(lights, left+step*.5, y(i+.5), 0);
      flag.rotation.z = Math.atan2(y(i+1)-y(i),step);
      const triangle = cyl(flag, [red, '#13a095', gold, '#eb5e23', milk][i%5], 0,-.173,0,.19,.003,.356,4);
      triangle.scale.z *= .075;
      cyl(lights, iron, left,y(i)-.061,0,.042,.042,.119,8);
      ball(lights, bulb, left,y(i)-.159,0,.062,.081,.062);
    }
  }
}

export function buildBazaar(parent: T.Group) {
  pavement(parent);
  mintAwning(parent);
  festivalLights(parent);
  lemonSoda(parent);
  const slips = service(parent);
  const { burner, tikkis, spatula } = tawaStall(parent);
  const trays = [seating(parent, -5.27, 3.16, red), seating(parent, 1.44, 3.64, sea)];
  const steam = [0,1,2].map(() => {
    const puff = ball(burner, '#fff1c9', 0,.5,0,.1);
    puff.userData.moving = true;
    puff.name = 'steam';
    return puff;
  });
  let cooked = -10, served = -10;
  return {
    setOrders(count: number) { slips.visible = count > 0; },
    stir(t: number) { cooked = t; },
    serve(t: number) { served = t; },
    update(t: number, reduced: boolean) {
      const toss = reduced ? 0 : T.MathUtils.clamp((t - cooked) / .86, 0, 1);
      tikkis.forEach((patty, i) => {
        const phase = T.MathUtils.clamp(toss * 2 - i / 5, 0, 1);
        patty.position.y = .4 + Math.sin(phase * Math.PI) * .576;
        patty.rotation.z = phase * turn;
      });
      spatula.rotation.x = -.36 * Math.sin(toss * Math.PI);
      for (const [i, puff] of steam.entries()) {
        const age = (t*.49 + i/3) % 1;
        puff.visible = !reduced;
        puff.scale.setScalar(.082 * Math.sin(Math.PI*age));
        puff.position.set(-.24 + .116*Math.sin(i+age*5), .34+age*.97, -.185);
      }
      for (const [i, tray] of trays.entries()) {
        const phase = reduced ? 0 : T.MathUtils.clamp((t - served - i*.17) / .61, 0, 1);
        tray.position.y = .971 + .283 * Math.sin(phase * Math.PI);
      }
    }
  };
}
