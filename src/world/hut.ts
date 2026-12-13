import type * as THREE from 'three';
import { ball, box, cyl, group, rod, tag } from './kit';

const timber = '#743b23';
const dark = '#4d291f';
const teak = '#a2572b';
const brass = '#e7a637';
const ivory = '#ffe1a2';
const teal = '#197468';
const pine = '#105449';
const mango = '#efb865';
const clay = ['#a84129', '#c55431', '#d9683e', '#e37f4d', '#bd4926'];
const boards = ['#bd743f', '#bc7139', '#cf884b', '#c78149', '#b76c37'];

function deck(parent: THREE.Group) {
  const floor = group(parent);
  tag(floor, 'walk', 'Wooden veranda');
  box(floor, dark, -2, -.24, .45, 12, .28, 9.9);
  // Offset the seams as a carpenter would, clipping the last board at the edge.
  const width = 9.9 / 28;
  for (let row = 0; row < 28; row++) {
    const z = -4.5 + (row + .5) * width;
    let left = -8;
    for (let i = 0; left < 4; i++) {
      const length = i ? 2.6 + (row * 7 + i * 3) % 6 * .12 : .9 + row * .83 % 2.1;
      const right = left + length > 3.42 ? 4 : left + length;
      const tone = boards[(row * 7 + i * i + i * 3) % boards.length];
      box(floor, tone, (left + right) / 2, -.06, z, right - left - .014, .12, width - .014);
      if (i && (i + row) % 3 === 0) {
        for (const offset of [-.095, .095]) cyl(floor, timber, left + .08, 0, z + offset, .014, .014, .005, 6);
      }
      left = right;
    }
  }
  box(floor, teak, -2, -.16, 5.41, 12.08, .32, .12);
  box(floor, timber, -2, -.26, 5.48, 12.1, .07, .05);
  for (const x of [-7.96, 3.96]) {
    box(floor, teak, x, -.08, .45, .12, .19, 9.9);
    box(floor, timber, x, -.21, .45, .14, .08, 9.9);
  }
}

// The carved collars echo the turned wooden balusters on the veranda.
function post(parent: THREE.Group, x: number, z: number, height: number) {
  const pole = group(parent, x, 0, z);
  box(pole, timber, 0, height / 2, 0, .23, height, .23);
  box(pole, teak, 0, height / 2, .115, .13, height, .014);
  for (const side of [-1, 1]) {
    box(pole, dark, side * .075, height / 2, .12, .017, height, .015);
  }
  for (const [y, base, top, color] of [
    [.15, .24, .24, dark], [.33, .25, .25, teal], [.43, .25, .17, teak],
    [.53, .18, .18, brass], [height - .46, .17, .18, brass],
    [height - .34, .18, .26, teak], [height - .22, .25, .25, teal],
    [height - .14, .26, .31, timber],
  ] as const) {
    cyl(pole, color, 0, y, 0, top, base, y === .15 ? .3 : color === brass ? .05 : .12, 8);
  }
  box(pole, brass, 0, height - .72, .136, .112, .112, .02).rotation.z = Math.PI / 4;
}

function windowFrame(parent: THREE.Group, x: number) {
  const frame = group(parent, x, 1.48, -4.17);
  tag(frame, 'time', 'Window light');
  box(frame, dark, 0, .79, 0, 1.65, 1.66, .11);
  box(frame, '#ffdf83', 0, .79, .064, 1.46, 1.46, .04);
  for (const y of [.05, .93, 1.53]) box(frame, teak, 0, y, .11, 1.58, .07, .09);
  for (const dx of [-.7, -.35, 0, .35, .7]) box(frame, timber, dx, .79, .1, .05, 1.47, .08);
  for (const side of [-1, 1]) {
    const shutter = group(frame, side * 1.06, .79, .1);
    shutter.rotation.y = -side * .22;
    box(shutter, pine, 0, 0, 0, .5, 1.61, .1);
    for (let i = 0; i < 9; i++) {
      box(shutter, i % 2 ? teal : '#218271', 0, (i - 4) * .153, .06, .42, .134, .084).rotation.x = -.36;
    }
    for (const edge of [-1, 1]) {
      box(shutter, '#2d9782', edge * .22, 0, .07, .06, 1.59, .08);
      box(shutter, brass, -side * .15, edge * .54, .13, .2, .05, .04);
    }
  }
  box(frame, teal, 0, 0, .15, 1.82, .13, .33);
  box(frame, teal, 0, 1.62, .1, 1.84, .13, .26);
  box(frame, brass, 0, 1.69, .1, 1.91, .04, .3);
}

function splashback(parent: THREE.Group) {
  for (let i = 0; i < 19; i++) {
    const x = -2.95 + i * .36;
    box(parent, i % 2 ? teal : ivory, x, 1.22, -4.195, .35, .35, .07);
    box(parent, i % 2 ? ivory : '#bd4926', x, 1.22, -4.15, .19, .19, .03).rotation.z = Math.PI / 4;
    box(parent, i % 2 ? '#bd4926' : ivory, x, 1.22, -4.127, .075, .075, .025);
  }
  for (const y of [1.015, 1.425]) box(parent, pine, .3, y, -4.16, 6.91, .05, .115);
}

