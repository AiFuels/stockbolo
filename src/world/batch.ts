import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, FrontSide, Matrix3, Matrix4, Mesh, MeshLambertMaterial, Ray, Sphere, Vector3,
  type Group, type Intersection, type Object3D, type Raycaster,
} from 'three';

type Part = Mesh<BufferGeometry, MeshLambertMaterial>;
type Swatch = { color: string; start: number; end: number };
export type Palette = Record<string, string>;
type Bucket = { pivot: Object3D; cast: boolean; open: boolean; parts: Part[] };
/** Pick index of a merged mesh: a box per source part, a box per run of CHUNK parts, and each part's index range. */
type PickIndex = { parts: Float32Array; chunks: Float32Array; ranges: Uint32Array };
const CHUNK = 16;

/** Open or flat geometry (leaf blades, cloth panels, planes) must be drawn from both sides. */
export function isOpen(part: Mesh) {
  if (part.userData.doubleSide || (part.material as MeshLambertMaterial).side === DoubleSide) return true;
  const geo = part.geometry as BufferGeometry & { parameters?: Record<string, number | boolean> };
  const p = geo.parameters ?? {};
  switch (geo.type) {
    case 'BoxGeometry': case 'RoundedBoxGeometry': case 'SphereGeometry': case 'IcosahedronGeometry':
    case 'OctahedronGeometry': case 'DodecahedronGeometry': case 'TetrahedronGeometry': case 'ExtrudeGeometry':
      return false;
    case 'CylinderGeometry': case 'ConeGeometry':
      return !!p.openEnded || (p.thetaLength as number) < Math.PI * 2;
    case 'TorusGeometry':
      return (p.arc as number) < Math.PI * 2;
    // Planes, circles, rings, lathes, shapes and hand-built buffers.
    default:
      return true;
  }
}

/** Smallest index type that can address `count` vertices. */
export function indexArray(count: number, length: number) {
  return count <= 65535 ? new Uint16Array(length) : new Uint32Array(length);
}

