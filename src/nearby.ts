// "Nearby suppliers": real wholesalers near the café from Google Places, via our server (/api/places).
// Self-contained: mountNearby(el, opts) draws into any element; results survive re-renders of the host.
import { esc } from '../shared/text';
import { api, when } from './gauth';
import './nearby.css';

type Place = {
  placeId: string; name: string; address: string; area: string; lat: number; lng: number; distanceKm: number;
  rating: number | null; reviews: number; openNow: boolean | null; hours: string[]; phone: string; mapsUrl: string;
};
type Result = { cacheId: string; query: string; kind: string; radiusKm: number; cached: boolean; fetchedAt: number; cafe: { label: string }; suppliers: Place[] };
export type NearbyOpts = { role: 'owner' | 'manager' | 'staff'; known: string[]; onAdded: (name: string) => void };

let last: Result | null = null;
let form = { item: '', radius: '5000' };
let state: 'idle' | 'loading' | 'no_location' | 'error' = 'idle';
let error = '';
let found: { lat: number; lng: number; label: string } | null = null;
let addr = '';

const stars = (r: number | null, n: number) => r == null ? '<span class="nb-muted">No ratings yet</span>'
  : `<span class="nb-rating" aria-label="Rated ${r} out of 5 from ${n} reviews"><b>${r.toFixed(1)}</b> ★ <span class="nb-muted">(${n.toLocaleString('en-IN')})</span></span>`;
const open = (o: boolean | null) => o == null ? '' : `<span class="nb-open ${o ? 'yes' : 'no'}">${o ? 'Open now' : 'Closed now'}</span>`;