function lamp(parent: THREE.Group, x: number, top: number, z: number) {
  const lantern = group(parent, x, top, z);
  tag(lantern, 'lights', 'Brass pendant');
  cyl(lantern, dark, 0, -.19, 0, .018, .018, .4, 6);
  cyl(lantern, brass, 0, -.4, 0, .045, .12, .12);
  cyl(lantern, '#b36b25', 0, -.5, 0, .11, .275, .14);
  cyl(lantern, brass, 0, -.57, 0, .285, .285, .04);
  ball(lantern, '#ffdf83', 0, -.68, 0, .166, .195, .166);
  cyl(lantern, brass, 0, -.85, 0, .104, .052, .103, 10);
}

// Loops of marigolds and folded mango leaves, strung between the eave supports.
function toran(parent: THREE.Group, from: number, to: number, top: number, z: number) {
  const count = Math.ceil((to - from) / .19);
  const swag = group(parent, from, top, z);
  const step = (to - from) / count;
  for (let i = 0; i <= count; i++) {
    const x = i * step;
    const y = -.28 * Math.sin(i / count * Math.PI);
    const color = i % 4 < 2 ? '#f58517' : '#ffc72f';
    cyl(swag, color, x, y, 0, .098, .105, .104, 8).rotation.x = Math.PI / 2;
    if (i % 3 === 1) {
      const leaf = cyl(swag, i % 2 ? '#507f36' : '#74943a', x, y - .18, 0, .077, .008, .25, 5);
      leaf.rotation.z = i % 2 ? .22 : -.22;
    }
  }
}

function roof(parent: THREE.Group, left: number, right: number, front: number, height: number, depth: number) {
  const span = right - left;
  const center = (left + right) / 2;
  const rise = depth * .46;
  const pitch = Math.atan2(rise, depth);
  const rows = Math.ceil(depth / .54);
  const columns = Math.ceil(span / .316);
  const spacing = span / columns;
  const ridge = front - depth;
  const length = Math.hypot(rise, depth);
  const beam = group(parent, center, height, front);
  box(beam, dark, 0, -.13, 0, span, .28, .25);
  box(beam, teal, 0, -.18, .14, span, .15, .07);
  box(beam, brass, 0, -.26, .145, span + .02, .034, .077);
  // Tapered overlapping clay channels form a ridged profile from any camera angle.
  box(parent, '#a84129', center, height + rise / 2, front - depth / 2, span, .12, length).rotation.x = pitch;
  for (let col = 0; col < columns; col++) {
    const x = left + (col + .5) * spacing;
    for (let row = 0; row < rows; row++) {
      const fraction = (row + .5) / rows;
      const color = clay[(col * 7 + row * 3 + col * row + Math.floor(col / 3)) % clay.length];
      const tile = cyl(parent, color, x, height + rise * fraction + .065, front - depth * fraction,
        spacing * .53, spacing * .45, length / rows + .095, 10);
      tile.rotation.x = Math.PI / 2 + pitch - .083;
      tile.scale.z *= .68;
    }
    if (col % 2 === 0) {
      box(parent, ivory, x, height - .18, front + .188, .08, .08, .025).rotation.z = Math.PI / 4;
    }
  }
  rod(parent, '#bd4926', [left - .04, height + rise + .1, ridge], [right + .04, height + rise + .1, ridge], .165);
  for (const x of [left + .09, right - .09]) {
    box(parent, teak, x, height + rise / 2 - .07, front - depth / 2, .18, .25, length + .14).rotation.x = pitch;
    cyl(parent, '#d9683e', x, height + rise + .3, ridge, .025, .147, .27, 8);
  }
}

export function buildHut(parent: THREE.Group) {
  deck(parent);
  const pantry = group(parent);
  const kitchen = group(parent);
  const dock = group(parent);
  tag(pantry, 'inventory', 'Store room');
  tag(kitchen, 'orders', 'Kitchen');
  tag(dock, 'suppliers', 'Delivery veranda');

  box(pantry, mango, -5.62, 1.76, -4.36, 4.75, 3.52, .25);
  box(kitchen, mango, .37, 1.97, -4.36, 7.25, 3.94, .25);
  box(kitchen, ivory, .37, 3.39, -4.21, 7.25, .12, .06);
  box(pantry, timber, -7.94, .35, -1.96, .115, .7, 4.7);
  box(pantry, teal, -7.94, .73, -1.96, .19, .1, 4.82);
  for (let i = 0; i < 12; i++) box(pantry, teak, -7.85, .34, -4.05 + i * .38, .075, .63, .28);
  windowFrame(kitchen, -1.42);
  windowFrame(kitchen, 2.05);
  splashback(kitchen);
  post(pantry, -7.91, -3.77, 3.67);
  post(kitchen, -3.25, -3.98, 4.05);
  post(kitchen, 3.87, -3.88, 4.05);
  post(dock, 4.23, -3.12, 3.55);
  post(dock, 8.18, -3.12, 3.55);
  roof(pantry, -8.36, -3.19, -3.72, 3.67, 1.69);
  roof(kitchen, -3.5, 4.2, -3.72, 4.05, 1.92);
  roof(dock, 3.95, 8.44, -2.94, 3.55, 1.83);
  for (const [room, start, end, y, z] of [
    [pantry, -7.91, -3.25, 3.67, -3.72],
    [kitchen, -3.25, 3.87, 4.05, -3.72],
    [dock, 4.23, 8.18, 3.55, -2.94],
  ] as const) {
    rod(room, teak, [start, y - .86, z], [start + .76, y - .22, z], .086);
    rod(room, teak, [end, y - .86, z], [end - .76, y - .22, z], .086);
    const middle = (start + end) / 2;
    toran(room, start, middle, y - .21, z + .22);
    toran(room, middle, end, y - .21, z + .22);
    lamp(room, middle, y - .14, z + .31);
  }
}
