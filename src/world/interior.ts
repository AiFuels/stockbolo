import * as T from 'three';
import { group, box, cyl, ball, rod, tag } from './kit';

const walnut = '#64311e';
const mango = '#bb6837';
const cream = '#fff1ba';
const gold = '#ecad43';
const green = '#197468';
const iron = '#352531';
const brass = '#cc7437';
const cloth = '#b12c34';

function ring(parent: T.Group, color: string, x: number, y: number, z: number, radius: number, tube: number) {
  const arc = group(parent, x, y, z);
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5;
    const next = angle + Math.PI / 5;
    rod(arc, color, [radius * Math.cos(angle), radius * Math.sin(angle), 0],
      [radius * Math.cos(next), radius * Math.sin(next), 0], tube);
  }
  return arc;
}

function blossom(parent: T.Group, x: number, y: number, z: number, radius: number) {
  for (let i = 0; i < 8; i++) {
    const petal = group(parent, x, y, z);
    petal.rotation.z = i * Math.PI / 4;
    ball(petal, i % 2 ? '#ffac27' : '#ff692a', 0, radius * .63, 0, radius * .2, radius * .45, .025);
  }
  ball(parent, cream, x, y, z + .015, radius * .26, radius * .26, .04);
}

function desk(parent: T.Group) {
  const desk = group(parent, 0, 0, .99);
  tag(desk, 'orders', 'Order counter');
  box(desk, walnut, 0, .54, 0, 4.25, .95, 1.05, .05);
  for (const y of [.12, .9]) box(desk, mango, 0, y, 0, 4.36, .12, 1.14, .02);
  for (let i = -2; i <= 2; i++) {
    const x = i * .82;
    box(desk, gold, x, .5, .537, .76, .68, .045);
    box(desk, green, x, .5, .57, .71, .63, .045);
    blossom(desk, x, .5, .6, .235);
  }
  box(desk, '#df8b4b', 0, 1.025, 0, 4.5, .15, 1.26, .045);
  box(desk, '#ffbf65', 0, 1, .633, 4.43, .025, .008);
  const register = group(desk, -1.33, 1.1, 0);
  tag(register, 'orders', 'Review orders');
  register.rotation.y = .2;
  box(register, iron, 0, .07, 0, .78, .14, .68, .04);
  box(register, green, 0, .23, 0, .72, .27, .58, .06);
  box(register, '#105449', 0, .41, -.15, .75, .44, .31, .095);
  box(register, brass, 0, .49, .018, .61, .19, .04);
  box(register, iron, 0, .49, .04, .55, .14, .015);
  for (let x = -2; x <= 2; x++) {
    box(register, cream, x * .09, .49, .052, .035, .075, .01);
    for (const z of [.105,.22]) cyl(register, x === 2 ? '#ff692a' : cream, x * .115, .38, z, .039, .03, .046, 8);
  }
  box(register, gold, 0, .12, .35, .28, .04, .055);
  const book = group(desk, 0, 1.12, .12);
  tag(book, 'orders', 'Order book');
  book.rotation.y = -.14;
  box(book, cloth, 0, 0, 0, 1, .05, .69);
  for (const side of [-1, 1]) {
    box(book, cream, side * .235, .05, 0, .455, .055, .64).rotation.z = side * .07;
    for (let row = 0; row < 5; row++) box(book, '#a87954', side * .235, .082, row * .085 - .19, .31, .01, .014).rotation.z = side * .07;
  }
  box(book, green, .11, .096, .2, .035, .01, .45);
  const bell = group(desk, .98, 1.1, .12);
  tag(bell, 'bell', 'Ring for service');
  cyl(bell, walnut, 0,.032,0,.2,.215,.06);
  ball(bell, gold, 0,.08,0,.18,.15,.18);
  cyl(bell, brass, 0,.24,0,.045,.035,.09);
  const tickets = group(desk, 1.67, 1.1, -.18);
  tag(tickets, 'deliveries', 'Delivery slips');
  for (let i = 0; i < 6; i++) box(tickets, i % 2 ? cream : cloth, 0, i * .025, 0, .47, .024, .4).rotation.y = i * .08;
  return tickets;
}

function stove(parent: T.Group) {
  const back = group(parent, .3, 0, -3.46);
  tag(back, 'cook', 'Stir the handi');
  box(back, walnut, 0, .5, 0, 6.3, 1, 1);
  for (let i = -3; i <= 3; i++) {
    box(back, mango, i * .89, .53, .51, .84, .83, .065);
    box(back, '#924023', i * .89, .53, .55, .72, .7, .045);
    ball(back, gold, i * .89 + .26, .78, .61, .045);
  }
  box(back, '#493634', 0, 1, 0, 6.45, .13, 1.18, .045);
  const pots = [];
  for (const x of [-1.65, .05, 1.62]) {
    const pot = group(back, x, 1.07, 0);
    cyl(pot, iron, 0, .065, 0, .49, .5, .13);
    cyl(pot, '#ffdf83', 0, .17, 0, .28, .33, .08);
    ball(pot, brass, 0, .46, 0, .437, .31, .437);
    cyl(pot, gold, 0, .665, 0, .386, .372, .085);
    cyl(pot, cloth, 0, .71, 0, .335, .335, .015);
    for (const sign of [-1,1]) ring(pot, gold, .44 * sign, .55, 0, .098, .025);
    const spoon = group(pot, 0, .69, 0);
    spoon.userData.moving = true;
    rod(spoon, '#d78e4e', [0,0,0], [.23,.44,.1], .027);
    pots.push(spoon);
  }
  for (const x of [-2.6, 2.52, 2.94]) {
    cyl(back, '#e4a766', x, 1.29, 0, .18, .2, .45);
    cyl(back, cloth, x, 1.54, 0, .196, .2, .075);
  }
  rod(back, iron, [-3,2.85,.18], [3,2.85,.18], .032);
  for (const x of [-2.36,-1.76,-1.1, 1.1,1.76,2.36]) {
    rod(back, gold, [x,2.85,.18], [x,2.5,.18], .032);
    cyl(back, x > 0 ? brass : iron, x, 2.36,.18, .22,.17,.13).rotation.x = 1.38;
  }
  return pots;
}