function card(p: Place, o: NearbyOpts) {
  const added = o.known.includes('gp_' + p.placeId);
  const add = o.role === 'staff' ? '' : added ? '<span class="nb-added">Added</span>'
    : `<button class="btn small saffron" data-nb-add="${esc(p.placeId)}">Add as supplier</button>`;
  return `<article class="nb-card">
    <div class="nb-top"><b class="nb-name">${esc(p.name)}</b>${open(p.openNow)}</div>
    <div class="nb-meta">${stars(p.rating, p.reviews)}<span>${p.distanceKm} km away</span></div>
    <div class="nb-addr">${esc(p.address)}</div>
    ${p.hours.length ? `<details class="nb-hours"><summary>Opening hours</summary><ul>${p.hours.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></details>` : ''}
    <div class="nb-actions">
      ${p.phone ? `<a class="btn small line" href="tel:${esc(p.phone.replace(/\s/g, ''))}">Call ${esc(p.phone)}</a>` : ''}
      <a class="btn small line" href="${esc(p.mapsUrl)}" target="_blank" rel="noopener">Open in Maps</a>
      ${add}
    </div>
  </article>`;
}

function locationForm(o: NearbyOpts) {
  if (o.role !== 'owner') return '<p class="nb-note">Ask the café owner to set the café location to search nearby suppliers.</p>';
  return `<div class="nb-loc">
    <p class="nb-note">Set your café location once, and StockBolo searches around it.</p>
    <div class="nb-row"><input name="nbAddr" value="${esc(addr)}" placeholder="Café address or area, e.g. Camp, Pune" aria-label="Café address or area">
      <button class="btn small line" data-nb-locate>Find</button><button class="btn small line" data-nb-here>Use this device’s location</button></div>
    ${found ? `<div class="nb-row nb-found"><span>${esc(found.label)}</span><button class="btn small saffron" data-nb-save>Save café location</button></div>` : ''}
  </div>`;
}

function draw(el: HTMLElement, o: NearbyOpts) {
  const results = last ? (last.suppliers.length ? last.suppliers.map((p) => card(p, o)).join('')
    : `<p class="nb-note">No ${esc(last.kind)} found within ${last.radiusKm} km. Try a bigger radius.</p>`) : '';
  el.innerHTML = `<div class="nb-head"><h3>Nearby suppliers</h3><small>Real businesses from Google Maps</small></div>
    <form class="nb-row nb-search">
      <input name="nbItem" value="${esc(form.item)}" placeholder="What do you need? e.g. paneer, sabzi, atta" aria-label="Item to find a supplier for">
      <select name="nbRadius" aria-label="Search radius">${['2000', '5000', '10000'].map((r) => `<option value="${r}" ${r === form.radius ? 'selected' : ''}>${Number(r) / 1000} km</option>`).join('')}</select>
      <button class="btn small saffron" ${state === 'loading' ? 'disabled' : ''}>${state === 'loading' ? 'Searching…' : 'Search'}</button>
    </form>
    ${state === 'no_location' ? locationForm(o) : ''}
    ${state === 'error' ? `<p class="nb-err" role="alert">${esc(error)}</p>` : ''}
    ${last && state !== 'no_location' ? `<p class="nb-sub">${esc(last.kind)} within ${last.radiusKm} km of ${esc(last.cafe.label || 'your café')} · ${last.cached ? 'saved results from ' + when(last.fetchedAt) : 'just now'}</p>` : ''}
    <div class="nb-list">${state !== 'no_location' ? results : ''}</div>
    <p class="nb-attr">Data © Google Maps</p>`;

  const redraw = () => draw(el, o);
  const search = async () => {
    state = 'loading'; redraw();
    try {
      last = await api(`/api/places?op=search&item=${encodeURIComponent(form.item)}&radius=${form.radius}`);
      state = 'idle';
    } catch (e: any) {
      if (e.status === 409) state = 'no_location'; else { state = 'error'; error = e.message; }
    }
    redraw();
  };
  el.querySelector('form.nb-search')!.addEventListener('submit', (e) => {
    e.preventDefault();
    form = { item: (el.querySelector('[name=nbItem]') as HTMLInputElement).value.trim(), radius: (el.querySelector('[name=nbRadius]') as HTMLSelectElement).value };
    search();
  });
  el.querySelector('[data-nb-locate]')?.addEventListener('click', async () => {
    const q = addr = (el.querySelector('[name=nbAddr]') as HTMLInputElement).value;
    try { found = await api('/api/places?op=locate', { method: 'POST', body: JSON.stringify({ q }) }); state = 'no_location'; }
    catch (e: any) { state = 'error'; error = e.message; }
    redraw(); if (state === 'error') { state = 'no_location'; }
  });
  el.querySelector('[data-nb-here]')?.addEventListener('click', () => {
    navigator.geolocation?.getCurrentPosition(
      (p) => { found = { lat: p.coords.latitude, lng: p.coords.longitude, label: `This device’s location (${p.coords.latitude.toFixed(4)}, ${p.coords.longitude.toFixed(4)})` }; redraw(); },
      () => { error = 'Could not read this device’s location'; state = 'error'; redraw(); state = 'no_location'; });
  });
  el.querySelector('[data-nb-save]')?.addEventListener('click', async () => {
    try { await api('/api/places?op=setLocation', { method: 'POST', body: JSON.stringify(found) }); found = null; await search(); }
    catch (e: any) { state = 'error'; error = e.message; redraw(); }
  });
  el.querySelectorAll<HTMLButtonElement>('[data-nb-add]').forEach((b) => b.addEventListener('click', async () => {
    const p = last?.suppliers.find((x) => x.placeId === b.dataset.nbAdd);
    if (!p || !last) return;
    if (!confirm(`Add ${p.name} as a supplier?\n${p.address}`)) return;
    b.disabled = true; b.textContent = 'Adding…';
    try {
      await api('/api/places?op=addSupplier', { method: 'POST', body: JSON.stringify({ cacheId: last.cacheId, placeId: p.placeId }) });
      o.known.push('gp_' + p.placeId); o.onAdded(p.name);
    } catch (e: any) { state = 'error'; error = e.message; redraw(); state = 'idle'; }
  }));
}

/** Draws the section into `el`. Call again after the host re-renders; the last results are kept. */
export function mountNearby(el: HTMLElement, o: NearbyOpts) { draw(el, o); }

/** Card for a supplier added from Google Places (it has no delivery record yet). */
export function placeSupplierCard(s: any) {
  return `<div class="sc2 nb-sup"><div class="nb-top"><b class="nb-name">${esc(s.name)}</b><span class="nb-new">New</span></div>
    <div class="nb-meta">${stars(s.rating ?? null, s.reviews || 0)}${s.distanceKm != null ? `<span>${esc(s.distanceKm)} km away</span>` : ''}</div>
    <div class="nb-addr">${esc(s.area || s.address || '')}</div>
    <div class="nb-actions">${s.phone ? `<a class="btn small line" href="tel:${esc(String(s.phone).replace(/\s/g, ''))}">Call</a>` : ''}${s.mapsUrl ? `<a class="btn small line" href="${esc(s.mapsUrl)}" target="_blank" rel="noopener">Maps</a>` : ''}<small class="nb-muted">No deliveries yet</small></div></div>`;
}
