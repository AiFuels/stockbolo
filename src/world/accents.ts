import * as THREE from 'three';
import { ball, box, cyl, group, material, rod, tag } from './kit';

const gold = '#efb649';
const bronze = '#a35d24';
const pearl = '#ffeac0';
const turn = Math.PI * 2;
const bud = new THREE.IcosahedronGeometry(1, 0);

function petal(parent: THREE.Group, color: string, x: number, y: number, z: number, size: number) {
  const shape = new THREE.Mesh(bud, material(color));
  shape.castShadow = true;
  shape.position.set(x, y, z);
  shape.scale.set(size, size, size);
  parent.add(shape);
  return shape;
}

function bloom(parent: THREE.Group, x: number, y: number, z: number) {
  const head = group(parent, x, y, z);
  head.rotation.x = -.69;
  petal(head, '#f98510', 0, 0, 0, .114);
  for (let i = 0; i < 6; i++) {
    const a = i * turn / 6;
    const colors = ['#ffac16', '#ff7114'];
    petal(head, colors[i % 2], .092 * Math.cos(a), .092 * Math.sin(a), .032, .078);
  }
  petal(head, '#ffe569', 0, 0, .097, .068);
}

function planter(parent: THREE.Group, paint: string, trim: string) {
  cyl(parent, paint, 0, .18, 0, .426, .293, .34, 12);
  cyl(parent, paint, 0, .46, 0, .356, .426, .23, 12);
  cyl(parent, trim, 0, .59, 0, .415, .415, .094, 12);
  cyl(parent, '#53301d', 0, .635, 0, .35, .35, .015);
  cyl(parent, trim, 0, .091, 0, .34, .33, .056, 12);
  for (let i = 0; i < 12; i++) {
    const face = group(parent);
    face.rotation.y = (i + .5) * turn / 12;
    box(face, trim, 0, .339, .406, .115, .115, .018).rotation.z = Math.PI / 4;
    box(face, gold, 0, .339, .418, .052, .052, .012).rotation.z = Math.PI / 4;
  }
}

function bouquet(parent: THREE.Group) {
  planter(parent, '#bc5026', pearl);
  for (let i = 0; i < 10; i++) {
    const stem = group(parent, 0, .62, 0);
    stem.rotation.y = 2.4 * i;
    const y = .33 + (i % 3) * .15;
    const x = .53 - .16 * (i % 3);
    rod(stem, '#406532', [0, 0, 0], [x, y, 0], .025);
    const leaf = petal(stem, i % 2 ? '#73a63c' : '#3e863d', x, y * .46, 0, .12);
    leaf.scale.x = .24;
    leaf.scale.y = .074;
    leaf.rotation.z = .17;
    bloom(stem, x, y, 0);
  }
  bloom(parent, 0, 1.38, 0);
}

// A brass standing oil lamp with five wicks and a small ring of offerings.
function deepam(parent: THREE.Group) {
  cyl(parent, bronze, 0, .077, 0, .43, .5, .154);
  cyl(parent, gold, 0, .18, 0, .16, .41, .12);
  cyl(parent, bronze, 0, .8, 0, .068, .097, 1.21);
  for (const y of [.28, .67, 1.22]) {
    ball(parent, gold, 0, y, 0, .14, .11, .14);
    cyl(parent, gold, 0, y + .08, 0, .145, .145, .041);
  }
  cyl(parent, bronze, 0, 1.42, 0, .446, .14, .17);
  cyl(parent, gold, 0, 1.515, 0, .466, .446, .046);
  cyl(parent, bronze, 0, 1.54, 0, .37, .37, .012);
  cyl(parent, gold, 0, 1.77, 0, .008, .112, .46);
  ball(parent, gold, 0, 1.74, 0, .104);
  for (let i = 0; i < 5; i++) {
    const wick = group(parent);
    wick.rotation.y = i * turn / 5;
    ball(wick, '#ff901b', 0, 1.597, .41, .059, .09, .059);
    cyl(wick, '#ffdf83', 0, 1.704, .41, .002, .055, .181, 7);
    bloom(wick, 0, .2, .32);
  }
}

export function buildAccents(parent: THREE.Group) {
  const decor = group(parent);
  tag(decor, 'theme', 'Restaurant themes');
  bouquet(group(decor, -7.58, 0, 1.7));
  deepam(group(decor, 3.65, 0, 3.6));
}
