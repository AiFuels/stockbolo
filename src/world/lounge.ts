import * as THREE from 'three';
import { ball, box, cyl, group, material, rod, tag } from './kit';

const fir = '#124637';
const pine = '#087256';
const velvet = '#258368';
const oak = '#945b3b';
const walnut = '#4c2d27';
const brass = '#e0b866';
const bronze = '#ab733b';
const ivory = '#fff4d8';
const stone = '#e7d8bf';
const iron = '#242a29';
const espresso = '#49201a';
const glow = '#ffdf83';

function arch(parent: THREE.Group, color: string, x: number, y: number, z: number, radius: number, tube: number, angle = Math.PI) {
  const geometry = new THREE.TorusGeometry(radius, tube, 6, 20, angle);
  const rim = new THREE.Mesh(geometry, material(color));
  rim.position.set(x, y, z);
  rim.castShadow = true;
  parent.add(rim);
  return rim;
}

function tileFloor(root: THREE.Group) {
  const floor = group(root);
  tag(floor, 'walk', 'Terrazzo floor');
  box(floor, walnut, -2, -.18, .45, 12, .24, 9.9);
  box(floor, brass, -2, -.11, 5.405, 12, .032, .02);
  const tiles = ['#e5d5b9', '#ecdfc8', '#eaddc4', '#dfd1b8'];
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 10; j++) {
      const x = i - 7.5, z = j * .99 - 4.005;
      box(floor, tiles[(i*7+j*3+i*j)%4], x, -.03, z, .988, .06, .978);
      if (i && j) box(floor, fir, x-.5, .001, z-.495, .145, .006, .145).rotation.y = Math.PI/4;
    }
  }
  for (const x of [-7.76, 3.76]) box(floor, pine, x, .003, .45, .09, .01, 9.54);
  for (const z of [-4.27, 5.16]) box(floor, pine, -2, .003, z, 11.58, .01, .09);
}

const leafShape = new THREE.IcosahedronGeometry(1, 0);
function leaf(parent: THREE.Group, x: number, y: number, z: number, length: number, angle: number, color: string) {
  const blade = new THREE.Mesh(leafShape, material(color));
  blade.position.set(x, y, z);
  blade.castShadow = true;
  blade.scale.set(length * .52, length, length * .24);
  blade.rotation.z = angle;
  parent.add(blade);
  return blade;
}

function vine(parent: THREE.Group, x: number, y: number, z: number, length: number) {
  const pot = group(parent, x, y, z);
  cyl(pot, bronze, 0, .11, 0, .24, .145, .27, 10);
  cyl(pot, brass, 0, .25, 0, .255, .25, .052, 10);
  for (let i=0; i<5; i++) {
    const angle = i * 2.4;
    const root = group(pot, .18*Math.cos(angle), .24, .18*Math.sin(angle));
    root.rotation.y = -angle + Math.PI/2;
    const depth = length * (.58 + .18*(i%3));
    rod(root, '#436536', [0,0,0],[0,-depth,.15], .012);
    for (let j=0; j<7; j++) {
      const s = j%2 ? 1 : -1;
      const blade = leaf(root, s*.066, .025-j*depth/6, .07+j*.017, .144-.006*j,
        s*.67, ['#66a243','#98bc50','#327446'][(j+i)%3]);
      blade.rotation.x = -.42;
    }
  }
}