// Keep one draw per interactive or independently animated part. Bake local
// transforms and color runs once, retaining pivots for picking and motion.
// Parts are bucketed by (pivot, casts a shadow, needs both sides), so ground
// that opts out of shadows stays out of the shadow pass and closed solids are
// drawn front-side only. Anything under a `moving` node never casts: the
// shadow map is only redrawn when the static scene changes.
// Already merged meshes are left alone, so a root can be batched again after
// new children are added.
export function batch(root: Group, options: { shadows?: boolean } = {}) {
  const shadows = options.shadows ?? true;
  root.updateWorldMatrix(true, true);
  const buckets = new Map<string, Bucket>();
  const ids = new Map<Object3D, number>();
  function gather(node: Object3D, pivot: Object3D, still: boolean) {
    if (node.userData.runs) return;
    if (node.userData.moving) still = false;
    if (node.userData.action || node.userData.moving) pivot = node;
    if (node instanceof Mesh && !node.userData.paint) {
      if (pivot === node) {
        node.castShadow = shadows && still && node.castShadow;
        node.receiveShadow = true;
        node.material = node.material.clone();
        node.userData.paint = '#' + node.material.color.getHexString();
      } else {
        const cast = shadows && still && node.castShadow;
        const open = isOpen(node);
        if (!ids.has(pivot)) ids.set(pivot, ids.size);
        const key = `${ids.get(pivot)}:${+cast}:${+open}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = { pivot, cast, open, parts: [] };
          buckets.set(key, bucket);
        }
        bucket.parts.push(node as Part);
      }
    }
    for (const child of [...node.children]) gather(child, pivot, still);
  }
  gather(root, root, true);
  const transform = new Matrix4();
  const normal = new Matrix3();
  const meshes: Mesh[] = [];
  for (const { pivot, cast, open, parts } of buckets.values()) {
    const local = pivot.matrixWorld.clone().invert();
    let count = 0;
    let indexCount = 0;
    for (const part of parts) {
      const geo = part.geometry;
      if (!geo.attributes.normal) geo.computeVertexNormals();
      count += geo.attributes.position.count;
      indexCount += geo.index?.count ?? geo.attributes.position.count;
    }
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const indices = indexArray(count, indexCount);
    const runs: Swatch[] = [];
    const boxes = new Float32Array(parts.length * 6);
    const ranges = new Uint32Array(parts.length * 2);
    let cursor = 0;
    let offset = 0;
    for (const part of parts) {
      transform.multiplyMatrices(local, part.matrixWorld);
      normal.getNormalMatrix(transform);
      const geo = part.geometry;
      const n = geo.attributes.position.count;
      bake(geo.attributes.position as BufferAttribute, geo.attributes.normal as BufferAttribute, transform, normal, positions, normals, offset, n);
      bounds(positions, offset, n, boxes, runs.length * 6);
      ranges[runs.length * 2] = cursor;
      const flip = transform.determinant() < 0;
      const source = geo.index?.array;
      const end = source ? source.length : n;
      if (source && !flip) {
        for (let i = 0; i < end; i++) indices[cursor++] = offset + source[i];
      } else {
        // Mirrored parts reverse each triangle's winding to keep their faces outward.
        for (let i = 0; i < end; i++) {
          const k = flip ? i + 2 - 2 * (i % 3) : i;
          indices[cursor++] = offset + (source ? source[k] : k);
        }
      }
      ranges[runs.length * 2 + 1] = cursor - ranges[runs.length * 2];
      runs.push({ color: '#' + part.material.color.getHexString(), start: offset, end: offset + n });
      offset += n;
      part.removeFromParent();
    }
    const geo = new BufferGeometry();
    geo.setIndex(new BufferAttribute(indices, 1));
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    geo.setAttribute('normal', new BufferAttribute(normals, 3));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(count * 3), 3));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const merged = new Mesh(geo, new MeshLambertMaterial({ vertexColors: true, side: open ? DoubleSide : FrontSide }));
    merged.castShadow = cast;
    merged.receiveShadow = true;
    merged.userData.runs = runs;
    merged.userData.pick = { parts: boxes, chunks: chunkBoxes(boxes), ranges } satisfies PickIndex;
    merged.raycast = raycastMerged;
    pivot.add(merged);
    meshes.push(merged);
  }
  return meshes;
}

// Inline affine transform on the raw arrays: about 3x faster than
// Vector3.fromBufferAttribute/applyMatrix4/toArray per vertex.
function bake(position: BufferAttribute, normal: BufferAttribute, transform: Matrix4, normalMatrix: Matrix3,
  positions: Float32Array, normals: Float32Array, offset: number, n: number) {
  const m = transform.elements;
  const q = normalMatrix.elements;
  const plain = (a: BufferAttribute) => !(a as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute && a.itemSize === 3 && !a.normalized;
  const fast = plain(position) && plain(normal);
  const pa = position.array, na = normal.array;
  for (let i = 0, o = offset * 3; i < n; i++, o += 3) {
    const j = i * 3;
    const x = fast ? pa[j] : position.getX(i), y = fast ? pa[j + 1] : position.getY(i), z = fast ? pa[j + 2] : position.getZ(i);
    positions[o] = m[0] * x + m[4] * y + m[8] * z + m[12];
    positions[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    positions[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    const u = fast ? na[j] : normal.getX(i), v = fast ? na[j + 1] : normal.getY(i), w = fast ? na[j + 2] : normal.getZ(i);
    const nx = q[0] * u + q[3] * v + q[6] * w;
    const ny = q[1] * u + q[4] * v + q[7] * w;
    const nz = q[2] * u + q[5] * v + q[8] * w;
    const len = Math.hypot(nx, ny, nz) || 1;
    normals[o] = nx / len;
    normals[o + 1] = ny / len;
    normals[o + 2] = nz / len;
  }
}

function bounds(positions: Float32Array, offset: number, n: number, out: Float32Array, at: number) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let o = offset * 3, end = (offset + n) * 3; o < end; o += 3) {
    const x = positions[o], y = positions[o + 1], z = positions[o + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  out.set([x0, y0, z0, x1, y1, z1], at);
}

function chunkBoxes(parts: Float32Array) {
  const count = parts.length / 6;
  const chunks = new Float32Array(Math.ceil(count / CHUNK) * 6);
  for (let c = 0; c * CHUNK < count; c++) {
    chunks.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], c * 6);
    for (let p = c * CHUNK; p < Math.min(count, (c + 1) * CHUNK); p++) {
      for (let k = 0; k < 3; k++) {
        chunks[c * 6 + k] = Math.min(chunks[c * 6 + k], parts[p * 6 + k]);
        chunks[c * 6 + 3 + k] = Math.max(chunks[c * 6 + 3 + k], parts[p * 6 + 3 + k]);
      }
    }
  }
  return chunks;
}

// Slab test: entry distance of the ray into box i, or Infinity on a miss.
function enter(ray: Ray, boxes: Float32Array, i: number) {
  const o = ray.origin, d = ray.direction;
  let near = 0, far = Infinity;
  for (let k = 0; k < 3; k++) {
    const origin = k === 0 ? o.x : k === 1 ? o.y : o.z;
    const dir = k === 0 ? d.x : k === 1 ? d.y : d.z;
    const lo = boxes[i * 6 + k], hi = boxes[i * 6 + 3 + k];
    if (Math.abs(dir) < 1e-12) {
      if (origin < lo || origin > hi) return Infinity;
      continue;
    }
    let t0 = (lo - origin) / dir, t1 = (hi - origin) / dir;
    if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
    if (t0 > near) near = t0;
    if (t1 < far) far = t1;
    if (near > far) return Infinity;
  }
  return near;
}

const local = new Ray();
const inverse = new Matrix4();
const sphere = new Sphere();
const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3(), best = new Vector3();

// Nearest-hit raycast for merged meshes: rejects parts by their boxes, so a
// ray tests a few dozen triangles instead of every triangle of a 50k-triangle
// garden (about 0.05 ms instead of several ms per pick).
function raycastMerged(this: Mesh, raycaster: Raycaster, intersects: Intersection[]) {
  const geo = this.geometry;
  const pick: PickIndex = this.userData.pick;
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  sphere.copy(geo.boundingSphere!).applyMatrix4(this.matrixWorld);
  if (!raycaster.ray.intersectsSphere(sphere)) return;
  inverse.copy(this.matrixWorld).invert();
  local.copy(raycaster.ray).applyMatrix4(inverse);
  const position = geo.attributes.position.array;
  const index = geo.index!.array;
  const cull = (this.material as MeshLambertMaterial).side === FrontSide;
  let nearest = Infinity;
  const parts = pick.ranges.length / 2;
  for (let chunk = 0; chunk * CHUNK < parts; chunk++) {
    if (enter(local, pick.chunks, chunk) >= nearest) continue;
    for (let p = chunk * CHUNK, end = Math.min(parts, p + CHUNK); p < end; p++) {
      if (enter(local, pick.parts, p) >= nearest) continue;
      for (let i = pick.ranges[p * 2], last = i + pick.ranges[p * 2 + 1]; i < last; i += 3) {
        a.fromArray(position, index[i] * 3);
        b.fromArray(position, index[i + 1] * 3);
        c.fromArray(position, index[i + 2] * 3);
        if (!local.intersectTriangle(a, b, c, cull, hit)) continue;
        const t = hit.distanceToSquared(local.origin);
        if (t < nearest) { nearest = t; best.copy(hit); }
      }
    }
  }
  if (nearest === Infinity) return;
  const point = best.clone().applyMatrix4(this.matrixWorld);
  const distance = raycaster.ray.origin.distanceTo(point);
  if (distance < raycaster.near || distance > raycaster.far) return;
  intersects.push({ distance, point, object: this });
}

export function paint(root: Object3D, palette: Palette, lit: boolean) {
  const colors = new Map<string, Color>();
  const tint = (key: string) => {
    if (!colors.has(key)) {
      const color = new Color(palette[key] ?? key);
      if (key === '#ffdf83') color.multiplyScalar(lit ? 3.6 : .45);
      colors.set(key, color);
    }
    return colors.get(key)!;
  };
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    if (node.userData.paint) node.material.color.copy(tint(node.userData.paint));
    const runs: Swatch[] = node.userData.runs;
    if (!runs) return;
    const attribute = node.geometry.attributes.color;
    const array = attribute.array as Float32Array;
    for (const run of runs) {
      const { r, g, b } = tint(run.color);
      for (let i = run.start * 3, end = run.end * 3; i < end; i += 3) {
        array[i] = r;
        array[i + 1] = g;
        array[i + 2] = b;
      }
    }
    attribute.needsUpdate = true;
  });
}

export function clearBatch(root: Object3D) {
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    if (node.userData.runs) node.geometry.dispose();
    node.material.dispose();
  });
  root.clear();
}
