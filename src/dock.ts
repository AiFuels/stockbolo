// Where the voice dock sits: one of the four corners of the café, bottom-right by default.
// Drag the mascot and it snaps to the nearest corner, remembered on this device. Each corner keeps
// clear of the header, the venue picker, the stations, the camera buttons and the spend chip,
// whatever their size on this screen. Alt+arrow keys move it from the keyboard.
type Corner = 'tl' | 'tr' | 'bl' | 'br';
const KEY = 'stockbolo:dock';
const OBSTACLES = ['.top .brand', '.top .top-right', '#venue', '.stations', '.camera', '.spend'];
const GAP = 12, LONG_PRESS = 550, DRAG = 7;

export function initDock(o: { onTap: () => void; onType: () => void }) {
  const dock = document.getElementById('dock')!;
  const floor = dock.parentElement!;
  const ptt = document.getElementById('ptt')!;
  const wrap = dock.querySelector<HTMLElement>('.ptt-wrap')!;
  let corner = (localStorage.getItem(KEY) as Corner) || 'br';
  if (!['tl', 'tr', 'bl', 'br'].includes(corner)) corner = 'br';

  const rel = (el: Element) => {
    const r = el.getBoundingClientRect(), f = floor.getBoundingClientRect();
    return { l: r.left - f.left, t: r.top - f.top, r: r.right - f.left, b: r.bottom - f.top };
  };
  // offsetParent is null for fixed elements (the spend chip), so check the box and style instead.
  const visible = (el: HTMLElement) => { const st = getComputedStyle(el); return el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0 && st.display !== 'none' && st.visibility !== 'hidden'; };

  /** Top-left of the dock in a corner, moved clear of anything it would cover. */
  function spot(c: Corner) {
    const W = floor.clientWidth, H = floor.clientHeight, w = wrap.offsetWidth, h = wrap.offsetHeight;
    const left = c[1] === 'l', top = c[0] === 't';
    let x = left ? GAP : W - w - GAP, y = top ? GAP : H - h - GAP;
    const obs = OBSTACLES.flatMap((s) => [...document.querySelectorAll<HTMLElement>(s)]).filter(visible).map(rel)
      .map((r) => ({ l: r.l - GAP, t: r.t - GAP, r: r.r + GAP, b: r.b + GAP }));
    for (let k = 0; k < 10; k++) {
      const hit = obs.find((r) => x < r.r && x + w > r.l && y < r.b && y + h > r.t);
      if (!hit) break;
      // Step sideways (away from the corner's side) or up/down (away from its edge), whichever is shorter.
      const hx = left ? hit.r : hit.l - w, vy = top ? hit.b : hit.t - h;
      const okx = hx >= GAP && hx + w <= W - GAP, oky = vy >= GAP && vy + h <= H - GAP;
      if (okx && (!oky || Math.abs(hx - x) <= Math.abs(vy - y))) x = hx; else if (oky) y = vy; else break;
    }
    return { x: Math.round(x), y: Math.round(y) };
  }
  function place(animate = true) {
    const { x, y } = spot(corner);
    dock.classList.toggle('snapping', animate);
    dock.style.left = `${x}px`; dock.style.top = `${y}px`;
    dock.dataset.corner = corner;
  }
  function setCorner(c: Corner) { corner = c; try { localStorage.setItem(KEY, c); } catch { /* private mode */ } place(); }

  // Pointer: a tap toggles voice, a hold opens the text box, a drag moves the dock.
  // After a drag or a hold, the click that ends the gesture must not count as a tap. That click does not
  // always reach the mascot (after a drag the pointer is captured by the wrapper, so it fires there), so
  // `suppress` is also cleared shortly after release and on the next press; otherwise the next real tap
  // would be swallowed.
  let start: { x: number; y: number; l: number; t: number; id: number } | null = null;
  let dragging = false, suppress = false, holdTimer = 0;
  const releaseSoon = () => window.setTimeout(() => { suppress = false; }, 350);
  wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.v-kbd')) return;
    suppress = false;
    start = { x: e.clientX, y: e.clientY, l: dock.offsetLeft, t: dock.offsetTop, id: e.pointerId };
    dragging = false;
    holdTimer = window.setTimeout(() => { if (start && !dragging) { suppress = true; start = null; o.onType(); } }, LONG_PRESS);
  });
  window.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!dragging && Math.hypot(dx, dy) < DRAG) return;
    if (!dragging) { dragging = true; clearTimeout(holdTimer); dock.classList.add('dragging'); dock.classList.remove('snapping'); wrap.setPointerCapture?.(e.pointerId); }
    dock.style.left = `${start.l + dx}px`; dock.style.top = `${start.t + dy}px`;
  });
  const end = (e: PointerEvent) => {
    clearTimeout(holdTimer);
    if (suppress) releaseSoon(); // the end of a hold
    if (!start || e.pointerId !== start.id) return;
    start = null;
    if (!dragging) return;
    dragging = false; suppress = true; releaseSoon(); dock.classList.remove('dragging');
    const r = rel(wrap), cx = (r.l + r.r) / 2, cy = (r.t + r.b) / 2;
    setCorner(`${cy < floor.clientHeight / 2 ? 't' : 'b'}${cx < floor.clientWidth / 2 ? 'l' : 'r'}` as Corner);
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  // A tap, or Enter/Space on the focused mascot.
  ptt.addEventListener('click', (e) => { e.preventDefault(); if (suppress) { suppress = false; return; } o.onTap(); });
  wrap.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(holdTimer); start = null; suppress = false; o.onType(); });
  ptt.addEventListener('keydown', (e) => {
    if (!e.altKey) return;
    const m: Record<string, [number, string]> = { ArrowUp: [0, 't'], ArrowDown: [0, 'b'], ArrowLeft: [1, 'l'], ArrowRight: [1, 'r'] };
    const k = m[e.key]; if (!k) return;
    e.preventDefault();
    const c = corner.split(''); c[k[0]] = k[1]; setCorner(c.join('') as Corner);
  });

  // Re-place when the screen or anything it avoids changes size (stations appearing, the spend chip, rotation).
  const ro = new ResizeObserver(() => place(false));
  ro.observe(floor);
  for (const s of OBSTACLES) document.querySelectorAll(s).forEach((el) => ro.observe(el));
  window.addEventListener('resize', () => place(false));
  place(false);
  return { place, setCorner };
}