// Open fanlights keep the city visible through real gaps between the mullions.
function fanlight(parent: THREE.Group, x: number, width: number) {
  const frame = group(parent, x, 0, 0);
  tag(frame, 'time', 'Change window light');
  const radius = width/2-.1;
  const spring = 3.17;
  box(frame, fir, 0,.61,0,width,1.22,.24);
  box(frame, oak, 0,1.22,.035,width,.09,.32);
  for (const side of [-1,1]) {
    box(frame, fir, side*(width/2-.05), 2.23, 0, .11, 4.46, .26);
    box(frame, brass, side*radius, (spring + 1.2)/2, .124, .043, spring-1.2, .046);
    box(frame, iron, side*radius*.47, (spring+1.2)/2, 0, .05, spring-1.2, .092);
  }
  arch(frame, fir, 0,spring,0,radius,.095);
  arch(frame, brass, 0,spring,.082,radius-.046,.024);
  arch(frame, brass, 0,spring,.02,radius*.32,.035);
  box(frame, fir, 0,spring,0,width,.1,.15);
  box(frame, fir, 0,2.39,0,width,.06,.096);
  for (let i=1; i<=5; i++) {
    const a = Math.PI*i/6;
    rod(frame, brass, [Math.cos(a)*radius*.32,spring+Math.sin(a)*radius*.32,0],
      [Math.cos(a)*radius,spring+Math.sin(a)*radius,0],.02);
  }
}

function pendant(parent: THREE.Group, x: number, z: number, top: number, height: number) {
  const lamp = group(parent, x, height, z);
  tag(lamp, 'lights', 'Globe pendants');
  cyl(lamp, iron, 0,(top-height)/2,0,.021,.021,top-height,8);
  cyl(lamp, brass, 0,.24,0,.069,.145,.16,12);
  ball(lamp, glow, 0,0,0,.247);
  arch(lamp, brass, 0,0,0,.36,.023,Math.PI*2);
}

// Brass relief of two leaves curling above an espresso cup.
function roasterSeal(parent: THREE.Group, x: number, y: number, z: number, scale: number) {
  const seal = group(parent,x,y,z);
  seal.scale.setScalar(scale);
  cyl(seal,fir,0,0,0,.83,.83,.09,32).rotation.x = Math.PI/2;
  arch(seal,brass,0,0,.057,.802,.042,Math.PI*2);
  arch(seal,brass,0,0,.053,.703,.013,Math.PI*2);
  arch(seal,brass,.305,-.111,.09,.145,.033).rotation.z = -Math.PI/2;
  const cup = cyl(seal,ivory,-.025,-.218,.08,.325,.235,.264,16);
  cup.scale.z *= .16;
  box(seal,brass,-.025,-.412,.085,.79,.056,.075,.023);
  rod(seal,brass,[0,.014,.11],[0,.32,.11],.021);
  for (const s of [-1,1]) {
    leaf(seal,s*.129,.258,.105,.206,-s*.82,s===1 ? brass : ivory);
    ball(seal,brass,s*.54,.032,.06,.037);
  }
}

