// Rules-mode browser check with a disposable local account and simulated orders.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
const base = process.argv[2] ?? 'http://localhost:3000';
const browser = await (process.argv[3] === 'webkit' ? webkit : chromium).launch();
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', hasTouch: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(9000);
  const signup = await page.request.post(base + '/api/auth/signup', {
    headers: { origin: base, 'x-twiggy-client': 'web' },
    data: {
      email: crypto.randomUUID() + '@example.com',
      password: crypto.randomUUID(),
      name: 'Diya',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 900,
    },
  });
  assert(signup.ok());
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const api = async (path) => (await page.request.get(base + '/api/' + path)).json();
  const sheet = page.locator('.filters-sheet');
  async function responsive(stage) {
    for (const width of [1366, 1024, 768, 390, 320]) {
      const height = width === 320 ? 568 : width === 390 ? 800 : 880;
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      if (process.env.COMMERCE_SHOTS && [320, 390, 1366].includes(width))
        await page.screenshot({ path: 'qa/phase-d/' + stage + '-' + width + '.png' });
      if (stage === 'dish') {
        const action = await page.locator('.dish-modal .checkout-button').boundingBox();
        assert(
          action && action.y >= 0 && action.y + action.height <= height + 1,
          'Dish action offscreen ' + width + ' ' + JSON.stringify(action),
        );
      }
      const broken = await page.evaluate(() => {
        const elements = [
          document.documentElement,
          ...document.querySelectorAll(
            '.sheet,.modal,.dish-modal-body,.menu-item,.cart-item,.review,.restaurant-card,.menu-tools,.filters-sheet form',
          ),
        ];
        return elements
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth]);
      });
      assert.deepEqual(broken, [], stage + ' ' + width + ' overflow ' + JSON.stringify(broken));
    }
  }
  await page.goto(base);
  await btn('All filters').click();
  assert(await sheet.getByLabel('Veg only').isDisabled());
  assert(await sheet.getByLabel('Peanut').isDisabled());
  await sheet.getByLabel('Maximum spice').selectOption('1');
  await sheet.getByLabel('Spicy', { exact: true }).check();
  assert(await btn('Show results').isDisabled());
  await sheet.getByLabel('Spicy', { exact: true }).uncheck();
  await sheet.getByLabel('Maximum spice').selectOption('');
  await sheet.getByLabel(/Maximum dish price/).fill('350');
  await sheet.getByLabel(/Delivered within/).fill('40');
  await sheet.getByLabel('Dairy').check();
  await sheet.evaluate((el) => (el.scrollTop = 0));
  await responsive('filters');
  const applied = page.waitForResponse((r) => r.url().includes('/api/discover?') && r.url().includes('max_price=350'));
  await btn('Show results').click();
  assert((await applied).ok());
  const card = page.locator('.restaurant-card:not(.is-closed) .restaurant-image').first();
  await card.waitFor();
  await page.locator('#restaurants-heading').evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await responsive('restaurants');
  const match = page.waitForResponse((r) => r.url().includes('/api/restaurants?'));
  await card.click();
  const results = (await (await match).json()).results;
  await page.locator('.menu-item .photo-button').first().waitFor();
  const venue = results.find((r) => r.restaurant_id === new URL(page.url()).pathname.split('/').at(-1));
  assert(venue);
  const expected = venue.matching_dishes;
  assert(expected.every((d) => d.eligible && d.price <= 350 && d.eta_minutes <= 40 && !d.allergens.includes('dairy')));
  assert.deepEqual(
    (await page.locator('[data-menu-dish]').evaluateAll((els) => els.map((el) => el.dataset.menuDish))).sort(),
    expected.map((d) => d.dish_id).sort(),
  );
  await page.getByLabel('Sort menu').selectOption('price');
  const first = page.locator('.menu-item').first();
  const cheapest = expected.slice().sort((a, b) => a.price - b.price)[0];
  assert.equal(await first.locator('.rupee').textContent(), '₹' + cheapest.price);
  assert.match(await page.locator('.menu-filter-summary').textContent(), /No dairy/);
  await responsive('menu');
  await page.getByLabel('Search this menu').fill('xyz-unavailable');
  await btn('Reset menu').click();
  assert.equal(await page.locator('.menu-item').count(), 25);
  await page.getByRole('button', { name: /Search matches/ }).click();
  await page.getByLabel('Sort menu').selectOption('price');
  await first.locator('.photo-button').click();
  await btn('More').click();
  await responsive('dish');
  await page.locator('.dish-modal .checkout-button').click();
  await page.locator('.menu-bag-bar').click();
  const cart = page.locator('.cart-panel');
  await cart.locator('.cart-item').waitFor();
  const current = (await api('cart')).cart;
  assert.equal(current.total, cheapest.price * 2);
  assert.equal(current.item_count, 2);
  await responsive('bag');
  await btn('Review order').click();
  await cart.locator('.review').waitFor();
  assert.equal((await api('orders')).orders.length, 0);
  await responsive('review');
  // Simulate an expired browser quote. Refresh must never transmit an approval.
  const original = (await api('chat')).review;
  await page.clock.setFixedTime(new Date(Date.parse(original.expires_at) + 1000));
  await btn('Refresh quote').waitFor();
  const turn = page.waitForRequest((r) => r.url().endsWith('/api/chat') && r.method() === 'POST');
  await btn('Refresh quote').click();
  assert.equal((await turn).postDataJSON().text, 'preview');
  await page.clock.setFixedTime(new Date());
  await cart.locator('.review:not(.expired) .primary').waitFor();
  assert.equal((await api('orders')).orders.length, 0);
  await btn('Not yet').click();
  await cart.locator('.cart-item').waitFor();
  await btn('Clear bag').click();
  await page.locator('.confirm-modal').getByRole('button', { name: 'Clear bag' }).click();
  await cart.locator('.empty-cart').waitFor();
  assert.equal((await api('cart')).cart.item_count, 0);
  assert.equal((await api('orders')).orders.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    'PASS locked filters, spice conflict, matched menu, sort, reset, quantity pricing, bag, preview, expiry refresh, refusal and clear at five widths',
  );
} finally {
  await browser.close();
}
