// Phase E browser check: order success, live tracking, history, reordering,
// moment picks, group progress and the MCP connection centre.
// Needs a rules-mode server with a fast simulator, for example:
//   SIMULATOR_OFFSETS_SECONDS=4,8,12,16 SIMULATOR_TICK_MS=500 GENIE_MODE=rules npm start
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.argv[2] ?? 'http://localhost:3000';
const headers = { origin: base, 'x-twiggy-client': 'web' };
const browser = await chromium.launch();
const errors = [];

async function account(name, extra = {}) {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1366, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  const r = await page.request.post(base + '/api/auth/signup', {
    headers,
    data: { email: crypto.randomUUID() + '@example.com', password: crypto.randomUUID(), name, city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1500, ...extra },
  });
  assert(r.ok(), 'signup ' + r.status());
  return page;
}
const get = async (page, path) => (await page.request.get(base + '/api/' + path)).json();
const post = (page, path, data) => page.request.post(base + '/api/' + path, { headers, data });
const btn = (scope, name) => scope.getByRole('button', { name, exact: true });
async function noOverflow(page, stage) {
  for (const width of [1366, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width < 400 ? 760 : 900 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert(wide <= 1, `${stage} overflows by ${wide}px at ${width}`);
  }
  await page.setViewportSize({ width: 1366, height: 900 });
}
async function placeFromBag(page) {
  await page.getByRole('button', { name: /Open bag/ }).first().click();
  await btn(page, 'Review order').click();
  await page.locator('.cart-panel .review .primary').click();
  await page.locator('.placed-card').waitFor();
}

try {
  const page = await account('Meera');
  const { picks } = await get(page, 'discover');
  const pick = picks.find((p) => p.dish.price < 600);
  assert(pick, 'an affordable pick');
  assert((await post(page, 'cart/items', { dish_id: pick.dish.dish_id, quantity: 2 })).ok());
  await page.goto(base);

  // Order success and live tracking
  await placeFromBag(page);
  await page.getByText(pick.restaurant.name + ' · ', { exact: false }).first().waitFor();
  await btn(page, 'Track order').click();
  await page.locator('.order-success').waitFor();
  await page.locator('.live-pill').waitFor();
  const bar = page.getByRole('progressbar', { name: 'Delivery progress' });
  const first = Number(await bar.getAttribute('aria-valuenow'));
  assert(first >= 0 && first < 100, 'progress starts below 100');
  await page.locator('.order-line').first().waitFor();
  assert.equal(await page.locator('.order-line').count(), 1);
  await noOverflow(page, 'tracker');
  await page
    .getByRole('heading', { name: 'Delivered. Enjoy!' })
    .waitFor({ timeout: 40000 })
    .catch(async (e) => {
      const [o] = (await get(page, 'orders')).orders;
      const shown = await page.locator('#track-heading').innerText().catch(() => '(none)');
      throw new Error(`Order not delivered in time: server ${o?.status}, page "${shown}". ${e.message}`);
    });
  assert.equal(await bar.getAttribute('aria-valuenow'), '100');
  await page.locator('.arrival.done').waitFor();
  assert.equal(await page.locator('.live-pill').count(), 0, 'no live badge once delivered');
  assert.equal(await page.locator('.timeline li.done').count(), 5);
  console.log('PASS order success banner, live badge, progress and delivered state');

  // History: stats, filters, reorder with and without replacing the bag
  await page.goto(base + '/orders');
  await page.getByRole('heading', { name: 'Past orders' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'In progress' }).count(), 0);
  assert.match(await page.locator('.order-stats').innerText(), /Delivered\s*1/i);
  await btn(page, 'Cancelled · 0').click();
  await page.getByText('No cancelled orders.').waitFor();
  await btn(page, 'All · 1').click();
  const other = picks.find((p) => p.restaurant.restaurant_id !== pick.restaurant.restaurant_id);
  assert(other, 'a second restaurant');
  assert((await post(page, 'cart/items', { dish_id: other.dish.dish_id, quantity: 1 })).ok());
  await page.reload();
  await page.getByRole('button', { name: 'Order again from ' + pick.restaurant.name }).click();
  await page.getByRole('dialog', { name: 'Replace your bag?' }).getByRole('button', { name: 'Keep my bag' }).click();
  let cart = (await get(page, 'cart')).cart;
  assert.equal(cart.restaurant.restaurant_id, other.restaurant.restaurant_id, 'kept bag untouched');
  await page.getByRole('button', { name: 'Order again from ' + pick.restaurant.name }).click();
  await page.getByRole('dialog', { name: 'Replace your bag?' }).getByRole('button', { name: 'Replace bag' }).click();
  await page.locator('.cart-panel .cart-item').first().waitFor();
  cart = (await get(page, 'cart')).cart;
  assert.equal(cart.restaurant.restaurant_id, pick.restaurant.restaurant_id);
  assert.deepEqual(
    cart.items.map((l) => [l.dish_id, l.quantity]),
    [[pick.dish.dish_id, 2]],
  );
  assert.equal((await get(page, 'orders')).orders.length, 1, 'reordering never places an order');
  await btn(page, 'Close bag').click();
  await noOverflow(page, 'history');
  console.log('PASS order history stats, filters, and reorder that asks before replacing a bag');

  // Home: moment bar and order-again rail, which respects the memory switch
  await page.goto(base);
  await page.locator('.moment-bar').waitFor();
  await page.getByRole('heading', { name: 'Order again' }).waitFor();
  await page.getByRole('button', { name: 'Order again from ' + pick.restaurant.name }).waitFor();
  await noOverflow(page, 'home');
  const off = await page.request.patch(base + '/api/chat/memory', { headers, data: { enabled: false } });
  assert(off.ok());
  await page.reload();
  await page.locator('.moment-bar').waitFor();
  await page.getByRole('heading', { name: 'Handpicked by Genie' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Order again' }).count(), 0, 'rail hidden when memory is off');
  console.log('PASS moment bar and order-again rail (hidden when memory is off)');

  // MCP connection centre
  await page.getByRole('button', { name: 'Your account' }).click();
  await page.getByRole('menuitem', { name: 'MCP connection' }).click();
  await page.waitForURL(base + '/connect');
  await page.getByRole('heading', { name: 'Order from your own AI assistant' }).waitFor();
  await page.getByText('No active tokens yet.').waitFor();
  assert.match(await page.locator('.client-panel pre').innerText(), /inspector/);
  await page.getByLabel('Name (optional)').fill('Phase E check');
  await btn(page, 'Create token').click();
  const token = await page.getByLabel('New MCP token').inputValue();
  assert.match(token, /^twg_/);
  await page.getByRole('tab', { name: 'MCP Inspector' }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Cursor' }).getAttribute('aria-selected'), 'true');
  assert((await page.locator('.client-panel pre').innerText()).includes(token), 'snippet carries the fresh token');
  await btn(page, 'Copy Cursor setup').click();
  assert((await page.evaluate(() => navigator.clipboard.readText())).includes('"Authorization": "Bearer ' + token + '"'));
  await btn(page, 'Test connection').click();
  await page.locator('.token-check .note.ok').getByText(/8 tools available/).waitFor();
  await page.getByText(/Phase E check/).waitFor();
  await noOverflow(page, 'connect');
  await btn(page, 'Revoke Phase E check').click();
  await page.getByRole('dialog', { name: 'Revoke this token?' }).getByRole('button', { name: 'Revoke' }).click();
  await page.getByText('No active tokens yet.').waitFor();
  assert.equal(await page.getByLabel('New MCP token').count(), 0, 'revoked secret is no longer shown');
  const dead = await fetch(base + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(dead.status, 401, 'revoked token is refused by /mcp');
  console.log('PASS connection centre: token once, live test, client snippets, keyboard tabs, revoke');
  await page.context().close();

  // Group: progress steps and a host-only tracker link after checkout
  const host = await account('Kabir');
  await host.goto(base);
  await btn(host, 'Group order').first().click();
  await btn(host, 'Start group').click();
  await host.getByLabel('Invite link').waitFor();
  await host.locator('.party-steps li[aria-current="step"]', { hasText: 'Invite friends' }).waitFor();
  await host.locator('.partyMenu button').first().click();
  await host.locator('.guest .portion').waitFor();
  await host.locator('.party-steps li[aria-current="step"]', { hasText: 'Add dishes' }).waitFor();
  await btn(host, 'Lock for review').click();
  await host.locator('.party-steps li[aria-current="step"]', { hasText: 'Host reviews' }).waitFor();
  await host.locator('.partyActions').getByRole('button', { name: /^Review / }).click();
  await host.locator('.review .primary').click();
  await host.locator('.placed-card').waitFor();
  await btn(host, 'Close bag').click();
  await btn(host, 'Group order').first().click();
  await host.locator('.party-placed').waitFor();
  const group = (await get(host, 'group')).group;
  assert.match(group.order_id, /^ord_/);
  await btn(host, 'Track group order').click();
  await host.waitForURL(base + '/orders/' + group.order_id);
  await host.getByRole('list', { name: 'Order progress' }).waitFor();
  console.log('PASS group progress steps and host tracker link');
  await host.context().close();

  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
