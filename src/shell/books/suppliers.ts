// The Suppliers book: map, scorecard and ranked list from panels.ts, plus Nearby suppliers (Google
// Places) for a signed-in café.
import { getState } from '../../store';
import { mountNearby } from '../../nearby';
import { announce } from '../../ui/announce';
import { view, hooks, signedIn, panels, panelsReady, type Book } from '../view-state';

export const suppliers: Book = {
  summary: () => '<span>Ranked on punctuality, price, delivery time and stock</span>',
  mount(page) {
    page.innerHTML = '<div class="tab suppliers on" id="tab-suppliers"><div class="map" id="map"></div><div class="scorecard" id="scorecard"></div><div class="sup-list" id="supList"></div></div>'
      + (signedIn() ? '<section class="nearby" id="nearby"></section>' : '');
    panelsReady().then((p) => {
      if (!page.isConnected) return;
      p.resetMap();
      p.renderSuppliers(getState());
    });
    const nearby = page.querySelector<HTMLElement>('#nearby');
    const me = view.me;
    if (nearby && me?.role) {
      mountNearby(nearby, {
        role: me.role,
        known: getState().suppliers.map((s) => s.id),
        onAdded: async (name) => { await hooks.reloadCafe(); announce(`${name} added as a supplier`); },
      });
    }
  },
  update: (_page, s) => panels()?.renderSuppliers(s),
};
