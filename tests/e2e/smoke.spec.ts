// Boots the real page and walks the core flow signed out (the demo kitchen, kept in localStorage):
// no page errors or console errors, the 3D café draws, all four venues switch, the Inventory and
// Approvals books open, and a purchase order drafted through the app's own tools is approved on screen.
import { test, expect, type Page } from '@playwright/test';

const VENUES = ['courtyard', 'roastery', 'lounge', 'bazaar'] as const;

// The app turns 3D off on software renderers (src/app.ts gpuTier) and gives up on it when frames are slow
// (src/cafe.ts degrade). CI only has SwiftShader, which is both, so the 3D path would never run here. Hide the
// renderer name and the performance-caveat flag, and give animation frames a steady 60 fps clock. The slow-device
// fallback itself is not covered by this test.
async function pretendGpu(page: Page) {
  await page.addInitScript(() => {
    let clock = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf(() => cb((clock += 1000 / 60)));
    const UNMASKED_RENDERER = 0x9246;
    for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      const get = proto.getParameter;
      proto.getParameter = function (this: WebGLRenderingContext, p: number) {
        return p === UNMASKED_RENDERER ? 'ANGLE (CI, Test GPU, OpenGL)' : get.call(this, p);
      } as typeof get;
    }
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, opts?: any) {
      return getContext.call(this, type, opts ? { ...opts, failIfMajorPerformanceCaveat: false } : opts);
    } as typeof getContext;
  });
}

// Counts distinct colours in a screenshot of the canvas: a blank or single-colour canvas means nothing drew.
async function distinctColours(page: Page) {
  const png = (await page.locator('#restaurant').screenshot()).toString('base64');
  return page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4 * 97) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    return seen.size;
  }, png);
}

test('the café boots, switches venues, opens books and approves an order', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console.error: ${m.text()}`); });
  // Signed out, the page should not need the API; answer anyway so a stray call cannot hang the test.
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"signed out"}' }));
  await pretendGpu(page);

  await page.goto('/');

  await test.step('the 3D café draws', async () => {
    await expect(page.locator('body')).toHaveClass(/live3d/, { timeout: 30_000 });
    await expect(page.locator('body')).not.toHaveClass(/\bflat\b/);
    expect(await distinctColours(page)).toBeGreaterThan(20);
  });

  await test.step('all four venues switch', async () => {
    for (const venue of [...VENUES.slice(1), VENUES[0]]) {
      await page.locator('#venue').click();
      await expect(page.locator('#themes')).toBeVisible();
      await page.locator(`#themes [data-theme="${venue}"]`).click();
      await expect(page.locator('body')).toHaveAttribute('data-venue', venue);
      await expect(page.locator('#themes')).toBeHidden();
    }
    await expect(page.locator('body')).not.toHaveClass(/\bflat\b/);
  });

  await test.step('the Inventory book opens', async () => {
    await page.locator('#station-inventory').click();
    const book = page.locator('dialog.ledger[data-book="inventory"]');
    await expect(book).toBeVisible();
    await expect(book.locator('.ic').first()).toBeVisible();
    await book.locator('button.leave').click();
    await expect(book).toHaveCount(0);
  });

  const po = await test.step('an order is drafted through the app tools', async () => {
    const r = await page.evaluate(() => (window as any).stockbolo.tools.draft_purchase_order({ supplier: 'sharma', items: [{ item: 'paneer', qty: 4 }], reason: 'e2e smoke test' }));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await expect(page.locator('#station-approvals small')).toHaveText('1 waiting');
    return r.po_id as string;
  });

  await test.step('the Approvals book opens and the order is approved on screen', async () => {
    await page.locator('#station-approvals').click();
    const book = page.locator('dialog.ledger[data-book="approvals"]');
    await expect(book).toBeVisible();
    const card = book.locator(`article.order[data-id="${po}"]`);
    await expect(card).toBeVisible();
    await card.locator('button[data-act="approve"]').click();
    await expect.poll(() => page.evaluate((id) => (window as any).stockbolo.getState().orders.find((o: any) => o.id === id)?.status, po)).not.toBe('pending');
    await expect(book.locator('.book-summary')).toContainText('0 waiting');
    await book.locator('button.leave').click();
  });

  await test.step('the Activity book records the approval', async () => {
    await page.locator('#station-activity').click();
    const book = page.locator('dialog.ledger[data-book="activity"]');
    await expect(book).toBeVisible();
    await expect(book.locator('#tab-log')).toContainText(`${po} approved`);
  });

  expect(problems, problems.join('\n')).toEqual([]);
});

test('the voice dock drags to a corner and the next tap still starts voice', async ({ page }) => {
  const tokens: string[] = [];
  await page.route('**/api/**', (r) => {
    if (r.request().url().includes('/api/token')) tokens.push(r.request().url());
    return r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"signed out"}' });
  });
  await page.goto('/');
  const dock = page.locator('#dock');
  await expect(dock).toHaveAttribute('data-corner', 'br');
  // The dock's code loads lazily once the page is idle; dragging needs it.
  await expect.poll(() => page.evaluate(() => !!(window as any).stockbolo?.agent), { timeout: 30_000 }).toBe(true);

  // Wait for the dock to stop moving (it re-places itself as the stations appear).
  let b = (await page.locator('#ptt').boundingBox())!;
  await expect.poll(async () => {
    const prev = b; b = (await page.locator('#ptt').boundingBox())!;
    return prev.x === b.x && prev.y === b.y;
  }, { intervals: [500] }).toBe(true);
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('#ptt') !== null, [b.x + b.width / 2, b.y + b.height / 2]);
  expect(hit, 'the mascot is under the pointer').toBe(true);
  const x0 = b.x + b.width / 2, y0 = b.y + b.height / 2;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= 40; i++) await page.mouse.move(x0 - (x0 - 60) * i / 40, y0 - (y0 - 160) * i / 40);
  await page.mouse.up();
  await expect(dock).toHaveAttribute('data-corner', 'tl');
  expect(tokens).toEqual([]); // the drag itself is not a tap

  await page.locator('#ptt').click();
  await expect.poll(() => tokens.length).toBeGreaterThan(0);
});
