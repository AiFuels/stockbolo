// Supplier map on the Google Maps JavaScript API. Pins and distance labels are
// HTML overlays so they share the .pin / .dist styles with the Leaflet fallback.
import { esc } from '../shared/text';
import { cafe, distanceKm, avgMins, onTimeRate, type State, type Supplier } from './store';
const CAFE_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/></svg>';

export const GMAPS_KEY: string = import.meta.env.VITE_GMAPS_KEY || '';

/** Suppliers whose position the café recorded (positions are NaN when it never did). */
export const placed = (list: Supplier[]) => list.filter((sp) => Number.isFinite(sp.lat) && Number.isFinite(sp.lng));
/** The café's own pin: where it is and what to call it, or null when it has no location yet. */
export function cafePin() {
  const c = cafe();
  return c.location ? { lat: c.location.lat, lng: c.location.lng, label: `${c.name.split(',')[0]} (you)` } : null;
}
const INDIA = { lat: 20.6, lng: 78.9 };

// Google Maps can fail late: a key not allowed on this domain loads the script fine, then calls
// gm_authFailure after the map is drawn and shows a grey error box. Any failure, early or late,
// goes to the handler, which swaps in the Leaflet map.
let failed = false;
let onFail: ((e: Error) => void) | undefined;
export function onGoogleMapFail(fn: (e: Error) => void) { onFail = fn; }
function fail(e: Error) { if (failed) return; failed = true; gmap = undefined; for (const k in gpins) delete gpins[k]; onFail?.(e); }

let loading: Promise<void> | undefined;
function load(): Promise<void> {
  if (failed) return Promise.reject(new Error('Google Maps unavailable'));
  if ((window as any).google?.maps?.Map) return Promise.resolve();
  return (loading ??= new Promise<void>((res, rej) => {
    const cb = '__gmapsReady';
    const timer = setTimeout(() => rej(new Error('Google Maps load timed out')), 10000);
    (window as any)[cb] = () => { clearTimeout(timer); res(); };
    (window as any).gm_authFailure = () => { const e = new Error('Google Maps key rejected on this domain'); rej(e); fail(e); };
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GMAPS_KEY)}&callback=${cb}&loading=async&v=weekly`;
    s.async = true; s.onerror = () => { clearTimeout(timer); rej(new Error('Google Maps failed to load')); };
    document.head.appendChild(s);
  }).catch((e) => { fail(e); throw e; }));
}

type Html = { el: HTMLDivElement; setHtml(h: string): void; setTitle(t: string): void };
function overlay(g: any, map: any, pos: { lat: number; lng: number }, html: string, anchor: 'pin' | 'center'): Html {
  const el = document.createElement('div');
  el.style.position = 'absolute'; el.innerHTML = html;
  const ov = new g.maps.OverlayView();
  ov.onAdd = () => ov.getPanes().overlayMouseTarget.appendChild(el);
  ov.draw = () => {
    const p = ov.getProjection().fromLatLngToDivPixel(new g.maps.LatLng(pos.lat, pos.lng));
    if (!p) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${p.x - w / 2}px`;
    el.style.top = `${anchor === 'pin' ? p.y - h : p.y - h / 2}px`;
  };
  ov.onRemove = () => el.remove();
  ov.setMap(map);
  return { el, setHtml: (h) => { el.innerHTML = h; ov.draw(); }, setTitle: (t) => { el.title = t; } };
}

const pinHtml = (cls: string, label: string) => `<div class="pin ${cls}"><span>${label}</span></div>`;
let gmap: any;
const gpins: Record<string, Html> = {};

/** Draws or updates the map. Rejects if Google Maps can't load, so the caller can fall back. */
export async function renderGoogleMap(el: HTMLElement, s: State): Promise<void> {
  const here = cafePin();
  const sups = placed(s.suppliers);
  if (!gmap) {
    await load();
    const g = (window as any).google;
    el.classList.add('gmap');
    gmap = new g.maps.Map(el, {
      center: here ?? sups[0] ?? INDIA, zoom: here || sups.length ? 13 : 4, disableDefaultUI: true, zoomControl: false, gestureHandling: 'cooperative', clickableIcons: false,
      styles: [{ featureType: 'poi', stylers: [{ visibility: 'off' }] }, { featureType: 'transit', stylers: [{ visibility: 'off' }] }, { elementType: 'geometry', stylers: [{ saturation: -45 }] }],
    });
    const bounds = new g.maps.LatLngBounds();
    if (here) {
      overlay(g, gmap, here, pinHtml('cafe', CAFE_SVG), 'pin').setTitle(here.label);
      bounds.extend(here);
      const dash = { path: 'M 0,-1 0,1', strokeOpacity: .4, strokeColor: '#1f1a13', scale: 2 };
      for (const sp of sups) {
        new g.maps.Polyline({ map: gmap, path: [here, { lat: sp.lat, lng: sp.lng }], strokeOpacity: 0, icons: [{ icon: dash, offset: '0', repeat: '10px' }] });
        const mid = { lat: (here.lat + sp.lat) / 2, lng: (here.lng + sp.lng) / 2 };
        overlay(g, gmap, mid, `<div class="dist">${distanceKm(sp)} km · ~${avgMins(sp)} min</div>`, 'center');
      }
    }
    for (const sp of sups) bounds.extend({ lat: sp.lat, lng: sp.lng });
    if (here || sups.length > 1) gmap.fitBounds(bounds, 40);
  }
  const g = (window as any).google;
  for (const sp of sups) {
    const r = onTimeRate(sp); const cls = r >= 0.85 ? 'ok' : r >= 0.7 ? 'mid' : 'bad';
    const html = pinHtml(cls, esc(sp.name[0] || '?'));
    if (!gpins[sp.id]) gpins[sp.id] = overlay(g, gmap, { lat: sp.lat, lng: sp.lng }, html, 'pin');
    else if (gpins[sp.id].el.innerHTML !== html) gpins[sp.id].setHtml(html);
    gpins[sp.id].setTitle(`${sp.name} · on time ${Math.round(r * 10)}/10`);
  }
}
