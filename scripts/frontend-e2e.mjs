// Browser end-to-end checks for the integrated frontend against a running server.
//   node scripts/frontend-e2e.mjs [baseUrl]
// Uses fresh simulated accounts. Never point this at production data you care about.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const base = process.argv[2] ?? 'http://localhost:3000';
const errors = [];
const browser = await chromium.launch();
let passed = 0;
const pass = (m) => {
  passed++;
  console.log('PASS ' + m);
};

async function newPage(width = 1366, opts = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  if (opts.signup !== false) {
    const res = await page.request.post(base + '/api/auth/signup', {
      headers: { 'x-twiggy-client': 'web', origin: base },
      data: { email: crypto.randomUUID() + '@example.com', password: crypto.randomUUID(), name: 'Asha', diet: 'veg', city: 'Bengaluru', budget: 1000, allergens: ['peanut'], ...opts.profile },
    });
    assert(res.ok(), 'signup ' + res.status());
  }
  return page;
}
const json = async (page, path) => (await page.request.get(base + path)).json();
const cart = async (page) => (await json(page, '/api/cart')).cart;
const orders = async (page) => (await json(page, '/api/orders')).orders;
const btn = (page, name, exact = true) => page.getByRole('button', { name, exact });
async function waitCart(page, pred, label) {
  for (let i = 0; i < 40; i++) {
    const c = await cart(page);
    if (pred(c)) return c;
    await page.waitForTimeout(250);
  }
  throw new Error('cart condition not met: ' + label);
}
async function firstPick(page) {
  await page.goto(base);
  await page.locator('.dish-card .add-button').first().waitFor();
  return page.locator('.dish-card').first();
}

