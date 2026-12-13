import {
  Color, DirectionalLight, Fog, Group, HemisphereLight, Mesh, PCFShadowMap, PointLight, Raycaster, Scene, Vector2, Vector3,
  WebGLRenderer, type Object3D,
} from 'three';
import { batch, clearBatch, paint } from './world/batch';
import { group, ball } from './world/kit';
import { buildGarden } from './world/garden';
import { buildHut } from './world/hut';
import { buildInterior } from './world/interior';
import { buildShelves, buildStock, stockKey, type Ingredient } from './world/pantry';
import { buildAccents } from './world/accents';
import { createStaff } from './world/staff';
import { createCat } from './world/cat';
import { viewCamera } from './world/camera';
import { atmosphere } from './world/atmosphere';
import { layouts } from './world/layout';
import { themes, type Venue } from './world/themes';
import { governor, lowest, type Step } from './world/perf';

type SceneEvents = {
  navigate: (action: string) => void;
  announce: (message: string) => void;
  lighting: (evening: boolean) => void;
  /** Called when the machine can't keep a usable frame rate even at the lowest quality. */
  tooSlow?: () => void;
};
export type Quality = 'high' | 'low';
type Kitchen = ReturnType<typeof buildInterior>;
type Built = {
  key: Venue;
  root: Group;
  pantry: Group;
  shelves: Group;
  stock: Group[];
  stockKey: string;
  kitchen: Kitchen;
  garden?: ReturnType<typeof buildGarden>;
};

// The courtyard ships with the café; the other venues load as their own chunks when first chosen.
const builders = {
  roastery: () => import('./world/roastery').then(m => m.buildRoastery),
  lounge: () => import('./world/lounge').then(m => m.buildLounge),
  bazaar: () => import('./world/bazaar').then(m => m.buildBazaar),
};
const neighbourhood = () => import('./world/neighbourhood').then(m => m.buildNeighbourhood);

const POWER_KEY = 'stockbolo:power';
const IDLE_AFTER = 10000;

// Run a slice of work as its own task, right after anything already queued
// (input, rendering), so building a venue never blocks the page in one go.
const channel = new MessageChannel();
const queue: (() => void)[] = [];
channel.port1.onmessage = () => queue.shift()?.();
const later = <R>(work: () => R) => new Promise<R>((resolve, reject) => {
  queue.push(() => { try { resolve(work()); } catch (error) { reject(error); } });
  channel.port2.postMessage(0);
});