function facade(root: THREE.Group) {
  const rear = group(root,-8,0,-4.34);
  tag(rear,'theme','Coffeehouse décor');
  fanlight(rear,1.15,2.3);
  fanlight(rear,3.45,2.3);
  box(rear,walnut,6.62,2.21,0,4.04,4.42,.24);
  for (let i=0; i<27; i++) {
    box(rear, i%3===0 ? '#ae7144' : oak,4.69+i*.149,2.21,.129,.1,4.42,.089);
  }
  roasterSeal(rear,6.61,3.31,.24,1.09);
  const pantry = group(rear,10.32,0,0);
  tag(pantry,'inventory','Retail shelves');
  box(pantry,fir,0,2.21,0,3.36,4.42,.25);
  for (let i=0; i<4; i++) {
    const x = (i-1.5)*.795;
    arch(pantry,brass,x,3.39,.14,.325,.018);
    for (const side of [-1,1]) box(pantry,brass,x+side*.325,3.087,.14,.034,.62,.034);
    leaf(pantry,x,3.25,.16,.245,-.54,'#549674');
  }
  box(rear, fir,6,4.46,0,12.2,.26,.42);
  box(rear, brass,6,4.362,.218,12,.03,.024);
  box(rear, oak,6,4.647,0,12.3,.106,.49);
  const side = group(rear,.09,0,0);
  side.rotation.y = Math.PI/2;
  fanlight(side,-1.16,2.32);
  fanlight(side,-3.48,2.32);
  box(side,fir,-2.32,4.46,0,4.64,.26,.38);
  box(side,oak,-2.32,4.647,0,4.67,.106,.46);
  box(side,fir,-6.82,.69,0,4.36,1.38,.18);
  box(side,oak,-6.82,1.402,0,4.42,.095,.24);
  for (const [x,z] of [[-7.75,-3.94],[-7.75,-2.04],[-7.75,.05],[-5.76,-4],[-3.42,-4],[.56,-4],[3.53,-4]]) {
    const plant = group(root,x,4.28,z);
    tag(plant,'theme','Trailing pothos');
    vine(plant,0,0,0,x < -7 ? 1.13 : .89);
  }
  for (const [x,y] of [[-6.98,3.07],[-4.58,3.43],[-2.95,3.19],[.25,3.16],[2.56,3.69]]) {
    rod(rear,brass,[x+8,4.46,0],[x+8,4.46,1.9],.037);
    pendant(root,x,-2.44,4.46,y);
  }
  const plan = group(root,-7.33,0,-2.05);
  tag(plan,'theme','Broadleaf fig');
  cyl(plan,stone,0,.352,0,.433,.311,.684,16);
  cyl(plan,brass,0,.66,0,.44,.441,.064);
  cyl(plan,espresso,0,.688,0,.416,.416,.02);
  for (let i=0; i<16; i++) {
    const shoot = group(plan);
    shoot.rotation.y = 2.4*i;
    const height = .94 + .28 * (i%4);
    rod(shoot,'#266238',[0,.68,0],[.32,height,0],.022);
    leaf(shoot,.424,height+.102,0,.45,-.78+i%4*.13,['#296749','#5b9b51','#40854b'][i%3]);
  }
}

function takeaway(parent: THREE.Group, x: number, y: number, z: number) {
  cyl(parent,ivory,x,y+.185,z,.145,.1,.37,12);
  cyl(parent,oak,x,y+.16,z,.132,.116,.165,12);
  cyl(parent,iron,x,y+.39,z,.142,.159,.066,12);
  cyl(parent,brass,x,y+.16,z+.127,.06,.055,.018,10).rotation.x = Math.PI/2;
}

function espressoStation(root: THREE.Group) {
  const back = group(root,-4.02,0,-3.52);
  tag(back,'cook','Pull a double espresso');
  box(back,fir,0,.515,0,6.72,.97,1.01);
  box(back,ivory,0,1.05,0,6.85,.11,1.2,.043);
  for (let i=-3; i<=3; i++) {
    const x = .946*i;
    box(back,pine,x,.521,.52,.91,.857,.038);
    box(back,fir,x,.521,.548,.754,.715,.025);
    box(back,brass,x,.777,.58,.317,.042,.046);
  }
  const machine = group(back, -.42, 1.11, 0);
  box(machine,iron,0,.089,0,2.05,.178,.95,.067);
  box(machine,stone,0,.16,.18,1.84,.049,.555);
  box(machine,iron,0,.571,-.28,2.076,.984,.365,.1);
  for (const s of [-1,1]) {
    box(machine,'#978e78',s*.934,.574,.006,.167,.92,.812,.073);
    box(machine,brass,s*.934,.582,.421,.082,.824,.025);
  }
  box(machine,pine,0,.97,-.024,2.15,.44,.912,.125);
  box(machine,brass,0,.792,.415,2.02,.051,.06);
  const streams = [];
  for (const x of [-.44,.44]) {
    cyl(machine,ivory,x,.978,.438,.116,.116,.048,16).rotation.x = Math.PI/2;
    box(machine,iron,x,.989,.468,.018,.142,.019).rotation.z = -.635;
    cyl(machine,bronze,x,.686,.19,.165,.124,.159);
    rod(machine,iron,[x,.66,.196],[x+.1,.66,.565],.04);
    cyl(machine,ivory,x,.302,.215,.144,.102,.249);
    cyl(machine,espresso,x,.427,.215,.13,.13,.012);
    const stream = cyl(machine,espresso,x,.52,.215,.024,.015,.188,6);
    stream.userData.moving = true;
    streams.push(stream);
  }
  for (let i=0; i<6; i++) cyl(machine,ivory,-.76+i*.296,1.276,-.068,.084,.115,.176,10);
  for (const x of [-2.63,1.15]) {
    const grinder = group(back,x,1.11,0);
    box(grinder,iron,0,.09,0,.53,.172,.68,.065);
    cyl(grinder,pine,0,.457,-.096,.209,.176,.748,12);
    cyl(grinder,brass,0,.816,-.096,.245,.215,.095);
    cyl(grinder,'#6a3d27',0,1.043,-.096,.27,.164,.39,10);
    cyl(grinder,iron,0,1.27,-.096,.278,.28,.075);
    box(grinder,brass,0,.608,.147,.16,.144,.165);
  }
  for (let i=0; i<4; i++) {
    const x = 1.94 + .34*i;
    const h = .395 + .085*(i%3);
    cyl(back,i%2 ? '#b67143' : '#e6b065',x,1.11+h/2,-.23,.145,.145,h,12);
    cyl(back,walnut,x,1.13+h,-.23,.148,.148,.066,12);
    box(back,ivory,x,1.29,-.092,.142,.091,.019);
  }
  for (const x of [2.25,2.61,2.97]) takeaway(back,x,1.11,.19);
  return { machine, streams };
}

