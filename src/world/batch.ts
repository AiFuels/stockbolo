import * as T from 'three';

type Part = T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>;
type Swatch = { color: string; start: number; end: number };
export type Palette = Record<string, string>;

// Keep one draw per interactive or independently animated part. Bake local
// transforms and color runs once, retaining pivots for picking and motion.
export function batch(root: T.Group) {
  root.updateWorldMatrix(true, true);
  const buckets = new Map<T.Object3D, Part[]>();
  function gather(node: T.Object3D, pivot: T.Object3D) {
    if (node.userData.action || node.userData.moving) pivot = node;
    if (node instanceof T.Mesh) {
      if (pivot === node) {
        node.castShadow = node.receiveShadow = true;
        node.material = node.material.clone();
        node.userData.paint = '#' + node.material.color.getHexString();
      } else {
        if (!buckets.has(pivot)) buckets.set(pivot, []);
        buckets.get(pivot)!.push(node as Part);
      }
    }
    for (const child of node.children) gather(child, pivot);
  }
  gather(root, root);
  for (const [pivot, parts] of buckets) {
    const local = pivot.matrixWorld.clone().invert();
    let count = 0;
    let indexCount = 0;
    for (const part of parts) {
      const geo = part.geometry;
      count += geo.attributes.position.count;
      indexCount += geo.index?.count ?? geo.attributes.position.count;
    }
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const indices = new Uint32Array(indexCount);
    const runs: Swatch[] = [];
    const vector = new T.Vector3();
    const transform = new T.Matrix4();
    const normal = new T.Matrix3();
    let cursor = 0;
    let offset = 0;
    for (const part of parts) {
      transform.multiplyMatrices(local, part.matrixWorld);
      normal.getNormalMatrix(transform);
      const geo = part.geometry;
      if (!geo.attributes.normal) geo.computeVertexNormals();
      const n = geo.attributes.position.count;
      for (let i = 0; i < n; i++) {
        vector.fromBufferAttribute(geo.attributes.position, i).applyMatrix4(transform).toArray(positions, (offset + i) * 3);
        vector.fromBufferAttribute(geo.attributes.normal, i).applyNormalMatrix(normal).toArray(normals, (offset + i) * 3);
      }
      const flip = transform.determinant() < 0;
      const end = geo.index?.count ?? n;
      for (let i = 0; i < end; i++) {
        const k = flip ? i + 2 - 2 * (i % 3) : i;
        indices[cursor++] = offset + (geo.index ? geo.index.getX(k) : k);
      }
      runs.push({ color: '#' + part.material.color.getHexString(), start: offset, end: offset + n });
      offset += n;
      part.removeFromParent();
    }
    const geo = new T.BufferGeometry();
    geo.setIndex(new T.BufferAttribute(indices, 1));
    geo.setAttribute('position', new T.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new T.BufferAttribute(normals, 3));
    geo.setAttribute('color', new T.BufferAttribute(new Float32Array(count * 3), 3));
    geo.computeBoundingBox();
    const merged = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }));
    merged.castShadow = merged.receiveShadow = true;
    merged.userData.runs = runs;
    pivot.add(merged);
  }
}

export function paint(root: T.Group, palette: Palette, lit: boolean) {
  const colors = new Map<string, T.Color>();
  const tint = (key: string) => {
    if (!colors.has(key)) {
      const color = new T.Color(palette[key] ?? key);
      if (key === '#ffdf83') color.multiplyScalar(lit ? 3.6 : .45);
      colors.set(key, color);
    }
    return colors.get(key)!;
  };
  root.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    if (node.userData.paint) node.material.color.copy(tint(node.userData.paint));
    const runs: Swatch[] = node.userData.runs;
    if (!runs) return;
    const attribute = node.geometry.attributes.color;
    for (const run of runs) {
      const rgb = tint(run.color);
      for (let i = run.start; i < run.end; i++) attribute.setXYZ(i, rgb.r, rgb.g, rgb.b);
    }
    attribute.needsUpdate = true;
  });
}

export function clearBatch(root: T.Group) {
  root.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    if (node.userData.runs) node.geometry.dispose();
    node.material.dispose();
  });
  root.clear();
}
