// Supplier map on the Google Maps JavaScript API. Pins and distance labels are
// HTML overlays so they share the .pin / .dist styles with the Leaflet fallback.
import { CAFE_POS, distanceKm, avgMins, onTimeRate, type State } from './store';

export const GMAPS_KEY: string = import.meta.env.VITE_GMAPS_KEY || '';

let loading: Promise<void> | undefined;
function load(): Promise<void> {
  if ((window as any).google?.maps) return Promise.resolve();
  return (loading ??= new Promise((res, rej) => {
    const cb = '__gmapsReady';
    (window as any)[cb] = () => res();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GMAPS_KEY)}&callback=${cb}&loading=async&v=weekly`;
    s.async = true; s.onerror = () => rej(new Error('Google Maps failed to load'));
    // Invalid or restricted key: Google calls this instead of throwing.
    (window as any).gm_authFailure = () => rej(new Error('Google Maps key rejected'));
    document.head.appendChild(s);
  }));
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
  if (!gmap) {
    await load();
    const g = (window as any).google;
    el.classList.add('gmap');
    gmap = new g.maps.Map(el, {
      center: CAFE_POS, zoom: 13, disableDefaultUI: true, zoomControl: false, gestureHandling: 'cooperative', clickableIcons: false,
      styles: [{ featureType: 'poi', stylers: [{ visibility: 'off' }] }, { featureType: 'transit', stylers: [{ visibility: 'off' }] }, { elementType: 'geometry', stylers: [{ saturation: -45 }] }],
    });
    overlay(g, gmap, CAFE_POS, pinHtml('cafe', '☕'), 'pin').setTitle('Kesar Café (you)');
    const dash = { path: 'M 0,-1 0,1', strokeOpacity: .4, strokeColor: '#1f1a13', scale: 2 };
    const bounds = new g.maps.LatLngBounds(); bounds.extend(CAFE_POS);
    for (const sp of s.suppliers) {
      new g.maps.Polyline({ map: gmap, path: [CAFE_POS, { lat: sp.lat, lng: sp.lng }], strokeOpacity: 0, icons: [{ icon: dash, offset: '0', repeat: '10px' }] });
      const mid = { lat: (CAFE_POS.lat + sp.lat) / 2, lng: (CAFE_POS.lng + sp.lng) / 2 };
      overlay(g, gmap, mid, `<div class="dist">${distanceKm(sp)} km · ~${avgMins(sp)} min</div>`, 'center');
      bounds.extend({ lat: sp.lat, lng: sp.lng });
    }
    gmap.fitBounds(bounds, 40);
  }
  const g = (window as any).google;
  for (const sp of s.suppliers) {
    const r = onTimeRate(sp); const cls = r >= 0.85 ? 'ok' : r >= 0.7 ? 'mid' : 'bad';
    const html = pinHtml(cls, sp.name[0]);
    if (!gpins[sp.id]) gpins[sp.id] = overlay(g, gmap, { lat: sp.lat, lng: sp.lng }, html, 'pin');
    else if (gpins[sp.id].el.innerHTML !== html) gpins[sp.id].setHtml(html);
    gpins[sp.id].setTitle(`${sp.name} · on time ${Math.round(r * 10)}/10`);
  }
}
