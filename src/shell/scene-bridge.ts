// The 3D café behind everything: deciding whether this device gets 3D, the venue picker, the camera
// buttons, the flat (still picture) fallback, and keeping the scene in step with the kitchen.
import { themes, isVenue, type Venue } from '../world/themes';
import type { createCafe } from '../cafe';
import { getState } from '../store';
import { $, one } from '../ui/dom';
import { announce } from '../ui/announce';
import { cameraButton, CAMERA } from '../ui/icons';
import { view, hooks, signedIn } from './view-state';

type Tier = 'none' | 'low' | 'high';
const POWER_KEY = 'stockbolo:power'; // cafe.ts asks for the fast GPU when this says 'high'
const LAST_VENUE = 'stockbolo:theme:last'; // read by the inline script in index.html to pick the still

/**
 * 'none': no WebGL 2, a software renderer, or the person chose the simple view. The check runs on the
 * café's own canvas with the renderer's settings, so three.js picks up this context instead of the
 * page making a throwaway one. Only when the GPU name turns out weak after asking for antialiasing does
 * the canvas get swapped for a fresh one, so the renderer can ask again without it.
 */
function gpuTier(): Tier {
  try { if (localStorage.getItem('stockbolo:3d') === 'off') return 'none'; } catch { /* private browsing */ }
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const weak = (!!nav.deviceMemory && nav.deviceMemory <= 4) || (navigator.hardwareConcurrency || 8) <= 4 || !!nav.connection?.saveData
    || matchMedia('(pointer: coarse)').matches;
  let power: WebGLPowerPreference = 'default';
  try { if (!weak && localStorage.getItem(POWER_KEY) === 'high') power = 'high-performance'; } catch { /* private browsing */ }
  const canvas = $<HTMLCanvasElement>('restaurant');
  const gl = canvas.getContext('webgl2', { antialias: !weak, alpha: false, powerPreference: power, failIfMajorPerformanceCaveat: true });
  if (!gl) return 'none';
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  const fresh = () => { gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.replaceWith(canvas.cloneNode(false)); };
  if (/swiftshader|llvmpipe|softpipe|basic render|software/.test(name)) { fresh(); return 'none'; }
  const weakGpu = /intel\(r\) (hd|uhd) graphics [2-6]\d\d\b|mali-[gt][0-7]\d\b|adreno \(tm\) [3-5]\d\d/.test(name);
  if (weakGpu && !weak) fresh();
  return weak || weakGpu ? 'low' : 'high';
}
const tier = gpuTier();
// The renderer and three.js download while the still picture is already on screen and sign-in runs.
const cafeModule = tier === 'none' ? null : import('../cafe');

let game: ReturnType<typeof createCafe> | undefined;
export const scene = () => game;

const floor = one<HTMLElement>(document, '.floor');
const picker = $<HTMLDialogElement>('themes');
const trigger = $<HTMLButtonElement>('venue');
const guide = $('guide');
const still = $<HTMLImageElement>('still');

const venueKey = () => 'stockbolo:theme:' + (view.me?.org?.id || 'demo');
export function savedVenue(): Venue {
  let saved: string | null = null;
  // Before sign-in finishes, a returning owner's last venue stands in (it is also the still already showing).
  try { saved = localStorage.getItem(venueKey()) ?? (view.me ? null : localStorage.getItem(LAST_VENUE)); } catch { /* private browsing */ }
  return isVenue(saved) ? saved : 'courtyard';
}
/** The still picture of a venue, full size and the 640 px variant for small screens. */
export const stillOf = (theme: Venue) => {
  const big = theme === 'courtyard' ? '/cafe-still.webp' : `/venues/${theme}.webp`;
  return { src: big, srcset: `/venues/${theme}-640.webp 640w, ${big} 1280w` };
};

