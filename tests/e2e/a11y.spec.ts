// Accessibility and render-discipline checks for the page shell (src/shell, src/ui): a voice update
// leaves an open book's focus and typed input alone, one tool call draws the stations and the book
// once, error toasts show over an open book, the menu closes with Escape, the simple view keeps the
// venue picker, and a returning roastery user never downloads the courtyard still.
// Runs signed out on the demo kitchen; CI has only a software renderer, so the page is in the simple view.
import { test, expect, type Page } from '@playwright/test';

// The simple view (no 3D) keeps these tests light next to the smoke test, which runs the 3D café.
async function boot(page: Page, init?: () => void) {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console.error: ${m.text()}`); });
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"signed out"}' }));
  await page.addInitScript(() => { if (!sessionStorage.getItem('booted')) { sessionStorage.setItem('booted', '1'); localStorage.setItem('stockbolo:3d', 'off'); } });
  if (init) await page.addInitScript(init);
  await page.goto('/');
  await expect(page.locator('#station-inventory small')).toContainText('items');
  return problems;
}

const stock = (page: Page, item: string, qty: number) => page.evaluate(([i, q]) => {
  const w = window as any;
  const r = w.stockbolo.tools.update_stock({ updates: [{ item: i, qty: q }], read_back_confirmed: true }, 'agent');
  w.stockbolo.toolEvent('update_stock', {}, r);
  return r.ok as boolean;
}, [item, qty] as const);

test('a voice update keeps focus and typed input in the Inventory book, and draws once', async ({ page }) => {
  const problems = await boot(page);
  await page.locator('#station-inventory').click();
  const book = page.locator('dialog.ledger[data-book="inventory"]');
  await expect(book.locator('.ic').first()).toBeVisible();
  await book.locator('[data-count="paneer"]').click();
  const input = book.locator('[data-count-id="paneer"] input[name=count]');
  await expect(input).toBeFocused();
  await input.fill('4.5');

  const before = await page.evaluate(() => ({ ...(window as any).stockbolo.renders }));
  expect(await stock(page, 'doodh', 1)).toBe(true);
  await expect(page.locator('#station-inventory small')).toContainText('low');
  const after = await page.evaluate(() => ({ ...(window as any).stockbolo.renders }));
  expect(after.stations - before.stations).toBe(1);
  expect(after.book - before.book).toBeLessThanOrEqual(1);

  await expect(input).toBeFocused();
  await expect(input).toHaveValue('4.5');
  // The station glows without the stations being redrawn.
  await expect(page.locator('#station-inventory')).toHaveClass(/ping/);

  // Saving the count closes the form and the card shows the new stock.
  await book.locator('[data-savecount]').click();
  await expect(book.locator('#item-paneer .ic-q b')).toHaveText('4.5');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('a voice update keeps focus on a station', async ({ page }) => {
  await boot(page);
  await page.locator('#station-orders').focus();
  expect(await stock(page, 'doodh', 2)).toBe(true);
  await expect(page.locator('#station-orders')).toBeFocused();
});

test('an error toast shows over an open book and is announced', async ({ page }) => {
  await boot(page);
  await page.locator('#station-inventory').click();
  await expect(page.locator('dialog.ledger[data-book="inventory"]')).toBeVisible();
  await page.evaluate(() => (window as any).stockbolo.toast('Could not save', 'bad'));
  const toast = page.locator('#toast');
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute('role', 'alert');
  await expect(toast).toHaveText('Could not save');
  // Nothing covers it: the top element at its centre is the toast.
  const onTop = await toast.evaluate((t) => {
    const r = t.getBoundingClientRect();
    t.style.pointerEvents = 'auto'; // the toast ignores the pointer, and so would elementFromPoint
    return t.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(onTop).toBe(true);
});

test('the More menu is a disclosure that Escape closes, returning focus', async ({ page }) => {
  await boot(page);
  const btn = page.locator('#pmBtn');
  await btn.click();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#pmMenu')).toBeVisible();
  await page.locator('#resetDemo').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pmMenu')).toBeHidden();
  await expect(btn).toBeFocused();
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
});

test('the simple view keeps the venue picker', async ({ page }) => {
  await boot(page);
  await expect(page.locator('body')).toHaveClass(/\bflat\b/);
  await expect(page.locator('#venue')).toBeVisible();
  await expect(page.locator('.floor-status')).toContainText('Show 3D');
});

test('a returning roastery user gets the roastery still, never the courtyard one', async ({ page }) => {
  const images: string[] = [];
  page.on('request', (r) => { if (r.resourceType() === 'image') images.push(new URL(r.url()).pathname); });
  await boot(page, () => { localStorage.setItem('stockbolo:theme:demo', 'roastery'); localStorage.setItem('stockbolo:theme:last', 'roastery'); });
  await expect(page.locator('#still')).toHaveAttribute('src', '/venues/roastery.webp');
  expect(images.some((p) => p.startsWith('/venues/roastery'))).toBe(true);
  expect(images).not.toContain('/cafe-still.webp');
});

// axe-core is not a dependency of this repo; run with it installed (npm i --no-save @axe-core/playwright).
test('axe finds no violations on the page and the books in every venue', async ({ page }) => {
  let AxeBuilder: any;
  try { AxeBuilder = (await import('@axe-core/playwright' as string)).default; } catch { test.skip(true, '@axe-core/playwright is not installed'); return; }
  test.setTimeout(240_000);
  await boot(page);
  const found: string[] = [];
  const scan = async (where: string) => {
    // Known, owned by the CSS work: the "Changes" tag on write tools in the Actions book is below 4.5:1.
    const r = await new AxeBuilder({ page }).exclude('.tool.write .t-kind').analyze();
    for (const v of r.violations) found.push(`${where}: ${v.id} (${v.nodes.length}) ${v.nodes.slice(0, 2).map((n: any) => n.target.join(' ')).join(' | ')}`);
  };
  for (const venue of ['courtyard', 'roastery', 'lounge', 'bazaar']) {
    await page.locator('#venue').click();
    await page.locator(`#themes [data-theme="${venue}"]`).click();
    await expect(page.locator('body')).toHaveAttribute('data-venue', venue);
    await scan(`${venue} home`);
    for (const book of ['approvals', 'inventory', 'orders', 'suppliers', 'actions', 'activity']) {
      await page.locator(`#station-${book}`).click();
      const dialog = page.locator(`dialog.ledger[data-book="${book}"]`);
      await expect(dialog).toBeVisible();
      // Let the book's arrival and any card animations finish: half-faded text fails the contrast check.
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
      await scan(`${venue} ${book}`);
      await dialog.locator('button.leave').click();
      await expect(dialog).toHaveCount(0);
    }
  }
  console.log(found.join('\n'));
  expect(found, found.join('\n')).toEqual([]);
});