export function createCafe(canvas: HTMLCanvasElement, tooltip: HTMLElement, events: SceneEvents, quality: Quality = 'high') {
  const low = quality === 'low';
  // Mostly idle app: ask for the battery-friendly GPU unless this device has needed more before.
  let power: WebGLPowerPreference = 'default';
  try { if (!low && localStorage.getItem(POWER_KEY) === 'high') power = 'high-performance'; } catch { /* private browsing */ }
  const renderer = new WebGLRenderer({ canvas, antialias: !low, alpha: false, powerPreference: power, failIfMajorPerformanceCaveat: true });
  // The shadow map only changes with the static scene: redraw it on demand.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = PCFShadowMap;
  const scene = new Scene();
  scene.background = new Color('#ffdeaa');
  scene.fog = new Fog('#ffdeaa', 43, 64);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const world = group(scene);
  // The delivery and staff timeline survives a change of venue.
  const actors = group(world);
  let people: ReturnType<typeof createStaff> | undefined;
  let cat: ReturnType<typeof createCat> | undefined;
  const shade = atmosphere(scene,world);
  let garden: ReturnType<typeof buildGarden> | undefined;
  let kitchen: Kitchen | undefined;
  let incomingCount = 0;
  const shadowsNow = () => { renderer.shadowMap.needsUpdate = true; };

  const ambient = new HemisphereLight('#fff4e3','#ffc28e',1.7);
  const sun = new DirectionalLight('#ffecd0',2.1);
  sun.position.set(-6,14,8);
  sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera, { left:-13, right:13, top:13, bottom:-13, near:.1, far:42 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00024;
  sun.shadow.normalBias = .022;
  scene.add(ambient,sun);
  // Point lights cost a lot per pixel: they are only in the scene in the evening.
  const lamps = [-5.6,.3,6.1].map(x => {
    const light = new PointLight('#ffaf54', 5, 8, 1.7);
    light.position.set(x, 2.8, -2.2);
    return light;
  });
  const hearth = new PointLight('#ffb05b', 2, 6, 1.6);
  hearth.position.set(.1, 3.3, 2.4);
  const glows = [...lamps, hearth];
  scene.add(...glows);

  let theme: Venue = 'courtyard';
  let evening = false;
  let lit = true;
  let elapsed = 0;
  let lampsAllowed = !low;
  let fpsCap = 60;
  let stock: Ingredient[] | undefined;
  let stockSeen = '';
  const lampsOn = () => lampsAllowed && lit && evening;
  function setLamps(on: boolean) {
    for (const light of glows) light.visible = on;
  }
  function lighting() {
    const cool = theme === 'roastery';
    sun.color.set(evening ? '#b8c2ff' : cool ? '#fffcf2' : '#ffecd0');
    sun.intensity = evening ? .65 : 2.05;
    ambient.color.set(evening ? '#acbcff' : cool ? '#eef5ff' : '#fff6ed');
    ambient.groundColor.set(evening ? '#a27c9b' : cool ? '#c4ccd6' : '#ffcca2');
    ambient.intensity = evening ? 1.04 : 1.77;
    for (const light of lamps) light.intensity = 14;
    hearth.intensity = 13;
    setLamps(lampsOn());
    scene.fog!.color.set(evening ? '#454264' : '#ffdeaa');
    paint(actors, layouts[theme].uniforms, lit);
    if (active) paint(active.root, {}, lit);
    shadowsNow();
    wake();
    events.lighting(evening);
  }

  // ---------- venues: built once in idle slices, then cached and toggled ----------
  const venues = new Map<Venue, Promise<Built>>();
  let active: Built | undefined;
  let wanted: Venue | undefined;
  let stopped = false;
  let pickables: Mesh[] = [];
  let tuner: ReturnType<typeof governor> | undefined;
  let ready!: () => void;
  let failed!: (error: unknown) => void;
  const readyPromise = new Promise<void>((resolve, reject) => { ready = resolve; failed = reject; });
  readyPromise.catch(() => {});

  function settleSteam(root: Object3D) {
    for (const particle of root.getObjectsByProperty('name', 'steam')) {
      if (particle instanceof Mesh) {
        particle.material.transparent = true;
        particle.material.opacity = .34;
        particle.material.depthWrite = false;
        particle.castShadow = false;
      }
    }
  }
  // Build one part of a venue into its own group and merge it straight away.
  function piece<R>(root: Group, build: (parent: Group) => R) {
    const part = group(root);
    const result = build(part);
    batch(part);
    settleSteam(part);
    return result;
  }
  async function prepare(key: Venue): Promise<Built> {
    const root = group(world);
    root.visible = false;
    if (!people) {
      await later(() => {
        people = createStaff(actors);
        cat = createCat(actors);
        batch(actors, { shadows: false });
      });
    }
    let kitchen!: Kitchen;
    let garden: ReturnType<typeof buildGarden> | undefined;
    let slices: (() => void)[];
    if (key === 'courtyard') {
      slices = [
        () => { kitchen = piece(root, parent => { buildHut(parent); return buildInterior(parent); }); },
        () => { garden = piece(root, buildGarden); },
        () => piece(root, buildAccents),
      ];
    } else {
      const [build, street] = await Promise.all([builders[key](), neighbourhood()]);
      slices = [
        () => { kitchen = piece(root, build); },
        () => piece(root, parent => street(parent, key)),
      ];
    }
    const pantry = group(root);
    let shelves!: Group;
    slices.push(() => { shelves = buildShelves(pantry, key); batch(pantry); });
    for (const slice of slices) {
      if (stopped) break;
      await later(slice);
    }
    paint(root, {}, lit);
    // Compile this venue's shaders (both lamp variants) off the main thread before it is ever drawn.
    const on = lampsOn();
    const warm = [];
    if (lampsAllowed) {
      setLamps(!on);
      warm.push(renderer.compileAsync(active ? root : scene, view.camera, scene));
    }
    setLamps(on);
    // The first venue also compiles the actors, petals and contact shadows.
    warm.push(renderer.compileAsync(active ? root : scene, view.camera, scene));
    await Promise.all(warm);
    return { key, root, pantry, shelves, stock: [], stockKey: '', kitchen, garden };
  }

  function restock(venue: Built) {
    if (!stock) return;
    for (const node of venue.stock) {
      clearBatch(node);
      node.removeFromParent();
    }
    venue.stock = buildStock(venue.shelves, venue.pantry, stock, venue.key);
    batch(venue.pantry);
    for (const node of venue.stock) paint(node, {}, lit);
    venue.stockKey = stockSeen;
    if (venue === active) {
      shadowsNow();
      collectPickables();
      tuner?.hold();
    }
  }

  function collectPickables() {
    pickables = [];
    for (const root of [actors, active?.root]) {
      root?.traverse(node => {
        if (!(node instanceof Mesh)) return;
        for (let up: Object3D | null = node; up; up = up.parent) {
          if (up.userData.action) { pickables.push(node); break; }
        }
      });
    }
  }

  function activate(venue: Built) {
    if (active === venue) return;
    clearHover();
    if (active) active.root.visible = false;
    venue.root.visible = true;
    active = venue;
    theme = venue.key;
    kitchen = venue.kitchen;
    garden = venue.garden;
    scattered = -10;
    kitchen.setOrders(incomingCount);
    if (stock && venue.stockKey !== stockSeen) restock(venue);
    shade.bind();
    cat?.setLayout(venue.key);
    view.setLayout(layouts[venue.key]);
    collectPickables();
    lighting();
    tuner?.hold();
    ready();
    // Fetch the other venues' code in the background, so a later switch never waits on the network.
    later(() => { for (const load of [...Object.values(builders), neighbourhood]) load().catch(() => {}); });
  }

  function style(key: Venue): Promise<void> {
    wanted = key;
    if (active?.key === key) return Promise.resolve();
    if (!venues.has(key)) venues.set(key, prepare(key));
    return venues.get(key)!.then(venue => {
      if (!stopped && wanted === key) activate(venue);
    }, error => {
      venues.delete(key);
      // No venue has ever shown: let the app fall back to the still picture.
      if (!active) failed(error);
      else console.error(error);
    });
  }
  function timeOfDay() {
    evening = !evening;
    lit = true;
    lighting();
  }

  const petals = Array.from({ length: 14 }, (_,i) => {
    const bud = ball(scene, i%2 ? '#ffb324' : '#fc6385',0,0,0,.065,.025,.04);
    bud.castShadow = false;
    bud.visible = false;
    return bud;
  });
  let scattered = -10;
  const burst = new Vector3();

  // Pick the closest visible surface and resolve its owning gameplay group.
  // Only meshes under an actionable group are tested; merged meshes use their part boxes (see batch.ts).
  const ray = new Raycaster();
  const mouse = new Vector2();
  function pick(x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    mouse.set((x-rect.left)/rect.width*2-1, 1-(y-rect.top)/rect.height*2);
    ray.setFromCamera(mouse, view.camera);
    for (const hit of ray.intersectObjects(pickables, false)) {
      let target: Object3D | null = null;
      let visible = true;
      for (let node: Object3D | null = hit.object; node; node = node.parent) {
        if (!node.visible) visible = false;
        if (!target && node.userData.action) target = node;
      }
      if (visible && target) return { target, point: hit.point };
    }
  }

  function select(x: number, y: number) {
    wake();
    const hit = pick(x,y);
    if (!hit) return;
    const { action, feedback } = hit.target.userData;
    switch (action) {
      case 'walk': cat?.go(hit.point.x,hit.point.z); break;
      case 'pet': cat?.pet(); events.announce('Purr…'); break;
      case 'lights': lit = !lit; lighting(); break;
      case 'time': timeOfDay(); break;
      case 'tea': kitchen?.serve(elapsed); events.announce(feedback ?? themes[theme].serve); break;
      case 'cook': kitchen?.stir(elapsed); events.announce(feedback ?? themes[theme].cook); break;
      case 'bell':
      case 'greet': people?.greet(); events.announce('Namaste!'); break;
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
  let hovered: Object3D | undefined;
  let tipWidth = 0;
  function glow(node: Object3D, color: number) {
    if (node instanceof Mesh) node.material.emissive.setHex(color);
  }
  function highlight(target?: Object3D) {
    if (target === hovered) return;
    hovered?.traverse(node => glow(node, 0));
    hovered = target;
    if (target?.userData.action !== 'walk') target?.traverse(node => glow(node, 0x362106));
    canvas.style.cursor = target ? 'pointer' : 'grab';
    tooltip.hidden = !target;
    tooltip.textContent = target?.userData.action === 'walk' ? 'Call the cat' : target?.userData.label;
    // Measure once per label, not on every pointer frame.
    tipWidth = target ? tooltip.offsetWidth : 0;
  }
  let pointer: PointerEvent | null = null;
  let picked = { x: -1e9, y: -1e9, at: -1e9 };
  canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') pointer = e; });
  function clearHover() {
    pointer = null;
    picked.x = -1e9;
    highlight();
  }
  for (const event of ['pointerleave','pointerdown','pointerup','pointercancel','wheel','keydown']) {
    canvas.addEventListener(event, clearHover);
  }

  // ---------- frame pacing: render on demand, idle at 30 fps, never spin when nothing moves ----------
  let paused = false;
  let pauseAt = Infinity;
  let needsFrame = true;
  let lastActivity = performance.now();
  function wake() {
    const now = performance.now();
    lastActivity = now;
    needsFrame = true;
    pauseAt = Math.max(paused ? pauseAt : 0, now + 400);
  }
  const onInput = () => wake();
  for (const event of ['pointermove','pointerdown','wheel','keydown']) canvas.addEventListener(event, onInput, { passive: true });
  addEventListener('click', onInput, { passive: true, capture: true });

  let maxRatio = low ? 1 : 1.7;
  const fit = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, maxRatio, Math.sqrt((low ? 1200000 : 3000000) / (width*height))));
    renderer.setSize(width,height,false);
    view.resize(width,height);
    needsFrame = true;
    tuner?.hold();
  };
  const resize = new ResizeObserver(fit);
  resize.observe(canvas);

  // Adaptive quality: step down (resolution, shadows, lamps, 30 fps) and back up with headroom.
  function apply(step: Step, level: number) {
    maxRatio = Math.min(step.ratio, low ? 1 : 1.7);
    const shadows = step.shadows;
    if (renderer.shadowMap.enabled !== shadows) {
      renderer.shadowMap.enabled = shadows;
      sun.castShadow = shadows;
      shadowsNow();
    }
    lampsAllowed = step.lamps;
    setLamps(lampsOn());
    fpsCap = step.fps;
    // This device needed to drop shadows: ask for the faster GPU on the next visit.
    if (!low && level >= 2 && power === 'default') {
      try { localStorage.setItem(POWER_KEY, 'high'); } catch { /* private browsing */ }
    }
    fit();
    needsFrame = true;
  }
  tuner = governor({
    gl: renderer.getContext(),
    storageKey: `stockbolo:quality:${quality}`,
    start: low ? lowest : 0,
    floor: low ? 2 : 0,
    apply,
    giveUp() {
      renderer.setAnimationLoop(null);
      events.tooSlow?.();
    },
  });
  readyPromise.then(() => tuner?.arm());

  // Only off-screen canvases skip work; the tab-hidden case is handled in frame().
  let onScreen = true;
  const visibility = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; });
  visibility.observe(canvas);
  let lastRender = 0;
  let lastTick = 0;
  let tick = 1000 / 60;
  let due = 0;
  let rendered = false;
  function frame(now: number) {
    // Learn the display's refresh interval from the animation-frame cadence.
    const delta = now - lastTick;
    lastTick = now;
    if (delta > 2 && delta < 50) tick += (delta - tick) * .05;
    const still = paused || reduced.matches;
    if (document.hidden || !onScreen || !active || still && !needsFrame && now > pauseAt) {
      lastRender = now;
      rendered = false;
      return;
    }
    const idle = !paused && now - lastActivity > IDLE_AFTER;
    const target = Math.min(fpsCap, idle ? 30 : 60);
    const interval = 1000 / target;
    // Throttle only when the display runs at least 1.5x faster than the target;
    // otherwise render every tick (a 75 or 90 Hz screen keeps its full cadence).
    const throttle = interval >= tick * 1.5;
    if (throttle) {
      if (now < due - 2) return;
      due = now - due > interval ? now + interval : due + interval;
    }
    const start = performance.now();
    const dt = Math.min((now-lastRender)/1000,.1);
    const gap = rendered ? now - lastRender : undefined;
    lastRender = now;
    rendered = true;
    elapsed += dt;
    const settled = still && (reduced.matches || now >= pauseAt);
    view.update(dt, reduced.matches || settled);
    people?.update(elapsed, reduced.matches);
    kitchen?.update(elapsed, reduced.matches);
    garden?.(elapsed, reduced.matches);
    cat?.update(elapsed, reduced.matches);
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
    // Hover picking: at most every 50 ms, and only once the pointer has really moved.
    if (pointer && !paused && !view.dragging() && now - picked.at >= 50) {
      const { clientX:x, clientY:y } = pointer;
      if (Math.hypot(x - picked.x, y - picked.y) >= 2) {
        highlight(pick(x,y)?.target);
        picked = { x, y, at: now };
      }
      tooltip.style.left = Math.max(8,Math.min(x+15,innerWidth-tipWidth-8))+'px';
      tooltip.style.top = Math.max(8,y < 143 ? y+18 : y-48)+'px';
      pointer = null;
    }
    tuner?.begin();
    renderer.render(scene,view.camera);
    tuner?.end();
    needsFrame = still && !settled;
    tuner?.sample(now, performance.now() - start, gap, Math.max(tick, throttle ? interval : tick));
  }

  const api = {
    start: () => renderer.setAnimationLoop(frame),
    /** Resolves once the first venue is built, compiled and showing. */
    ready: readyPromise,
    style, timeOfDay, ...view,
    /** Count outside activity (for example the voice agent speaking) so the scene does not idle down. */
    wake,
    stop() {
      stopped = true;
      renderer.setAnimationLoop(null);
      visibility.disconnect();
      resize.disconnect();
      removeEventListener('click', onInput, { capture: true });
      for (const venue of venues.values()) venue.then(built => clearBatch(built.root), () => {});
      clearBatch(actors);
      renderer.dispose();
    },
    sync(items: Ingredient[], incoming: number, station: string, receipt: boolean, item = '') {
      clearHover();
      const key = stockKey(items);
      if (key !== stockSeen) {
        stock = items;
        stockSeen = key;
        if (active) restock(active);
      }
      // A stock item may appear both in a shelf bay and in a produce bin.
      active?.pantry.traverse(slot => {
        const action = slot.userData.action;
        if (!action?.startsWith('item:')) return;
        slot.traverse(node => glow(node, item && action === 'item:' + item ? 0x8a4a0d : 0));
      });
      if (incoming !== incomingCount) {
        incomingCount = incoming;
        kitchen?.setOrders(incoming);
        shadowsNow();
      }
      view.focus(station,receipt);
      paused = station !== 'overview';
      wake();
      pauseAt = performance.now()+620;
      if (receipt) people?.receive();
    },
  };
  // Debug hook for local and tagged preview builds only (used by the perf checks).
  if (import.meta.env.DEV || /^(localhost|127\.0\.0\.1)$|---/.test(location.hostname)) {
    (window as unknown as { __sb?: unknown }).__sb = {
      renderer, scene, camera: view.camera, pick, get quality() { return tuner?.level; }, get gpuTiming() { return tuner?.gpuTiming; }, get gpuTimes() { return tuner?.recent; },
    };
  }
  return api;
}
