import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

type Parent = T.Object3D;
type Point = [number, number, number];
const shapes = new Map<string, T.BufferGeometry>();
const paints = new Map<string, T.MeshLambertMaterial>();

function shape(key: string, make: () => T.BufferGeometry) {
  if (!shapes.has(key)) shapes.set(key, make());
  return shapes.get(key)!;
}

export function material(color: string) {
  if (!paints.has(color)) paints.set(color, new T.MeshLambertMaterial({ color }));
  return paints.get(color)!;
}

export function group(parent: Parent, x = 0, y = 0, z = 0) {
  const node = new T.Group();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

export function tag(object: Parent, action: string, label: string, feedback?: string) {
  object.userData.action = action;
  object.userData.label = label;
  if (feedback) object.userData.feedback = feedback;
}

function mesh(parent: Parent, geometry: T.BufferGeometry, color: string, x: number, y: number, z: number) {
  const object = new T.Mesh(geometry, material(color));
  // Parts cast by default; set castShadow = false to keep one out of the shadow map.
  object.castShadow = true;
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

export function box(parent: Parent, color: string, x: number, y: number, z: number, w: number, h: number, d: number, radius = 0) {
  if (radius > 0) {
    const geometry = shape(`box:${w},${h},${d},${radius}`, () => new RoundedBoxGeometry(w, h, d, 1, radius));
    return mesh(parent, geometry, color, x, y, z);
  }
  const object = mesh(parent, shape('cube', () => new T.BoxGeometry()), color, x, y, z);
  object.scale.set(w, h, d);
  return object;
}

export function ball(parent: Parent, color: string, x: number, y: number, z: number, rx: number, ry = rx, rz = rx) {
  const object = mesh(parent, shape('sphere', () => new T.SphereGeometry(1, 10, 7)), color, x, y, z);
  object.scale.set(rx, ry, rz);
  return object;
}

export function cyl(parent: Parent, color: string, x: number, y: number, z: number, top: number, bottom: number, height: number, sides = 16) {
  const radius = Math.max(top, bottom);
  const geometry = shape(`cylinder:${top / radius},${bottom / radius},${sides}`, () =>
    new T.CylinderGeometry(top / radius, bottom / radius, 1, sides));
  const object = mesh(parent, geometry, color, x, y, z);
  object.scale.set(radius, height, radius);
  return object;
}

export function rod(parent: Parent, color: string, from: Point, to: Point, radius: number) {
  const start = new T.Vector3(...from);
  const delta = new T.Vector3(...to).sub(start);
  const center = start.addScaledVector(delta, .5);
  const object = cyl(parent, color, center.x, center.y, center.z, radius, radius, delta.length(), 8);
  object.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
  return object;
}
