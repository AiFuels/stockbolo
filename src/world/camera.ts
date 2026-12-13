import type { Layout } from './layout';
import * as T from 'three';

const clamp = T.MathUtils.clamp;
export function viewCamera(canvas: HTMLCanvasElement, select: (x: number, y: number) => void) {
  const stations: Record<string, [number, number, number]> = {
    inventory: [-5.55, 1, -1.8], orders: [0, 1, .4], suppliers: [5.95, .95, -.8],
  };
  const camera = new T.OrthographicCamera(-10, 10, 6, -6, .1, 110);
  const center = new T.Vector3(0, 1, 0);
  const target = center.clone();
  const home = { yaw: .19, pitch: .63, zoom: 1 };
  const desired = { ...home };
  const view = { ...home };
  let width = 1;
  let height = 1;
  let portraitX = 0;
  let lastStation = 'overview';
  const savedView = { ...home };
  const savedTarget = center.clone();

  function reset() {
    Object.assign(desired, home);
    target.set(width < height ? portraitX : 0,1,0);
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

  return {
    camera, zoom, orbit, reset,
    setLayout(layout: Layout) {
      // In portrait, frame the full serving area and stock display together.
      portraitX = layout.shelves[0] < 0 ? -2 + layout.yaw : -1.05;
      home.yaw = layout.yaw;
      home.pitch = layout.pitch;
      stations.inventory = [layout.shelves[0], 1, layout.shelves[1] + .85];
      reset();
      Object.assign(view,home);
      center.copy(target);
    },
    dragging: () => dragged && pointers.size > 0,
    resize(w: number, h: number) {
      const reframe = (width < height) !== (w < h);
      width = w;
      height = h;
      if (reframe && lastStation === 'overview') reset();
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
          target.set(...stations[station]);
          desired.zoom = width < height ? 1.3 : 1.72;
          desired.yaw = station === 'suppliers' ? -.32 : .19;
          desired.pitch = .54;
        } else {
          target.copy(savedTarget);
          Object.assign(desired,savedView);
        }
      }
      lastStation = station;
    },
    update(dt: number, reduced: boolean) {
      const k = reduced ? 1 : 1-Math.exp(-dt*10);
      center.lerp(target,k);
      view.yaw += (desired.yaw-view.yaw)*k;
      view.pitch += (desired.pitch-view.pitch)*k;
      view.zoom += (desired.zoom-view.zoom)*k;
      const aspect = width/height;
      const portrait = Math.min(13, 6.75/aspect);
      const half = Math.max(6.6, Math.min(8, 9.8/aspect), portrait) / view.zoom;
      camera.left = -half*aspect;
      camera.right = half*aspect;
      camera.top = half;
      camera.bottom = -half;
      camera.position.setFromSphericalCoords(36,Math.PI/2-view.pitch,view.yaw).add(center);
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    },
  };
}