try {
  // TEST 1: authentication through the UI and session restore
  {
    const page = await newPage(1366, { signup: false });
    await page.goto(base);
    await btn(page, 'Create account').first().click();
    const dialog = page.getByRole('dialog', { name: 'Account' });
    await dialog.locator('[name=name]').fill('Ravi');
    await dialog.locator('[name=email]').fill(crypto.randomUUID() + '@example.com');
    await dialog.locator('[name=password]').fill('correct horse battery');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await dialog.locator('[name=city]').selectOption('Mumbai');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await dialog.getByLabel('Jain').check();
    await dialog.getByLabel('Dairy').check();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await dialog.getByRole('button', { name: 'Create account' }).click();
    await page.getByText('What are we craving, Ravi?').waitFor();
    await page.reload();
    await page.getByText('What are we craving, Ravi?').waitFor();
    await page.getByText('Mumbai', { exact: true }).first().waitFor();
    const me = (await json(page, '/api/me')).user;
    assert.equal(me.profile.diet, 'jain');
    assert.deepEqual(me.profile.allergens, ['dairy']);
    await page.getByText(/Always applied: Jain · No dairy/).waitFor();
    pass('signup through the UI, profile saved, session restored after reload, location shown from profile');
    await page.context().close();
  }

  // TEST 2 + 3: discovery data and filter semantics
  {
    const page = await newPage();
    await page.goto(base);
    await page.locator('.category-tile').nth(7).waitFor();
    assert.equal(await page.locator('.category-tile').count(), 8);
    const names = await page.locator('.category-tile span').allTextContents();
    assert.deepEqual(names, ['Biryani', 'North Indian', 'South Indian', 'Chinese', 'Street Food', 'Healthy', 'Desserts', 'Seafood']);
    await page.locator('.restaurant-card img').first().waitFor();
    const src = await page.locator('.dish-card img').first().getAttribute('src');
    assert.match(src, /^\/images\/dishes\/[a-z-]+\.webp$/);
    const wait = page.waitForResponse((r) => r.url().includes('/api/discover') && r.url().includes('max_price=300'));
    await btn(page, 'Under ₹300').click();
    const priced = await (await wait).json();
    const wait2 = page.waitForResponse((r) => r.url().includes('/api/discover') && r.url().includes('max_eta_minutes=30') && r.url().includes('min_rating=4'));
    await btn(page, 'Within 30 min').click();
    await page.waitForTimeout(50);
    await btn(page, '4.0+ rating').click();
    const all = await (await wait2).json();
    for (const p of priced.picks) assert(p.dish.price < 300 && p.dish.veg_type === 'veg' && !p.dish.allergens.includes('peanut'), 'price/diet ' + p.dish.name);
    for (const p of all.picks) assert(p.dish.price < 300 && p.dish.eta_minutes <= 30, 'combined ' + p.dish.name);
    for (const r of all.restaurants) assert(r.rating >= 4 && (r.from_price === null || r.from_price < 300) && (r.eta_max === null || r.eta_max <= 30), 'restaurant ' + r.name);
    // Saved veg diet cannot be switched off from the chip
    const veg = page.getByRole('button', { name: /Veg only/ });
    assert.equal(await veg.getAttribute('aria-disabled'), 'true');
    await page.getByRole('button', { name: 'Biryani', exact: true }).click();
    await page.getByRole('heading', { name: 'Biryani near you' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Biryani', exact: true }).getAttribute('aria-pressed'), 'true');
    pass(`8 real categories, local dish photos, combined filters hold per dish (${all.picks.length} picks, ${all.restaurants.length} restaurants), saved diet locked`);
    await page.context().close();
  }

  // TEST 4 + 5: manual cart, then Genie edits the same cart
  {
    const page = await newPage();
    const card = await firstPick(page);
    const dishName = await card.locator('h3').innerText();
    await card.locator('.add-button').click();
    let c = await waitCart(page, (x) => x.items.length === 1, 'manual add');
    await card.locator('.quantity-control').waitFor();
    await card.getByRole('button', { name: `Add one ${dishName}` }).click();
    c = await waitCart(page, (x) => x.items[0]?.quantity === 2, 'increment');
    await card.getByRole('button', { name: `Remove one ${dishName}` }).click();
    c = await waitCart(page, (x) => x.items[0]?.quantity === 1, 'decrement');
    await page.getByRole('button', { name: /Open bag, 1 items/ }).waitFor();
    // Genie: "make it two" changes the real cart
    await btn(page, 'Ask Genie').click();
    await page.getByLabel('Message Genie').fill('make it two');
    await btn(page, 'Send').click();
    c = await waitCart(page, (x) => x.items[0]?.quantity === 2, 'genie make it two');
    await btn(page, 'Close Genie').click();
    await card.locator('.quantity-control span').getByText('2', { exact: true }).waitFor();
    await page.getByRole('button', { name: /Open bag, 2 items/ }).click();
    // Genie prepares a fresh review after its edit; the bag shows that review.
    await page.locator('.cart-panel .review').getByText(`2 × ${dishName}`).waitFor();
    assert.equal((await orders(page)).length, 0);
    pass(`manual add/increment/decrement, then Genie "make it two" updated homepage stepper, header and the bag review (${dishName})`);
    await btn(page, 'Not yet').click();
    await page.locator('.cart-panel .review').waitFor({ state: 'detached' });
    // remove
    await page.locator('.cart-panel').getByRole('button', { name: `Remove one ${dishName}` }).click();
    await waitCart(page, (x) => x.items[0]?.quantity === 1, 'drawer decrement');
    await page.locator('.cart-panel').getByRole('button', { name: `Remove ${dishName}` }).click();
    await waitCart(page, (x) => x.items.length === 0, 'remove');
    await page.getByText('Your next favourite goes here.').waitFor();
    pass('bag drawer decrement and remove use the server cart');
    await page.context().close();
  }

  // TEST 6: Genie adds, manual bag shows the same
  {
    const page = await newPage();
    await page.goto(base);
    await btn(page, 'Ask Genie').click();
    await page.getByLabel('Message Genie').fill('Show me options under 500');
    await btn(page, 'Send').click();
    const add = page.locator('.genie-drawer .offer-add').first();
    await add.waitFor();
    const offered = await page.locator('.genie-drawer .offer-copy strong').first().innerText();
    await add.click();
    const c = await waitCart(page, (x) => x.items.length === 1, 'genie add');
    assert.equal(c.items[0].name, offered.trim());
    await page.locator('.genie-drawer .review').waitFor();
    await btn(page, 'Close Genie').click();
    await page.getByRole('button', { name: /Open bag, 1 items/ }).click();
    await page.locator('.cart-panel .review').waitFor();
    assert.equal((await orders(page)).length, 0);
    pass(`Genie added "${offered.trim()}"; the bag drawer shows the same item and review, no order created`);
    await page.context().close();
  }

  // TEST 7: safety — backend rejects an allergen dish and the cart is unchanged
  {
    const page = await newPage();
    await page.goto(base);
    const menu = await json(page, '/api/restaurants/R001/menu');
    const unsafe = menu.dishes.find((d) => d.allergens.includes('peanut') || d.veg_type !== 'veg');
    const before = await cart(page);
    const r = await page.request.post(base + '/api/cart/items', { headers: { 'x-twiggy-client': 'web', origin: base }, data: { dish_id: unsafe.dish_id } });
    assert.equal(r.ok(), false);
    const err = (await r.json()).error.code;
    assert(['ALLERGEN_CONFLICT', 'DIET_CONFLICT'].includes(err));
    const after = await cart(page);
    assert.equal(after.version, before.version);
    await page.goto(base + '/restaurants/R001');
    const item = page.locator('.menu-item', { hasText: unsafe.name }).first();
    await item.getByRole('button', { name: `${unsafe.name} is not available for you` }).waitFor();
    pass(`unsafe ${unsafe.name} rejected by the server (${err}), cart version unchanged, menu shows it as unavailable`);
    await page.context().close();
  }

  // TEST 8 + 10 + 11: decline, approve once, stale approval, live tracking
  {
    const page = await newPage();
    const card = await firstPick(page);
    await card.locator('.add-button').click();
    await waitCart(page, (x) => x.items.length === 1, 'add');
    await page.getByRole('button', { name: /Open bag/ }).click();
    await btn(page, 'Review order').click();
    await page.locator('.cart-panel .review').waitFor();
    await btn(page, 'Not yet').click();
    await page.locator('.cart-panel .review').waitFor({ state: 'detached' });
    assert.equal((await orders(page)).length, 0);
    // stale: preview, change cart elsewhere, old approval is gone
    await btn(page, 'Review order').click();
    await page.locator('.cart-panel .review').waitFor();
    const line = (await cart(page)).items[0];
    const r = await page.request.post(base + '/api/cart/items', {
      headers: { 'x-twiggy-client': 'web', origin: base },
      data: { operation: 'set_quantity', line_id: line.line_id, quantity: 2 },
    });
    assert(r.ok());
    await page.locator('.cart-panel .review').waitFor({ state: 'detached', timeout: 20000 });
    const chat = await json(page, '/api/chat');
    assert.equal(chat.review, undefined);
    assert.equal((await orders(page)).length, 0);
    pass('declining a review creates no order; a cart change elsewhere invalidates the shown review');
    await btn(page, 'Review order').click();
    await page.locator('.cart-panel .review .primary').click();
    await page.locator('.placed-card').waitFor();
    const list = await orders(page);
    assert.equal(list.length, 1);
    pass('explicit confirm places exactly one order');
    await btn(page, 'Track order').click();
    await page.getByRole('list', { name: 'Order progress' }).waitFor();
    await page.locator('.timeline li:is(.done, .current)', { hasText: 'Accepted' }).waitFor({ timeout: 45000 });
    pass('order tracker shows the simulated lifecycle advancing live (Accepted reached)');
    await page.context().close();
  }

  // TEST 9: high-value order needs a second, distinct approval
  {
    const page = await newPage(1366, { profile: { budget: 10000 } });
    await page.goto(base);
    const d = (await json(page, '/api/discover')).picks.find((p) => p.dish.price >= 150);
    const qty = Math.ceil(2001 / d.dish.price);
    const r = await page.request.post(base + '/api/cart/items', { headers: { 'x-twiggy-client': 'web', origin: base }, data: { dish_id: d.dish.dish_id, quantity: qty } });
    assert(r.ok(), 'bulk add');
    await page.reload();
    await page.getByRole('button', { name: new RegExp(`Open bag, ${qty} items`) }).click();
    await btn(page, 'Review order').click();
    await page.locator('.cart-panel .review').waitFor();
    await page.locator('.cart-panel .review .primary').click();
    await page.locator('.cart-panel .review.extra').waitFor();
    await page.getByText(/No order has been placed yet/).waitFor();
    assert.equal((await orders(page)).length, 0);
    await page.locator('.cart-panel .review.extra .primary').click();
    await page.locator('.placed-card').waitFor();
    assert.equal((await orders(page)).length, 1);
    pass(`total above ₹2,000 (${qty} × ₹${d.dish.price}) needed a second distinct confirmation; one order placed`);
    await page.context().close();
  }

  // TEST 14: mobile approval flow at 390px
  {
    const page = await newPage(390);
    const card = await firstPick(page);
    await card.locator('.add-button').click();
    await waitCart(page, (x) => x.items.length === 1, 'mobile add');
    await page.getByRole('button', { name: /Open bag/ }).click();
    await btn(page, 'Review order').click();
    await page.locator('.cart-panel .review .primary').click();
    await page.locator('.placed-card').waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    pass('mobile 390px: add, review and approve without horizontal overflow');
    await page.context().close();
  }

  // Location, cancellation and reorder
  {
    const page = await newPage();
    const card = await firstPick(page);
    await card.locator('.add-button').click();
    await waitCart(page, (x) => x.items.length === 1, 'add');
    await page.getByRole('button', { name: /Change city/ }).click();
    await page.getByRole('menuitemradio', { name: 'Pune' }).click();
    const dialog = page.getByRole('dialog', { name: 'Deliver to Pune?' });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Keep Bengaluru' }).click();
    assert.equal((await json(page, '/api/me')).user.address.city, 'Bengaluru');
    pass('changing city with a non-empty bag asks first; keeping the city changes nothing');
    await page.getByRole('button', { name: /Open bag/ }).click();
    await btn(page, 'Review order').click();
    await page.locator('.cart-panel .review .primary').click();
    await page.locator('.placed-card').waitFor();
    await btn(page, 'Track order').click();
    await btn(page, 'Cancel order').click();
    await page.getByRole('dialog', { name: 'Cancel this order?' }).getByRole('button', { name: 'Cancel order' }).click();
    await page.getByRole('heading', { name: 'Order cancelled' }).waitFor();
    assert.equal((await orders(page))[0].status, 'CANCELLED');
    await btn(page, 'Order again').click();
    await page.locator('.cart-panel .cart-item').first().waitFor();
    assert.equal((await cart(page)).items.length, 1);
    pass('cancel from the tracker (with confirmation), then "Order again" re-adds at current prices');
    await page.getByRole('button', { name: 'Close bag' }).click();
    await page.goto(base);
    await page.getByRole('button', { name: /Change city/ }).click();
    await page.getByRole('menuitemradio', { name: 'Pune' }).click();
    await page.getByRole('dialog', { name: 'Deliver to Pune?' }).getByRole('button', { name: 'Switch to Pune' }).click();
    await page.getByRole('heading', { name: 'Restaurants near you' }).waitFor();
    await page.getByText(/open places? in Pune/).waitFor();
    pass('switching city updates the profile and reloads Pune restaurants');
    await page.context().close();
  }

  // Search: suggestions are grounded and never mutate the cart
  {
    const page = await newPage();
    await page.goto(base);
    const box = page.getByRole('combobox', { name: 'Search food and restaurants' });
    await box.fill('dosa');
    await page.getByRole('option').filter({ hasText: /Dosa/ }).first().waitFor();
    await page.getByRole('option', { name: /Ask Genie/ }).waitFor();
    await box.press('Escape');
    assert.equal((await cart(page)).items.length, 0);
    pass('search shows catalogue dish suggestions and an Ask Genie option without touching the bag');
    await page.context().close();
  }
} finally {
  await browser.close();
}
assert.deepEqual(errors, [], 'browser errors: ' + errors.join(' | '));
console.log(`\n${passed} checks passed, no browser errors`);