export function choose(theme: Venue) {
  game?.style(theme);
  document.body.dataset.venue = theme;
  try { localStorage.setItem(LAST_VENUE, theme); } catch { /* private browsing */ }
  // Until the 3D is up (or without 3D), the matching still picture stands in for the café.
  if (!document.body.classList.contains('live3d')) {
    const s = stillOf(theme);
    if (still.getAttribute('src') !== s.src) { still.srcset = s.srcset; still.src = s.src; }
  }
  one(trigger, 'span').textContent = themes[theme].name;
  trigger.setAttribute('aria-label', 'Change restaurant theme, currently ' + themes[theme].name);
  picker.querySelectorAll<HTMLElement>('[data-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === theme)));
  if (picker.open) picker.close();
}

// The simple view keeps the venue picker and a small lasting "Simple view · Show 3D" chip.
function fallback(why = '3D is turned off on this device') {
  game?.stop(); game = undefined;
  floor.classList.add('flat');
  document.body.classList.add('flat');
  const status = one<HTMLElement>(floor, '.floor-status');
  const retry = tier !== 'none' || why.startsWith('3D is turned off');
  const show3d = retry ? ' <button class="link" id="try3d">Show 3D</button>' : '';
  const draw = (text: string) => {
    status.innerHTML = text + show3d;
    document.getElementById('try3d')?.addEventListener('click', () => { try { localStorage.removeItem('stockbolo:3d'); } catch { /* private browsing */ } location.reload(); });
  };
  status.hidden = false;
  status.classList.remove('chip');
  draw(`${why}. Everything still works from the buttons.`);
  still.alt = 'A picture of the café. Open each book from the station buttons.';
  one<HTMLElement>(floor, '.camera').hidden = true;
  guide.hidden = true; $('tip').hidden = true;
  window.setTimeout(() => { status.classList.add('chip'); draw(retry ? 'Simple view ·' : 'Simple view'); }, 6000);
}

function mountPicker() {
  picker.innerHTML = `<div class="chooser">
      <div class="chooser-head"><h2 id="theme-title">Restaurant themes</h2><button aria-label="Close themes">×</button></div>
      <div class="venues">${Object.entries(themes).map(([id, style]) => `<button data-theme="${id}">
          <img width="640" height="400" loading="lazy" decoding="async" src="/venues/${id}-640.webp" alt="" style="aspect-ratio:16/9;object-fit:cover"><strong>${style.name}</strong><small>${style.description}</small></button>`).join('')}
      </div></div>`;
  one<HTMLButtonElement>(picker, '.chooser-head button').onclick = () => picker.close();
  picker.onclick = (e) => { if (e.target === picker) picker.close(); };
  picker.querySelectorAll<HTMLButtonElement>('[data-theme]').forEach((b) => b.onclick = () => {
    const theme = b.dataset.theme ?? null;
    if (!isVenue(theme)) return;
    try { choose(theme); } catch (error) { console.error(error); fallback(); return; }
    try { localStorage.setItem(venueKey(), theme); } catch { /* private browsing */ }
  });
  trigger.onclick = () => { guide.hidden = true; picker.showModal(); picker.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus(); };
}

export function mountScene(go: (action: string) => void) {
  const cam = one<HTMLElement>(floor, '.camera');
  cam.innerHTML = Object.keys(CAMERA).map(cameraButton).join('');
  const button = (name: string) => one<HTMLButtonElement>(cam, `button[title="${name}"]`);
  const canvas = $<HTMLCanvasElement>('restaurant');
  mountPicker();
  button('How to play').onclick = () => guide.hidden = !guide.hidden;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') guide.hidden = true; });
  floor.addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest('#guide, button[title="How to play"]')) guide.hidden = true; });
  canvas.addEventListener('webglcontextlost', () => fallback('3D stopped on this device'));
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  button('Simple view').onclick = () => { try { localStorage.setItem('stockbolo:3d', 'off'); } catch { /* private browsing */ } fallback(); };
  choose(savedVenue());
  if (!cafeModule) {
    let off = false;
    try { off = localStorage.getItem('stockbolo:3d') === 'off'; } catch { /* private browsing */ }
    fallback(off ? '3D is turned off on this device' : 'This device can’t show the 3D café');
    return;
  }
  cafeModule.then(({ createCafe }) => {
    game = createCafe(canvas, $('tip'), {
      announce,
      lighting: (evening) => button('Evening').setAttribute('aria-pressed', String(evening)),
      tooSlow: () => fallback('3D was too slow on this device'),
      navigate(action) {
        if (action === 'theme') return trigger.click();
        if (action === 'team' && !signedIn()) return hooks.openSignIn('Sign in to manage your team.');
        if (action.startsWith('item:')) { view.showItem = action.slice(5); go('inventory'); }
        else if (action === 'deliveries') { view.deliveriesFirst = true; go('orders'); }
        else go(action);
      },
    }, tier as 'high' | 'low');
    choose(savedVenue());
    button('Rotate left').onclick = () => game?.orbit(-.34, 0);
    button('Rotate right').onclick = () => game?.orbit(.34, 0);
    button('Zoom in').onclick = () => game?.zoom(1.24);
    button('Zoom out').onclick = () => game?.zoom(1 / 1.24);
    button('Reset view').onclick = () => game?.reset();
    button('Evening').onclick = () => game?.timeOfDay();
    syncScene(false, true);
    game.start();
    cam.hidden = false;
    // Fade the 3D in over the still picture once the venue is built, compiled and drawn.
    // A venue that fails to build rejects ready, which lands in the fallback below.
    return game.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!game) return;
      document.body.classList.add('live3d');
      performance.mark('cafe-3d');
    })));
  }).catch((error) => { console.error(error); fallback('This device can’t show the 3D café'); });
}

// Which 3D station the camera frames for each book.
const SCENE_STATION: Record<string, string> = { approvals: 'orders', inventory: 'inventory', orders: 'orders', suppliers: 'suppliers', team: 'team', actions: 'overview', activity: 'overview' };

// The scene follows the kitchen: shelf stock, order slips at the register, the delivery driver.
let sceneKey = '';
export function syncScene(receipt = false, force = false) {
  if (!game) return;
  const s = getState();
  const items = s.items.map((i) => ({ id: i.id, name: i.name.split(' (')[0], stock: i.qty, unit: i.unit, reorder: i.reorder }));
  const incoming = s.orders.filter((o) => o.status === 'placed').length;
  const station = SCENE_STATION[view.tab] || 'overview';
  const key = JSON.stringify([items, incoming, station, view.showItem]);
  if (!force && !receipt && key === sceneKey) return;
  sceneKey = key;
  game.sync(items, incoming, station, receipt, view.showItem);
}