function pastryCabinet(parent: THREE.Group) {
  const cabinet = group(parent,-2.173,1.06,1);
  tag(cabinet,'orders','Patisserie counter');
  for (const y of [.034,.4]) {
    box(cabinet,stone,0,y,0,2.04,.059,.922,.023);
    box(cabinet,brass,0,y,.462,2.04,.049,.028);
  }
  for (const s of [-1,1]) {
    const x = s*.994;
    box(cabinet,brass,x,.436,-.439,.05,.844,.051);
    arch(cabinet,brass,x,.05,-.406,.867,.023,Math.PI/2).rotation.y = -Math.PI/2;
  }
  rod(cabinet,brass,[-.992,.917,-.406],[.992,.917,-.406],.03);
  rod(cabinet,brass,[-.992,.784,.051],[.992,.784,.051],.024);
  for (let i=0; i<5; i++) {
    const x = -.76 + .38*i;
    for (const z of [-.2,.135]) {
      const bun = group(cabinet,x,.16,z);
      bun.rotation.y = i*.3;
      for (let j=-2; j<=2; j++) {
        const slice = ball(bun,j%2 ? '#bc6526' : '#df8838',j*.058,0,j*j*.018,.064,.084-.012*Math.abs(j),.122-.024*Math.abs(j));
        slice.rotation.y = -j*.26;
      }
    }
    cyl(cabinet,'#a4603a',x,.519,-.007,.136,.102,.16,10);
    ball(cabinet,i%2 ? '#fff0c9' : '#693528',x,.606,-.007,.144,.088,.144);
    ball(cabinet,'#c44338',x,.689,-.007,.049);
  }
}

