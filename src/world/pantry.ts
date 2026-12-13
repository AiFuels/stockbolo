import { layouts } from './layout';
import type { Venue } from './themes';
import type { Group } from 'three';
import { ball, box, cyl, group, tag } from './kit';

export type Ingredient = { id: string; name: string; stock: number; unit: string; reorder: number };
const dark = '#592917';
const board = '#a2572b';
const colors = ['#ffb836','#db553b','#96ae50','#ffe9ac','#e88c33','#d17c97'];

function supply(item: Ingredient) {
  if (item.stock <= 0) return 0;
  return item.reorder > 0 ? Math.min(1, item.stock / (2 * item.reorder)) : 1;
}

function jar(parent: Group, x: number, color: string, fill: number) {
  const height = .12 + .34 * fill;
  cyl(parent, color, x, height / 2, 0, .137, .137, height, 10);
  cyl(parent, '#ffdf99', x, height + .02, 0, .121, .144, .04, 10);
  cyl(parent, '#793524', x, height + .07, 0, .126, .126, .07, 10);
  box(parent, '#fff4d6', x, height * .53, .133, .157, .105, .025);
  box(parent, dark, x, height * .53, .148, .085, .018, .004);
}

function crate(parent: Group, full: number, name: string) {
  box(parent, dark, 0, .08, 0, 1.02, .14, .87);
  for (const side of [-1,1]) {
    for (const y of [.18,.37]) {
      box(parent, board, 0, y, .454 * side, 1.08, .16, .055);
      box(parent, '#cf884b', .51 * side, y, 0, .061, .16, .92);
    }
    for (const end of [-1,1]) box(parent, '#d89c50', .48*side, .26, end*.41, .074, .49, .07);
  }
  // Use recognizable packaging for dairy, staples and oil. Unknown stock is
  // packed in paper parcels so a new item never looks like random produce.
  if (/milk|doodh|oil|tel|ghee|cream|dahi|curd/i.test(name)) {
    const oil = /oil|tel|ghee/i.test(name);
    for (let i=0; i<Math.ceil(6*full); i++) {
      const x = (i%3-1)*.29;
      const z = i<3 ? -.18 : .18;
      cyl(parent,oil ? '#e7ad30' : '#fff7dc',x,.41,z,.13,.13,.54,10);
      cyl(parent,oil ? '#fbd278' : '#fffbec',x,.72,z,.072,.13,.1,10);
      cyl(parent,oil ? '#ba3424' : '#29899e',x,.794,z,.08,.08,.064,10);
    }
    return;
  }
  const produce = /aloo|potato|pyaaz|onion|tamatar|tomato|lemon|nimbu|chilli|mirch|apple|orange/i.test(name);
  if (!produce) {
    for (let i=0; i<Math.ceil(4*full); i++) {
      const x = i%2 ? .225 : -.225;
      const z = i<2 ? -.19 : .19;
      const h = .48 + (i%2)*.07;
      const color = /paneer|butter/.test(name.toLowerCase()) ? '#ffecc8' : '#deb171';
      box(parent,color,x,h/2+.15,z,.403,h,.35,.038);
      box(parent,'#b04524',x,h+.153,z,.082,.018,.345);
    }
    return;
  }
  const color = /onion|pyaaz/i.test(name) ? '#a84d75' : /tomato|tamatar|apple/i.test(name) ? '#e5552c'
    : /aloo|potato/i.test(name) ? '#e7b56a' : /lemon|nimbu|orange/i.test(name) ? '#ffb124' : '#8cae31';
  for (let i = 0; i < Math.ceil(13 * full); i++) {
    const x = i < 9 ? (i%3-1)*.285 : (i%2-.5)*.28;
    const y = i < 9 ? .36 : .57;
    const z = i < 9 ? (Math.floor(i/3)-1)*.26 : (Math.floor((i-9)/2)-.5)*.25;
    ball(parent, color, x,y,z,.154,.14,.15);
    ball(parent, '#527339', x,y+.131,z,.053,.026,.052);
  }
}

function packageStock(parent: Group, venue: Venue, x: number, index: number, fill: number) {
  const height = .19 + .29*fill;
  if (venue === 'roastery') {
    // Flat-bottomed coffee bags with a folded seal and batch label.
    const paper = ['#224abd', '#c99556', '#efe6da', '#303137'][index%4];
    box(parent, paper, x,height/2,0,.267,height,.234,.024);
    box(parent, paper, x,height+.03,0,.28,.07,.09);
    box(parent, '#f5cd6a', x,height*.5,.123,.171,height*.46,.014);
    box(parent, '#20222f', x,height*.54,.134,.11,.021,.008);
  } else if (venue === 'lounge') {
    const enamel = ['#0e4b3a','#ffefcf','#763d24'][index%3];
    cyl(parent, enamel, x,height/2,0,.138,.138,height);
    cyl(parent, '#efbc66', x,height+.035,0,.144,.144,.067);
    ball(parent, '#edb451', x,height*.49,.132,.064,.081,.014);
  } else jar(parent, x, colors[index%colors.length], fill);
}

