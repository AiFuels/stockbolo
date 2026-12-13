import * as T from 'three';

// Procedural falloff keeps contact shadows soft even on a low-resolution
// shadow map. Each set of ellipses is a single instanced draw.
function falloff(scene: T.Scene, size: number, light: boolean) {
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: light ? T.AdditiveBlending : T.NormalBlending,
    uniforms: { strength: { value: 1 } },
    vertexShader: `
      varying vec2 plane;
      void main() {
        plane = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      varying vec2 plane;
      uniform float strength;
      void main() {
        float a = max(0., 1. - dot(plane, plane));
        gl_FragColor = vec4(${light ? '1., .55, .16' : '.13, .045, .018'}, strength * a * a);
      }
    `,
  });
  const patches = new T.InstancedMesh(new T.PlaneGeometry(2,2),material,size);
  patches.frustumCulled = false;
  scene.add(patches);
  const pose = new T.Object3D();
  pose.rotation.x = -Math.PI/2;
  let cursor = 0;
  return {
    add(x: number, y: number, z: number, rx: number, rz: number) {
      pose.position.set(x,y,z);
      pose.scale.set(rx,rz,1);
      pose.updateMatrix();
      patches.setMatrixAt(cursor++,pose.matrix);
    },
    finish(strength: number) {
      patches.count = cursor;
      patches.instanceMatrix.needsUpdate = true;
      material.uniforms.strength.value = strength;
      patches.visible = strength > 0;
      cursor = 0;
    },
  };
}

export function atmosphere(scene: T.Scene, models: T.Group) {
  const shadows = falloff(scene, 64, false);
  const pools = falloff(scene, 8, true);
  const actors: {node: T.Object3D; x: number; z: number}[] = [];
  models.traverse(node => {
    switch(node.userData.action) {
      case 'pet': actors.push({node,x:.51,z:.57}); break;
      case 'chick': actors.push({node,x:.45,z:.42}); break;
      case 'deliveries': if (node.userData.moving) actors.push({node,x:.73,z:.62}); break;
      case 'suppliers': if (node.userData.moving) actors.push({node,x:1.45,z:2.4}); break;
    }
  });
  return (lit: boolean, evening: boolean) => {
    for (const {node,x,z} of actors) {
      if (!node.visible) continue;
      const {x: px,z: pz} = node.position;
      const ground = node.userData.action === 'chick' ? -.067 : px >= 4 ? .003 : node.position.y > .03 ? .046 : .009;
      shadows.add(px,ground,pz,x,z);
    }
    for (const [x,z] of [[-4.85,3.46],[1.72,3.88]]) {
      shadows.add(x,.01,z,1.34,1.27);
      for (const side of [-1,1]) shadows.add(x+side*1.15,.01,z+.49,.57,.58);
    }
    shadows.add(0,.045,1.1,3.3,1.23);
    shadows.add(-5.5,.014,-2,3.6,2.1);
    shadows.add(.3,.012,-3.1,4.9,1.7);
    shadows.add(-7.58,.01,1.7,.88,.86);
    shadows.add(3.65,.01,3.6,.87,.87);
    shadows.finish(.48);
    if (lit) {
      for (const [x,z] of [[-8.4,4.92],[-2.32,5.9],[3.67,5.93],[8.55,3.35],[8.55,-2.13]]) {
        pools.add(x,-.061,z,1.95,1.95);
      }
      pools.add(6.3,.014,-1.6,2.55,3.6);
      pools.add(0,.047,1.1,4,3.7);
    }
    pools.finish(evening ? .28 : .04);
  };
}
