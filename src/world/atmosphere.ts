import { layouts } from './layout';
import type { Venue } from './themes';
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
  function bind() {
    actors.length = 0;
    // Hidden (cached) venues keep their actors out of the contact shadows.
    models.traverseVisible(node => {
      switch(node.userData.action) {
        case 'greet': actors.push({node,x:.55,z:.5}); break;
        case 'pet': actors.push({node,x:.51,z:.57}); break;
        case 'chick': actors.push({node,x:.45,z:.42}); break;
        case 'deliveries': if (node.userData.moving) actors.push({node,x:.73,z:.62}); break;
        case 'suppliers': if (node.userData.moving) actors.push({node,x:1.45,z:2.4}); break;
      }
    });
  }
  function update(lit: boolean, evening: boolean, venue: Venue) {
    for (const {node,x,z} of actors) {
      if (!node.visible) continue;
      const {x: px,z: pz} = node.position;
      const ground = node.userData.action === 'chick' ? -.067 : px >= 4 ? .003 : node.position.y > .03 ? .046 : .009;
      shadows.add(px,ground,pz,x,z);
    }
    const layout = layouts[venue];
    const [sx,sz,width] = layout.shelves;
    shadows.add(sx,.014,sz,width*.8,1.28);
    for (const [x,z,rx,rz] of layout.furniture) {
      shadows.add(x,.015,z,rx*1.44+.09,rz*1.5+.14);
    }
    shadows.finish(.48);
    if (lit && venue === 'courtyard') {
      for (const [x,z] of [[-8.4,4.92],[-2.32,5.9],[3.67,5.93],[8.55,3.35],[8.55,-2.13]]) {
        pools.add(x,-.061,z,1.95,1.95);
      }
    }
    if (lit) {
      pools.add(6.3,.014,-1.6,2.55,3.6);
      pools.add(0,.047,1.1,4,3.7);
    }
    pools.finish(evening ? .28 : .04);
  }
  return { bind, update };
}
