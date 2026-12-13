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
import { buildRoastery } from './world/roastery';
import { buildLounge } from './world/lounge';
import { buildBazaar } from './world/bazaar';
import { buildNeighbourhood } from './world/neighbourhood';
import { layouts } from './world/layout';
import { themes, type Venue } from './world/themes';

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
  // The delivery and staff timeline survives a change of venue.
  const actors = group(world);
  const people = createStaff(actors);
  const cat = createCat(actors);
  batch(actors);
  const shade = atmosphere(scene,world);
  let garden: ReturnType<typeof buildGarden> | undefined;
  let kitchen: ReturnType<typeof buildInterior>;
  let incomingCount = 0;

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

  let theme: Venue = 'courtyard';
  let evening = false;
  let lit = true;
  let elapsed = 0;
  let stock: Ingredient[] | undefined;
  function lighting() {
    const cool = theme === 'roastery';
    sun.color.set(evening ? '#b8c2ff' : cool ? '#fffcf2' : '#ffecd0');
    sun.intensity = evening ? .65 : 2.05;
    ambient.color.set(evening ? '#acbcff' : cool ? '#eef5ff' : '#fff6ed');
    ambient.groundColor.set(evening ? '#a27c9b' : cool ? '#c4ccd6' : '#ffcca2');
    ambient.intensity = evening ? 1.04 : 1.77;
    for (const light of lamps) light.intensity = lit ? evening ? 14 : cool ? 1 : 4 : 0;
    hearth.intensity = lit ? evening ? 13 : 2 : 0;
    scene.fog!.color.set(evening ? '#454264' : '#ffdeaa');
    paint(actors, layouts[theme].uniforms, lit);
    paint(building, {}, lit);
    events.lighting(evening);
  }
  function restock(items: Ingredient[]) {
    stock = items;
    clearBatch(pantry);
    buildPantry(pantry,items,theme);
    batch(pantry);
    paint(pantry,{},lit);
  }
  function style(key: Venue) {
    if (kitchen && key === theme) return;
    clearHover();
    // Never count the one-off geometry rebuild toward the device frame budget.
    sampleStart = 0;
    theme = key;
    scattered = -10;
    clearBatch(building);
    garden = undefined;
    if (key === 'courtyard') {
      garden = buildGarden(building);
      buildHut(building);
      buildAccents(building);
      kitchen = buildInterior(building);
    } else {
      buildNeighbourhood(building,key);
      const build = {roastery: buildRoastery, lounge: buildLounge, bazaar: buildBazaar}[key];
      kitchen = build(building);
    }
    batch(building);
    shade.bind();
    for (const particle of building.getObjectsByProperty('name', 'steam')) {
      if (particle instanceof T.Mesh) {
        particle.material.transparent = true;
        particle.material.opacity = .34;
        particle.material.depthWrite = false;
        particle.castShadow = false;
      }
    }
    kitchen.setOrders(incomingCount);
    if (stock) restock(stock);
    cat.setLayout(key);
    view.setLayout(layouts[key]);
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
    const { action, feedback } = hit.target.userData;
    switch (action) {
      case 'walk': cat.go(hit.point.x,hit.point.z); break;
      case 'pet': cat.pet(); events.announce('Purr…'); break;
      case 'lights': lit = !lit; lighting(); break;
      case 'time': timeOfDay(); break;
      case 'tea': kitchen.serve(elapsed); events.announce(feedback ?? themes[theme].serve); break;
      case 'cook': kitchen.stir(elapsed); events.announce(feedback ?? themes[theme].cook); break;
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
  function glow(node: T.Object3D, color: number) {
    if (node instanceof T.Mesh) node.material.emissive.setHex(color);
  }
  function highlight(target?: T.Object3D) {
    if (target === hovered) return;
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

  let paused = false;
  let pauseAt = Infinity;
  let needsFrame = true;
  let maxRatio = low ? 1 : 1.7;
  const fit = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, maxRatio, Math.sqrt((low ? 1200000 : 3000000) / (width*height))));
    renderer.setSize(width,height,false);
    view.resize(width,height);
    needsFrame = true;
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
  const visibility = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; });
  visibility.observe(canvas);
  let last = 0;
  function frame(now: number) {
    if (document.hidden || !onScreen || paused && !needsFrame && now > pauseAt) { last = now; sampleStart = 0; return; }
    if (now-last < 1000/(low ? 30 : 60)-1) return;
    // Measure real frame rate over 2-second windows (first few only) and degrade when it's too low.
    if (checks < 4) {
      if (!sampleStart) { sampleStart = now; sampleFrames = 0; }
      else if (++sampleFrames && now - sampleStart > 2000) {
        const fps = sampleFrames * 1000 / (now - sampleStart);
        checks++;
        sampleStart = 0;
        if (fps < (low ? 12 : 24)) { degrade(); return; }
      }
    }
    const dt = Math.min((now-last)/1000,.1);
    last = now;
    elapsed += dt;
    const settled = paused && (reduced.matches || now >= pauseAt);
    view.update(dt, reduced.matches || settled);
    people.update(elapsed, reduced.matches);
    kitchen.update(elapsed, reduced.matches);
    garden?.(elapsed, reduced.matches);
    cat.update(elapsed, reduced.matches);
    shade.update(lit,evening,theme);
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
      tooltip.style.top = Math.max(8,y < 143 ? y+18 : y-48)+'px';
      pointer = null;
    }
    renderer.render(scene,view.camera);
    needsFrame = paused && !settled;
  }
  return {
    start: () => renderer.setAnimationLoop(frame),
    style, timeOfDay, ...view,
    stop() {
      renderer.setAnimationLoop(null);
      visibility.disconnect();
      resize.disconnect();
      renderer.dispose();
    },
    sync(items: Ingredient[], incoming: number, station: string, receipt: boolean, item = '') {
      clearHover();
      if (stock !== items) restock(items);
      // A stock item may appear both in a shelf bay and in a produce bin.
      pantry.traverse(slot => {
        const action = slot.userData.action;
        if (!action?.startsWith('item:')) return;
        slot.traverse(node => glow(node, item && action === 'item:' + item ? 0x8a4a0d : 0));
      });
      incomingCount = incoming;
      kitchen.setOrders(incoming);
      view.focus(station,receipt);
      paused = station !== 'overview';
      needsFrame = true;
      pauseAt = performance.now()+620;
      if (receipt) people.receive();
    },
  };
}
