import type { Group } from 'three';
import { group, box, rod, ball, cyl, tag } from './kit';
import type { Venue } from './themes';

function avenueTree(parent: Group, x: number, z: number, size: number, autumn = false) {
  const tree = group(parent, x, 0, z);
  tree.scale.setScalar(size);
  const bark = '#594439';
  cyl(tree, bark, 0, 1.25, 0, .11, .19, 2.5, 8);
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4;
    const px = Math.sin(a) * .69, pz = Math.cos(a) * .65;
    const y = 2.48 + i * .24;
    rod(tree, bark, [0,1.34,0], [px,y,pz], .075);
    const leaves = autumn ? ['#b06836','#d88b37','#e0ad4f'] : ['#325440','#52794a','#74914e'];
    ball(tree, leaves[Math.floor(i/2)], px, y, pz, 1.14, 1.17, 1.11);
  }
}

function streetLamp(parent: Group, x: number, z: number) {
  const post = group(parent,x,0,z);
  tag(post,'lights','Street lights');
  cyl(post,'#23353b',0,1.63,0,.047,.089,3.26,8);
  cyl(post,'#30383a',0,.22,0,.142,.2,.44,8);
  cyl(post,'#ffdf83',0,3.39,0,.18,.17,.42,10);
  cyl(post,'#27373b',0,3.66,0,.07,.31,.16,10);
}

function buildings(parent: Group, market: boolean) {
  const facades = group(parent);
  tag(facades,'time','Neighbourhood lights');
  const tones = market ? ['#ecad61','#d37347','#439a9a','#da8a77'] : ['#aeb3b5','#9c8c78','#717b83','#d7cebb'];
  for (let i = -5; i <= 5; i++) {
    const house = group(facades, i*4.5, 0, market ? -8 : -13);
    const height = (market ? 4.7 : 6.4) + (i+6)%3 * 1.35;
    const color = tones[(i+5)%4];
    box(house,color,0,height/2,0,4.45,height,4);
    box(house,'#e0c9a8',0,height,0,4.55,.21,4.17);
    for (let y = 1.35; y < height-.55; y+=2.26) {
      for (const x of [-1.1,1.1]) {
        box(house,market ? '#492b31' : '#273b48',x,y,2.04,1.42,1.48,.12);
        for (const side of [-1,1]) {
          box(house, (i+side)%3 === 0 ? '#ffdf83' : '#72929b', x+side*.325,y,2.117,.59,1.28,.038);
        }
        box(house,'#e9dbb8',x,y-.76,2.15,1.76,.135,.4);
        if (market) {
          for (let j = -2; j<=2; j++) {
            box(house, j%2 ? '#fff3c5' : '#b02b21',x+j*.35,y+.75,2.34,.35,.09,.83).rotation.x=.32;
          }
          box(house,'#4f4540',x,y-.32,2.3,1.73,.06,.06);
          for (let j = -3; j<=3; j++) box(house,'#4f4540',x+j*.26,y-.52,2.3,.035,.42,.035);
        }
      }
    }
    if (market) {
      cyl(house,'#354445',1,height+.65,.65,.69,.69,1.3,12);
      for (const y of [.2,.5,.8,1.1]) cyl(house,'#252e38',1,height+y,.65,.716,.716,.051,12);
    }
  }
}

function road(parent: Group, market: boolean) {
  const street = group(parent);
  tag(street,'suppliers','Delivery lane');
  box(street,market ? '#6c6864' : '#525b62',6.35,-.096,8,4.62,.18,26);
  for (const x of [4.24,8.44]) {
    box(street,'#eee2c0',x,.001,8,.07,.006,25);
    for (let i=0; i<46; i++) {
      box(street,i%2 ? (market ? '#e9b237' : '#dbd7c8') : '#343837',
        x>6 ? 8.7 : 4.03,.039,i*.53-4.1,.15,.094,.524);
    }
  }
  for (let i=0; i<7; i++) box(street,'#e9e4d3',4.71+i*.55,.003,5.98,.32,.013,1.54);
  for (let i=0; i<8; i++) box(street,'#ddc792',6.33,.004,8+i*2,.075,.009,1.04);
}