function bar(root: THREE.Group) {
  const bar = group(root);
  tag(bar,'orders','Espresso counter');
  box(bar,walnut,-.81,.48,1,4.87,.94,1.01,.093);
  box(bar,walnut,-2.83,.49,-.3,.87,.94,1.74,.054);
  box(bar,ivory,-2.83,1,-.3,.977,.131,1.68,.054);
  box(bar,stone,-.81,1,1,5.05,.131,1.14,.054);
  for (let i=0; i<41; i++) {
    box(bar,i%2 ? oak : '#b2764f',-3.16+.117*i,.511,1.519,.083,.798,.081);
  }
  for (const y of [.102,.91]) box(bar,brass,-.81,y,1.537,4.87,.063,.056);
  for (const z of [-.86,-.51,-.16]) takeaway(bar,-2.83,1.065,z);
  roasterSeal(bar,-.794,.498,1.578,.515);
  pastryCabinet(bar);
  const till = group(bar,-.704,1.066,.94);
  till.rotation.y = -.18;
  box(till,iron,0,.044,0,.53,.083,.404,.033);
  box(till,bronze,0,.207,0,.115,.333,.143);
  const screen = group(till,0,.387,0);
  screen.rotation.x = -.22;
  box(screen,iron,0,0,0,.762,.527,.088,.04);
  box(screen,pine,0,0,.046,.675,.435,.012);
  for (let i=0; i<3; i++) {
    box(screen,ivory,-.086,.104-.085*i,.058,.285,.035,.014);
    box(screen,brass,.173,.104-.085*i,.058,.084,.035,.014);
  }
  const slips = group(bar,.23,1.087,1.122);
  tag(slips,'deliveries','Incoming orders');
  for (let i=0; i<5; i++) {
    box(slips,i%2 ? '#dec6a6' : ivory,0,i*.022,0,.48,.02,.367).rotation.y = i*.061;
  }
  const bell = group(bar,.803,1.067,1);
  tag(bell,'bell','Ring for service');
  cyl(bell,iron,0,.056,0,.19,.217,.098);
  ball(bell,brass,0,.109,0,.173,.141,.173);
  cyl(bell,bronze,0,.267,0,.051,.035,.074);
  takeaway(bar,1.331,1.065,.942);
  return slips;
}

function banquette(parent: THREE.Group, length: number, upholstery: string) {
  const sections = Math.max(1, Math.round(length));
  const span = (length-.24)/sections;
  for (const x of [-1,1]) {
    for (const z of [-1,1]) cyl(parent,bronze,x*(length/2-.171),.114,z*.358,.058,.038,.228,8);
    box(parent,upholstery,x*(length/2-.076),.547,.044,.193,.659,.96,.078);
  }
  box(parent,fir,0,.297,0,length,.262,1.009,.082);
  box(parent,brass,0,.207,.507,length-.119,.036,.025);
  box(parent,upholstery,0,.772,-.441,length,1.036,.319,.131);
  for (let i=0; i<sections; i++) {
    const x = (i+.5)*span-length/2+.12;
    box(parent,upholstery,x,.50,.121,span-.019,.263,.784,.109);
    const back = group(parent,x,.951,-.255);
    back.rotation.x = -.148;
    box(back,upholstery,0,0,0,span-.017,.643,.215,.094);
    for (let j=-1; j<=1; j++) ball(back,brass,j*span*.27,j===0?-.078:.078,.104,.028);
  }
}

function mug(parent: THREE.Group, x: number, z: number) {
  const mug = group(parent,x,.02,z);
  cyl(mug,ivory,0,.019,0,.228,.19,.038);
  cyl(mug,ivory,0,.137,0,.16,.112,.186);
  cyl(mug,'#a46134',0,.227,0,.146,.147,.018);
  arch(mug,ivory,.143,.152,0,.069,.016).rotation.z = -Math.PI/2;
  for (const s of [-1,1]) {
    const heart = ball(mug,ivory,s*.028,.237,0,.037,.004,.063);
    heart.rotation.y = -s*.49;
  }
}

