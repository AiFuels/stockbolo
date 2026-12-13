import * as T from 'three';
import { batch, clearBatch, paint } from './world/batch';
import { group, ball } from './world/kit';
import { buildGarden } from './world/garden';
import { buildHut } from './world/hut';
import { buildInterior } from './world/interior';
import { buildPantry, type Ingredient } from './world/pantry';
import { buildAccents } from './world/accents';
import { createStaff } from './world/staff';
import { createCat } from './world/cat';
import { viewCamera } from './world/camera';
import { atmosphere } from './world/atmosphere';
import { themes } from './world/themes';

type SceneEvents = {
  navigate: (action: string) => void;
  announce: (message: string) => void;
  lighting: (evening: boolean) => void;
  /** Called when the machine can't keep a usable frame rate even at the lowest quality. */
  tooSlow?: () => void;
};
export type Quality = 'high' | 'low';

export function createCafe(canvas: HTMLCanvasElement, tooltip: HTMLElement, events: SceneEvents, quality: Quality = 'high') {
  let low = quality === 'low';
  const renderer = new T.WebGLRenderer({ canvas, antialias: !low, alpha: false, powerPreference: low ? 'default' : 'high-performance', failIfMajorPerformanceCaveat: true });
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  scene.background = new T.Color('#ffdeaa');
  scene.fog = new T.Fog('#ffdeaa', 43, 64);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const world = group(scene);
  const building = group(world);
  const pantry = group(world);
  const accents = group(world);
  const garden = buildGarden(building);
  buildHut(building);
  const kitchen = buildInterior(building);
  const people = createStaff(building);
  const cat = createCat(building);
  batch(building);
  const shade = atmosphere(scene,building);

  const ambient = new T.HemisphereLight('#fff4e3','#ffc28e',1.7);
  const sun = new T.DirectionalLight('#ffecd0',2.1);
  sun.position.set(-6,14,8);
  sun.castShadow = !low;
  sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera, { left:-13, right:13, top:13, bottom:-13, near:.1, far:42 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00024;
  sun.shadow.normalBias = .022;
  scene.add(ambient,sun);
  // Point lights are costly per pixel; the low tier keeps only the hemisphere light and the sun.
  const lamps = (low ? [] : [-5.6,.3,6.1]).map(x => {
    const light = new T.PointLight('#ffaf54', 5, 8, 1.7);
    light.position.set(x, 2.8, -2.2);
    scene.add(light);
    return light;
  });
  const hearth = new T.PointLight('#ffb05b', 2, 6, 1.6);
  hearth.position.set(.1, 3.3, 2.4);
  if (!low) scene.add(hearth);

  let theme = '';
  let evening = false;
  let lit = true;
  let elapsed = 0;
  let stock: Ingredient[] | undefined;
  function lighting() {
    sun.color.set(evening ? '#b8c2ff' : '#ffecd0');
    sun.intensity = evening ? .65 : 2.05;
    ambient.color.set(evening ? '#acbcff' : '#fff6ed');
    ambient.groundColor.set(evening ? '#a27c9b' : '#ffcca2');
    ambient.intensity = evening ? 1.04 : 1.77;
    for (const light of lamps) light.intensity = lit ? evening ? 14 : 4 : 0;
    hearth.intensity = lit ? evening ? 13 : 2 : 0;
    scene.fog!.color.set(evening ? '#454264' : '#ffdeaa');
    paint(world, themes[theme].paint, lit);
    events.lighting(evening);
  }
  function style(key: string) {
    if (key === theme || !Object.hasOwn(themes, key)) return;
    theme = key;
    clearBatch(accents);
    buildAccents(accents, key);
    batch(accents);
    lighting();
  }
  function timeOfDay() {
    evening = !evening;
    lit = true;
    lighting();
  }

  const petals = Array.from({ length: 14 }, (_,i) => {
    const bud = ball(scene, i%2 ? '#ffb324' : '#fc6385',0,0,0,.065,.025,.04);
    bud.visible = false;
    return bud;
  });
  let scattered = -10;
  const burst = new T.Vector3();

  // Pick the closest visible surface and resolve its owning gameplay group.
  const ray = new T.Raycaster();
  const mouse = new T.Vector2();
  function pick(x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    mouse.set((x-rect.left)/rect.width*2-1, 1-(y-rect.top)/rect.height*2);
    ray.setFromCamera(mouse, view.camera);
    for (const hit of ray.intersectObject(world, true)) {
      let target: T.Object3D | null = null;
      let visible = true;
      for (let node: T.Object3D | null = hit.object; node; node = node.parent) {
        if (!node.visible) visible = false;
        if (!target && node.userData.action) target = node;
      }
      if (visible && target) return { target, point: hit.point };
    }
  }

  function select(x: number, y: number) {
    const hit = pick(x,y);
    if (!hit) return;
    const action = hit.target.userData.action;
    switch (action) {
      case 'walk': cat.go(hit.point.x,hit.point.z); break;
      case 'pet': cat.pet(); events.announce('Purr…'); break;
      case 'lights': lit = !lit; lighting(); break;
      case 'time': timeOfDay(); break;
      case 'tea': kitchen.serve(elapsed); events.announce('Two cutting chais, ready!'); break;
      case 'cook': kitchen.stir(elapsed); events.announce('Simmering on the stove'); break;
      case 'bell':
      case 'greet': people.greet(); events.announce('Namaste!'); break;
      case 'garden':
      case 'chick':
        scattered = elapsed;
        burst.copy(hit.point);
        if (reduced.matches) events.announce(hit.target.userData.label);
        break;
      default: events.navigate(action);
    }
  }
  const view = viewCamera(canvas, select);
  let hovered: T.Object3D | undefined;
  function highlight(target?: T.Object3D) {
    if (target === hovered) return;
    const glow = (node: T.Object3D, color: number) => {
      if (node instanceof T.Mesh) node.material.emissive.setHex(color);
    };
    hovered?.traverse(node => glow(node, 0));
    hovered = target;
    if (target?.userData.action !== 'walk') target?.traverse(node => glow(node, 0x362106));
    canvas.style.cursor = target ? 'pointer' : 'grab';
    tooltip.hidden = !target;
    tooltip.textContent = target?.userData.action === 'walk' ? 'Call the cat' : target?.userData.label;
  }
  let pointer: PointerEvent | null = null;
  canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') pointer = e; });
  function clearHover() {
    pointer = null;
    highlight();
  }
  for (const event of ['pointerleave','pointerdown','pointerup','pointercancel','wheel','keydown']) {
    canvas.addEventListener(event, clearHover);
  }

  let maxRatio = low ? 1 : 1.7;
  const fit = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, maxRatio, Math.sqrt((low ? 1200000 : 3000000) / (width*height))));
    renderer.setSize(width,height,false);
    view.resize(width,height);
  };
  const resize = new ResizeObserver(fit);
  resize.observe(canvas);

  // Step down if frames are slow: first drop shadows, lights and resolution, then give up on 3D.
  function degrade() {
    if (!low) {
      low = true;
      renderer.shadowMap.enabled = false;
      sun.castShadow = false;
      for (const light of [...lamps, hearth]) light.removeFromParent();
      lamps.length = 0;
      ambient.intensity += .3;
      scene.traverse(node => { if (node instanceof T.Mesh) (Array.isArray(node.material) ? node.material : [node.material]).forEach(m => m.needsUpdate = true); });
      maxRatio = 1;
      fit();
      return;
    }
    renderer.setAnimationLoop(null);
    events.tooSlow?.();
  }
  let sampleStart = 0, sampleFrames = 0, checks = 0;
  // Only off-screen canvases skip work; the tab-hidden case is handled in frame().
  let onScreen = true;
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }).observe(canvas);
  for (const particle of building.getObjectsByProperty('name', 'steam')) {
    if (particle instanceof T.Mesh) {
      particle.material.transparent = true;
      particle.material.opacity = .34;
      particle.material.depthWrite = false;
      particle.castShadow = false;
    }
  }
  let last = 0;
  let paused = false;
  let pauseAt = Infinity;
  function frame(now: number) {
    if (document.hidden || !onScreen || paused && now > pauseAt) { last = now; sampleStart = 0; return; }
    if (now-last < 1000/(low ? 30 : 60)-1) return;
    // Measure real frame rate over 2-second windows (first few only) and degrade when it's too low.
    if (checks < 4) {
      if (!sampleStart) { sampleStart = now; sampleFrames = 0; }
      else if (++sampleFrames && now - sampleStart > 2000) {
        const fps = sampleFrames * 1000 / (now - sampleStart);
        checks++;
        sampleStart = 0;
        if (fps < (low ? 12 : 24)) degrade();
      }
    }
    const dt = Math.min((now-last)/1000,.1);
    last = now;
    elapsed += dt;
    view.update(dt, reduced.matches);
    people.update(elapsed, reduced.matches);
    kitchen.update(elapsed, reduced.matches);
    garden(elapsed, reduced.matches);
    cat.update(elapsed, reduced.matches);
    shade(lit,evening);
    const age = elapsed-scattered;
    petals.forEach((petal,i) => {
      petal.visible = age < 1.4 && !reduced.matches;
      if (!petal.visible) return;
      petal.position.copy(burst);
      petal.position.x += Math.sin(i*2.4)*age;
      petal.position.z += Math.cos(i*2.4)*age;
      petal.position.y += age*(2.8+Math.sin(i)*.5-2*age);
      petal.rotation.set(age*5,i,age*4);
    });
    if (pointer && !paused && !view.dragging()) {
      const { clientX:x, clientY:y } = pointer;
      highlight(pick(x,y)?.target);
      tooltip.style.left = Math.max(8,Math.min(x+15,innerWidth-tooltip.offsetWidth-8))+'px';
      tooltip.style.top = Math.max(8,y-48)+'px';
      pointer = null;
    }
    renderer.render(scene,view.camera);
  }
  renderer.setAnimationLoop(frame);
  return {
    style, timeOfDay, ...view,
    stop() { renderer.setAnimationLoop(null); resize.disconnect(); renderer.dispose(); },
    sync(items: Ingredient[], incoming: number, station: string, receipt: boolean) {
      clearHover();
      if (stock !== items) {
        stock = items;
        clearBatch(pantry);
        buildPantry(pantry,items);
        batch(pantry);
        paint(pantry,themes[theme].paint,lit);
      }
      kitchen.setOrders(incoming);
      view.focus(station,receipt);
      paused = station !== 'overview';
      pauseAt = performance.now()+620;
      if (receipt) people.receive();
    },
  };
}