function oldCity(parent: Group) {
  const lane = group(parent);
  tag(lane,'theme','Market shopfronts');
  for (const side of [-1,1]) {
    for (let i = 0; i<6; i++) {
      const stall = group(lane,side*11.8,0,-4.8+i*3.8);
      stall.rotation.y = -side*Math.PI/2;
      box(stall,['#c16b4a','#d89e43','#277872'][i%3],0,1.7,0,3.78,3.4,2.4);
      for (let j=0; j<13; j++) box(stall,'#3d565f',0,.16+.18*j,1.22,3.2,.155,.088);
      for (let j=0; j<9; j++) {
        box(stall,j%2 ? '#fff2c1' : ['#cb3731','#32968c','#ed9821'][i%3],(j-4)*.41,2.65,1.57,.408,.12,1.37).rotation.x = .32;
      }
    }
    for (const z of [-3.8,3.1,9.4]) streetLamp(parent,side*9.35,z);
  }
  const crates = group(parent,-6.7,0,6.94);
  tag(crates,'inventory','Market produce');
  for (let i=0;i<4;i++) {
    const bin=group(crates,i*.99,0,Math.cos(i)*.14);
    box(bin,'#a65828',0,.24,0,.93,.49,.86);
    for (const y of [.11,.37]) box(bin,'#de9651',0,y,.443,.92,.084,.046);
    for (let j=0;j<9;j++) ball(bin,['#cc3526','#a8b830','#f6ac22','#823e65'][i],(j%3-1)*.27,.49, (Math.floor(j/3)-1)*.26,.15);
  }
  for (const [x,z] of [[-8.45,2.4],[9.45,-1.8],[9.4,7.6],[2.7,7.4]]) {
    const cones=group(lane,x,0,z);
    box(cones,'#343637',0,.05,0,.46,.1,.46);
    cyl(cones,'#ec6322',0,.37,0,.06,.215,.66,8);
    cyl(cones,'#ffecc5',0,.42,0,.11,.145,.14,8);
  }
}

function plaza(parent: Group, lounge: boolean) {
  const beds = group(parent);
  tag(beds,'garden',lounge ? 'Terrace garden' : 'Plaza trees');
  for (const x of [-9.62,10.5]) {
    for (let i = 0; i < 6; i++) {
      const z = -7.4+i*4.5;
      box(beds,lounge ? '#8b6450' : '#adb0b0',x,.34,z,1.59,.7,3.58,.08);
      box(beds,'#4c4137',x,.688,z,1.43,.09,3.44);
      for (let j=-2;j<=2;j++) ball(beds,j%2 ? '#608941' : '#416433',x,.79,z+j*.6,.69,.39,.51);
      if (i!==3) avenueTree(beds,x,z,lounge ? 1.22 : .96,!lounge && i%2===0);
      if (i%2) streetLamp(beds,x+.94,z-1.24);
    }
  }
  for (let i=0;i<9;i++) avenueTree(beds,-12+i*3,-7.55,.95+(i%3)*.17,!lounge && i%3===0);
  if (lounge) {
    // Raised terrace with clipped box hedges and a brass balustrade.
    for (const [x,w] of [[-5,5.9],[2.47,2.97]]) {
      box(beds,'#745540',x,.18,5.75,w,.43,.55);
      box(beds,'#31583a',x,.48,5.75,w,.46,.52,.1);
      for (let j=0; j<Math.round(w*2);j++) {
        const px=x-w/2+.23+j*.49;
        ball(beds,'#436947',px,.64,5.75,.27,.18,.26);
        ball(beds,j%2 ? '#da795c' : '#f3c674',px,.79,5.79,.077);
      }
      rod(beds,'#b7934b',[x-w/2,.93,5.75],[x+w/2,.93,5.75],.045);
      for (const s of [-1,1]) cyl(beds,'#d8b468',x+s*(w/2-.06),.47,5.75,.047,.047,.99);
    }
  } else {
    // Long precast bench and looped steel cycle racks on the forecourt.
    box(beds,'#afb1ad',-5.7,.44,6.6,3.5,.19,.82,.03);
    for(const x of [-7,-4.4]) box(beds,'#828789',x,.2,6.6,.21,.4,.8);
    for (const x of [1.2,1.97,2.74]) {
      for (const z of [6.25,7.03]) cyl(beds,'#343a42',x,.38,z,.041,.041,.78);
      rod(beds,'#343a42',[x,.77,6.25],[x,.77,7.03],.041);
    }
  }
}

export function buildNeighbourhood(parent: Group, venue: Exclude<Venue,'courtyard'>) {
  const market = venue==='bazaar';
  const lounge = venue==='lounge';
  const paving = group(parent);
  tag(paving,'walk','Pavement');
  box(paving,market ? '#a08c79' : lounge ? '#8c8177' : '#a5a7ab',0,-.21,0,160,.28,160);
  const tile = market ? .94 : lounge ? 1.31 : 1.87;
  const tones = market ? ['#bfab90','#c8b191','#cab797'] : lounge ? ['#c8b7a2','#c0ae98','#c7b59e'] : ['#bcbdbe','#c9c8c3','#c3c5c6'];
  for (let x=-15;x<15;x++) for (let z=-10;z<17;z++) {
    const px=x*tile, pz=z*tile;
    if ((px>-7 && px<3 || px>5 && px<8) && pz>-3 && pz<4) continue;
    box(paving,tones[Math.abs(x*5+z*7)%3],px,-.052,pz,tile-.022,.075,tile-.022);
  }
  buildings(parent,market);
  road(parent,market);
  if (market) oldCity(parent);
  else plaza(parent,lounge);
}
