import type { Layout } from './layout';
import * as T from 'three';

const clamp = T.MathUtils.clamp;
type Subject = {
  center: [number, number, number];
  // Projected width and height to fit, including breathing room in world units.
  span: [number, number];
  yaw: number;
  pitch: number;
};

export function viewCamera(canvas: HTMLCanvasElement, select: (x: number, y: number) => void) {
  const stations: Record<string, Subject> = {
    inventory: { center: [-5.6, 1.45, -2.25], span: [6.1, 5.9], yaw: .16, pitch: .52 },
    orders: { center: [0, 1.06, .69], span: [6.2, 4.6], yaw: .16, pitch: .47 },
    suppliers: { center: [5.93, 1.13, -.87], span: [5.6, 5.7], yaw: -.28, pitch: .46 },
    team: { center: [0, 1.28, .3], span: [8.2, 6.4], yaw: -.19, pitch: .46 },
  };
  const camera = new T.OrthographicCamera(-10, 10, 6, -6, .1, 110);
  const center = new T.Vector3(0, 1, 0);
  const target = center.clone();
  const home = { yaw: .19, pitch: .63, zoom: 1, screenX: .5, screenY: .5 };
  const desired = { ...home };
  const view = { ...home };
  let width = canvas.clientWidth || 1;
  let height = canvas.clientHeight || 1;
  let portraitX = 0;
  let lastStation = 'overview';
  const savedView = { ...home };
  const savedTarget = center.clone();

  function reset() {
    Object.assign(desired, home);
    target.set(width < height ? portraitX : 0,1,0);
  }
  function homeHeight() {
    const aspect = width / height;
    const portrait = Math.min(13, 6.75 / aspect);
    return 2 * Math.max(6.6, Math.min(8, 9.8 / aspect), portrait);
  }

  function frameStation(subject: Subject) {
    // Match the ledger's CSS. Use the unoccluded rectangle to set the scale
    // and shift the orthographic frustum, keeping the lens aimed at the object.
    const sidePanel = width >= 960;
    const panelWidth = Math.min(width * .54, 760) + clamp(width * .03, 22, 58);
    const clearWidth = sidePanel ? width - panelWidth : width;
    const clearHeight = sidePanel ? height : height * .44;
    const scale = Math.min(clearWidth / subject.span[0], clearHeight / subject.span[1]);
    target.set(...subject.center);
    desired.zoom = homeHeight() * scale / height;
    desired.screenX = clearWidth / (2 * width);
    desired.screenY = sidePanel ? .5 : .235;
    desired.yaw = subject.yaw;
    desired.pitch = subject.pitch;
  }

  function zoom(factor: number) {
    desired.zoom = clamp(desired.zoom * factor, .78, 3.2);
  }
  function orbit(dx: number, dy: number) {
    desired.yaw = clamp(desired.yaw + dx, -1.22, 1.22);
    desired.pitch = clamp(desired.pitch + dy, .31, 1.31);
  }
  function pan(dx: number, dy: number) {
    const scale = (camera.right-camera.left)/width;
    const across = -dx * scale;
    const along = -dy * scale / Math.sin(view.pitch);
    target.x = clamp(target.x + across*Math.cos(view.yaw) + along*Math.sin(view.yaw), -7, 7);
    target.z = clamp(target.z - across*Math.sin(view.yaw) + along*Math.cos(view.yaw), -3.5, 6);
  }

  const pointers = new Map<number, T.Vector2>();
  let dragged = false;
  const origin = new T.Vector2();
  canvas.oncontextmenu = event => event.preventDefault();
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, new T.Vector2(e.clientX,e.clientY));
    origin.set(e.clientX,e.clientY);
    dragged = pointers.size > 1;
  };
  canvas.addEventListener('pointermove', e => {
    const old = pointers.get(e.pointerId);
    if (!old) return;
    const next = new T.Vector2(e.clientX,e.clientY);
    if (!dragged && next.distanceTo(origin) < 5) return;
    dragged = true;
    const dx = next.x-old.x, dy = next.y-old.y;
    const other = [...pointers.values()].find(p => p !== old);
    if (other) {
      zoom(next.distanceTo(other)/Math.max(1, old.distanceTo(other)));
      pan(dx/2,dy/2);
    } else if (e.shiftKey || e.buttons === 2 || (e.pointerType === 'touch' && width < height)) {
      pan(dx,dy);
    } else orbit(-dx*.005, dy*.004);
    old.copy(next);
  });
  canvas.onpointerup = e => {
    if (!dragged && e.isPrimary && e.button === 0 && pointers.has(e.pointerId)) select(e.clientX,e.clientY);
    pointers.delete(e.pointerId);
  };
  canvas.onpointercancel = canvas.onlostpointercapture = e => {
    pointers.delete(e.pointerId);
    dragged = true;
  };
  canvas.onwheel = e => {
    e.preventDefault();
    zoom(Math.exp(clamp(-e.deltaY*.0015,-.35,.35)));
  };
  canvas.onkeydown = e => {
    switch (e.key) {
      case 'ArrowLeft': orbit(-.13,0); break;
      case 'ArrowRight': orbit(.13,0); break;
      case 'ArrowUp': orbit(0,.1); break;
      case 'ArrowDown': orbit(0,-.1); break;
      case '+': case '=': zoom(1.2); break;
      case '-': zoom(1/1.2); break;
      case 'Home': reset(); break;
      default: return;
    }
    e.preventDefault();
  };

  function update(dt: number, reduced: boolean) {
    const k = reduced ? 1 : 1-Math.exp(-dt*10);
    center.lerp(target,k);
    view.yaw += (desired.yaw-view.yaw)*k;
    view.pitch += (desired.pitch-view.pitch)*k;
    view.zoom += (desired.zoom-view.zoom)*k;
    view.screenX += (desired.screenX-view.screenX)*k;
    view.screenY += (desired.screenY-view.screenY)*k;
    const spanY = homeHeight() / view.zoom;
    const spanX = spanY * width / height;
    camera.left = -spanX * view.screenX;
    camera.right = camera.left + spanX;
    camera.top = spanY * view.screenY;
    camera.bottom = camera.top - spanY;
    camera.position.setFromSphericalCoords(36,Math.PI/2-view.pitch,view.yaw).add(center);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  return {
    camera, zoom, orbit, reset, update,
    setLayout(layout: Layout) {
      const [x, z, shelfWidth, shelfHeight] = layout.shelves;
      const [deskX, deskZ, deskHalfWidth] = layout.furniture[0];
      portraitX = x < 0 ? -2 + layout.yaw : -1.05;
      home.yaw = layout.yaw;
      home.pitch = layout.pitch;

      // Some venues have two rows of produce bins in front of the shelving.
      const bins = layout.furniture.find(([cx, cz]) => Math.abs(cx-x) < .1 && cz > z && cz < 0);
      const front = bins ? bins[1] + bins[3] : z + .4;
      stations.inventory.center = [x, shelfHeight/2, (z-.4+front)/2];
      stations.inventory.span = [shelfWidth + 1.9, shelfHeight + (front-z)*.55 + 1.2];
      stations.inventory.yaw = x < 0 ? .16 : -.16;
      stations.orders.center = [deskX,1.06,deskZ*.69];
      stations.orders.span = [deskHalfWidth*2 + 1.7,4.6];
      reset();
      if (Object.hasOwn(stations,lastStation)) {
        savedTarget.copy(target);
        Object.assign(savedView,home);
        frameStation(stations[lastStation]);
      }
      update(0,true);
    },
    dragging: () => dragged && pointers.size > 0,
    resize(w: number, h: number) {
      if (w <= 0 || h <= 0) return;
      const reframe = (width < height) !== (w < h);
      width = w;
      height = h;
      if (Object.hasOwn(stations,lastStation)) {
        frameStation(stations[lastStation]);
      } else if (reframe) {
        reset();
      }
      // A paused ledger may receive just one repaint after a rotation.
      update(0,true);
    },
    focus(station: string, delivery: boolean) {
      if (delivery) {
        reset();
        if (width < height) target.set(5.25,1,.8);
      } else if (lastStation !== station) {
        if (lastStation === 'overview') {
          savedTarget.copy(target);
          Object.assign(savedView, desired);
        }
        if (Object.hasOwn(stations,station)) {
          frameStation(stations[station]);
        } else {
          target.copy(savedTarget);
          Object.assign(desired,savedView);
        }
      }
      lastStation = station;
    },
  };
}