function seating(root: THREE.Group) {
  const nook = group(root);
  tag(nook,'tea','Serve café lattes');
  const rug = group(root,-5.78,.014,2.382);
  tag(rug,'theme','Woven carpet');
  box(rug,'#c1764e',0,0,0,4.081,.018,4.112);
  for (const s of [-1,1]) {
    for (const inset of [1.72,1.88]) {
      box(rug,ivory,s*inset,.014,0,.036,.009,inset*2);
      box(rug,ivory,0,.014,s*inset,inset*2,.009,.036);
    }
    for (let j = -5; j<=5; j++) {
      const diamond = group(rug,.3*j,.012,s*1.54);
      diamond.rotation.y = Math.PI/4;
      box(diamond,fir,0,0,0,.174,.007,.174);
      box(diamond,ivory,0,.005,0,.092,.009,.092);
    }
  }
  const sofa = group(nook,-7.22,0,2.18);
  sofa.rotation.y = Math.PI/2;
  banquette(sofa,3.56,pine);
  banquette(group(nook,-5.6,0,.62),2.13,velvet);
  for (const [x,z,rotation] of [[-6.99,3.46,1.54],[-4.962,.726,-.27]]) {
    const cushion = group(nook,x,.906,z);
    cushion.rotation.y = rotation;
    box(cushion,'#eda744',0,0,0,.541,.514,.207,.099).rotation.z = .296;
    box(cushion,ivory,0,0,.111,.163,.163,.025).rotation.z = 1.08;
  }
  const table = group(nook,-5.64,0,2.3);
  for (const s of [-1,1]) {
    cyl(table,bronze,s*.478,.351,0,.083,.074,.693,12);
    cyl(table,brass,s*.478,.066,0,.226,.24,.068);
  }
  box(table,walnut,0,.725,0,1.687,.115,1.018,.056);
  box(table,ivory,0,.794,0,1.675,.034,.996,.016);
  const pair = group(table,0,.811,0);
  pair.userData.moving = true;
  mug(pair,-.52,.109);
  mug(pair,.47,-.086);
  const book = group(table,-.025,.839,-.04);
  book.rotation.y = -.25;
  box(book,pine,0,0,0,.405,.054,.524);
  box(book,brass,0,.028,0,.26,.012,.061);
  for (const [x,z,yaw] of [[-4.17,3.69,-2.32],[.02,4.04,2.132],[2.53,4.04,-2.132]]) {
    const chair = group(nook,x,0,z);
    chair.rotation.y = yaw;
    banquette(chair,1.17,x<0 ? '#b66941' : velvet);
  }
  const round = group(nook,1.27,0,3.48);
  cyl(round,walnut,0,.058,0,.316,.38,.097);
  cyl(round,brass,0,.465,0,.073,.137,.835);
  cyl(round,bronze,0,.864,0,.573,.564,.118,24);
  cyl(round,ivory,0,.934,0,.563,.566,.057,24);
  const cups = group(round,0,.963,0);
  cups.userData.moving = true;
  mug(cups,-.25,.128);
  mug(cups,.232,-.125);
  return [pair,cups];
}

export function buildLounge(parent: THREE.Group) {
  tileFloor(parent);
  facade(parent);
  const {machine, streams} = espressoStation(parent);
  const tickets = bar(parent);
  const cups = seating(parent);
  const steam = Array.from({length: 5}, () => {
    const puff = ball(machine,'#fff0cf',0,0,0,.1);
    puff.name = 'steam';
    puff.userData.moving = true;
    return puff;
  });
  let brewedAt = -10;
  let servedAt = -10;
  return {
    stir(t: number) { brewedAt = t; },
    serve(t: number) { servedAt = t; },
    setOrders(count: number) { tickets.visible = count > 0; },
    update(t: number, reduced: boolean) {
      const brewing = !reduced && t-brewedAt < 2.8;
      for (const stream of streams) stream.visible = brewing;
      steam.forEach((puff,i) => {
        const age = (t*.66+i/5)%1;
        puff.visible = !reduced;
        puff.position.set(-.94+.104*Math.sin(age*5), 1.13+age*(brewing ? 1.26 : .77), .19);
        puff.scale.setScalar((brewing ? .161 : .074)*Math.sin(Math.PI*age));
      });
      const serve = Math.max(0,1-(t-servedAt)/1.1);
      const lift = reduced ? 0 : .24*serve*Math.abs(Math.sin((t-servedAt)*7));
      cups[0].position.y = .811+lift;
      cups[1].position.y = .963+lift;
    },
  };
}