function chai(parent: T.Group, x: number, z: number) {
  const table = group(parent, x, 0, z);
  tag(table, 'tea', 'Serve chai');
  cyl(table, walnut, 0,.09,0,.34,.42,.15);
  cyl(table, mango, 0,.46,0,.155,.21,.8);
  cyl(table, walnut, 0,.86,0,.89,.88,.14,24);
  cyl(table, '#da8a4a', 0,.94,0,.86,.88,.055,24);
  box(table, cloth, 0,.978,0,.45,.018,1.65);
  for (const side of [-1,1]) {
    box(table, gold, side*.175,.992,0,.025,.01,1.58);
    const seat = group(table, side * 1.15, 0, .49);
    for (const dx of [-1,1]) for (const dz of [-1,1]) {
      rod(seat, walnut, [.21*dx,0,.21*dz],[.155*dx,.53,.155*dz],.048);
    }
    cyl(seat, walnut, 0,.54,0,.41,.39,.11);
    cyl(seat, green, 0,.61,0,.37,.37,.085);
  }
  const cups = group(table, 0, 1, 0);
  cups.userData.moving = true;
  for (const side of [-1,1]) {
    const x = side * .48;
    cyl(cups, cream, x,.01,0,.166,.125,.039);
    cyl(cups, '#bc572d', x,.135,0,.104,.07,.19);
    cyl(cups, '#5c2a16', x,.232,0,.088,.088,.004);
  }
  ball(table, gold, 0,1.19,0,.213,.185,.213);
  cyl(table, brass, 0,1.36,0,.14,.16,.067);
  ball(table, walnut, 0,1.43,0,.048);
  ring(table, walnut, -.18, 1.23, 0,.132,.026);
  rod(table, gold,[.13,1.17,0],[.33,1.34,0],.046);
  return cups;
}

function rug(parent: T.Group) {
  const rug = group(parent, 0, .018, 1.18);
  tag(rug, 'theme', 'Change restaurant theme');
  box(rug, cloth, 0,0,0,5.65,.03,2.88);
  for (const sign of [-1,1]) {
    for (const side of [0,1]) {
      const border = group(rug);
      border.rotation.y = side * Math.PI / 2;
      const half = side ? 2.825 : 1.44;
      const length = side ? 2.88 : 5.65;
      for (const inset of [.11,.36]) box(border, gold, 0,.021,sign*(half-inset),length-.18,.009,.035);
      for (let i = .27; i < length - .14; i+=.27) {
        box(border, cream, i-length/2,.022,sign*(half-.235),.11,.014,.11).rotation.y = Math.PI/4;
      }
    }
  }
}

export function buildInterior(root: T.Group) {
  const deskSlips = desk(root);
  deskSlips.userData.moving = true;
  const pots = stove(root);
  const cups = [chai(root,-4.85,3.46), chai(root,1.72,3.88)];
  rug(root);
  const wisps = pots.flatMap(p => [0,1,2].map(() => {
    const wisp = ball(p.parent!, '#fff0cf', 0,1,0,.1);
    wisp.name = 'steam';
    wisp.userData.moving = true;
    return wisp;
  }));
  let stirred = -10;
  let served = -10;
  return {
    stir(t: number) { stirred = t; },
    serve(t: number) { served = t; },
    setOrders(count: number) { deskSlips.visible = count > 0; },
    update(t: number, reduced: boolean) {
      const boost = Math.max(0, 1 - (t-stirred)/3);
      pots.forEach((pot,i) => { pot.rotation.y = reduced ? 0 : Math.sin(t*.65+i)*.28 + Math.PI*4*(1-boost); });
      cups.forEach(cup => { cup.position.y = reduced ? 1 : 1 + Math.max(0,1-(t-served)/1.4) * Math.abs(Math.sin((t-served)*6))*.34; });
      wisps.forEach((wisp,i) => {
        const age = (t*.43 + i/3 + Math.floor(i/3)*.31) % 1;
        wisp.visible = !reduced;
        wisp.position.set(Math.sin(age*5+i)*.1, .8+age*(.8+boost), Math.cos(i)*.1);
        wisp.scale.setScalar(.114 * Math.sin(age*Math.PI) * (1+boost));
        wisp.scale.y *= 1.5;
      });
    },
  };
}