/** Everything the shelves show about the stock, so an unchanged catalogue never rebuilds them. */
export function stockKey(items: Ingredient[]) {
  return JSON.stringify(items.map(i => [i.id, i.name, i.stock, i.unit, i.reorder]));
}

/** The static shelf frame, built once per venue. Stock bays hang off the returned group. */
export function buildShelves(parent: Group, venue: Venue) {
  const [x,z,width,height] = layouts[venue].shelves;
  const shelves = group(parent,x,0,z);
  shelves.scale.set(width/4.22,height/2.98,venue === 'courtyard' ? 1 : .82);
  tag(shelves, 'inventory', 'Pantry shelves');
  const cafe = venue === 'roastery';
  const lounge = venue === 'lounge';
  const market = venue === 'bazaar';
  const plank = cafe ? '#d4b690' : lounge ? '#623722' : market ? '#179187' : board;
  const edge = cafe ? '#2a2b2d' : lounge ? '#eeb867' : market ? '#ffe584' : '#e8a954';
  if (cafe) {
    for (const x of [-2,0,2]) {
      for (const z of [-.3,.3]) box(shelves, edge, x,1.47,z,.053,2.94,.053);
    }
  } else {
    box(shelves, lounge ? '#351e1a' : dark, 0, 1.46, -.31, 4.13, 2.89, .11);
    for (const x of [-2.05,-1.03,0,1.03,2.05]) {
      box(shelves, plank, x,1.46,0,.086,2.92,.77);
      if (lounge) cyl(shelves, edge, x,1.46,.4,.035,.035,2.92);
    }
  }
  for (let row = 0; row <= 4; row++) {
    box(shelves, plank, 0,.11+row*.71,0,4.22,.112,.8);
    box(shelves, edge, 0,.13+row*.71,.4,4.21,.032,.024);
    if (market && row < 4) box(shelves, '#ef5d26', 0,.235+row*.71,.37,4.2,.09,.05);
  }
  return shelves;
}

/** Stock bays on the shelves and produce bins in front. Returns the new groups so they can be replaced later. */
export function buildStock(shelves: Group, parent: Group, items: Ingredient[], venue: Venue) {
  const market = venue === 'bazaar';
  const built: Group[] = [];

  // Sixteen bays. When a catalogue outgrows the shelves, each bay shows
  // the average of its individual stock ratios, never a sum of unlike units.
  const bays = Array.from({length: 16}, () => [] as Ingredient[]);
  const priority = (item: Ingredient) => /tomato|tamatar|aloo|potato|mirch|pyaaz|onion|doodh|milk|oil/i.test(item.name);
  const ordered = [...items].sort((a,b) => Number(priority(b)) - Number(priority(a)));
  ordered.forEach((item, i) => { bays[i % bays.length].push(item); });
  for (const [index, entries] of bays.entries()) {
    if (!entries.length) continue;
    // Eighths keep the package sizes (and the geometry cache keys) to a small fixed set.
    const raw = entries.reduce((sum, item) => sum + supply(item), 0) / entries.length;
    const fill = raw > 0 ? Math.max(1/8, Math.round(raw*8)/8) : 0;
    const item = entries[0];
    const label = entries.length === 1 ? `${item.name} · ${item.stock} ${item.unit}` : entries.map(i => i.name).join(', ');
    const action = entries.length === 1 ? 'item:' + item.id : 'inventory';
    const bay = group(shelves, (index%4-1.5)*1.026, .169+Math.floor(index/4)*.71, .1);
    tag(bay, action, label);
    built.push(bay);
    const alert = entries.some(i => i.stock <= i.reorder);
    box(bay, alert ? '#f0612b' : '#ffe6a9', 0,-.057,.32,.31,.095,.038);
    const count = Math.ceil(fill*3);
    for (let j=0; j<count; j++) packageStock(bay, venue, (j-(count-1)/2)*.305, index, fill);
    // Shelf stock sits in the shelves' own shade: keeping its sixteen bays out of
    // the shadow map saves sixteen shadow-pass draws for no visible change.
    bay.traverse(node => { node.castShadow = false; });
    if (index < 6 && (market || venue === 'courtyard')) {
      const bin = market
        ? group(parent, -7.05+(index%3)*1.2, 0, -1.67 + Math.floor(index/3)*.86)
        : group(parent, -6.95+(index%3)*1.31, 0, -2.12 + Math.floor(index/3)*1.2);
      if (market) bin.scale.setScalar(.84);
      tag(bin, action, label);
      built.push(bin);
      bin.rotation.y = -.1 + index*.048;
      crate(bin, fill, entries.length === 1 ? item.name : '');
    }
  }
  return built;
}
