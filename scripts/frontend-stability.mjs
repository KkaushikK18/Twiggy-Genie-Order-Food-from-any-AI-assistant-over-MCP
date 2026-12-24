import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch(),
  page = await browser.newPage({ viewport: { width: 1366, height: 860 } }),
  base = process.argv[2] ?? 'http://localhost:3000',
  headers = { 'x-twiggy-client': 'web', origin: base };
page.setDefaultTimeout(15000);
const post = (p, data) => page.request.post(base + '/api/' + p, { headers, data }),
  get = async (p) => (await page.request.get(base + '/api/' + p)).json();
try {
  const creds = { email: crypto.randomUUID() + '@example.test', password: crypto.randomUUID() };
  const s = await post('auth/signup', { name: 'Riya', ...creds, city: 'Bengaluru', diet: 'veg', budget: 5000 });
  assert.equal(s.status(), 201);
  await page.goto(base);
  const add = page.locator('.genie-picks .add-button').first();
  await add.waitFor();

  async function turn(text, patch = {}) {
    const { revision, cart } = await get('chat');
    const response = await post('chat', {
      id: crypto.randomUUID(),
      revision,
      cartId: cart.cart_id,
      cartVersion: cart.version,
      text,
      ...patch,
    });
    assert.equal(response.status(), 200);
    return get('chat');
  }
  const offers = await get('discover');
  const visible = offers.picks
    .slice(0, 4)
    .map(({ dish }) => ({ dish_id: dish.dish_id, restaurant_id: dish.restaurant_id }));
  const result = await turn('Compare these dishes', { visible });
  assert.ok(result.history.at(-1).options?.length);
  assert.ok(result.history.at(-1).options?.every((d) => visible.some((v) => v.dish_id === d.dish_id)));
  const rejected = await turn('Add the first dish shown here', { visible: [{ ...visible[0], restaurant_id: 'R999' }] });
  assert.equal(rejected.cart.item_count, 0);
  const chosen = await turn('Add the second dish shown here', { visible });
  assert.equal(chosen.cart.items[0].dish_id, visible[1].dish_id);
  const paused = await turn('Haan lekin abhi order mat karna');
  assert.equal(paused.review, undefined);
  assert.equal((await get('orders')).orders.length, 0);
  assert.ok((await post('cart/items', { operation: 'clear' })).ok());
  console.log('PASS screen references, menu revalidation and Hinglish refusal');
  const prefs = await turn('Bhai 900 ke andar kuch teekha veg dikhao, moongfali bilkul nahi');
  const selected = prefs.history.at(-1).options[1];
  const switched = await turn('Pehla wala nahi, doosra wala');
  assert.equal(switched.cart.items[0].dish_id, selected.dish_id);
  const doubled = await turn('Do kar do but total 900 se upar nahi jaana chahiye');
  assert.equal(doubled.cart.item_count, 2);
  assert.equal(doubled.cart.constraints.max_total, 900);
  assert.ok(doubled.cart.constraints.exclude_allergens.includes('peanut'));
  const info = await turn('Pehle total dikha');
  assert.ok(info.history.at(-1).answer.includes('₹' + doubled.cart.total));
  assert.equal(info.review, undefined);
  assert.equal((await get('orders')).orders.length, 0);
  assert.ok((await post('cart/items', { operation: 'clear' })).ok());
  console.log('PASS Hinglish correction, quantity, capped total, allergen memory and read-only bill');
  await page.reload();
  await add.waitFor();
  const first = page.locator('.genie-picks article').first();
  const original = await first.getAttribute('data-venue');
  await first.locator('.add-button').click();
  const inc = first.locator('.quantity-control button').last();
  await inc.waitFor();
  await page.route('**/api/cart/items', async (r) => {
    await new Promise((f) => setTimeout(f, 320));
    await r.continue();
  });
  await inc.dblclick();
  await first.locator('.quantity-control span').getByText('3', { exact: true }).waitFor();
  await page.unroute('**/api/cart/items');
  assert.equal((await get('cart')).cart.item_count, 3);
  console.log('PASS rapid increment under delayed writes');
  const second = page.locator('.genie-picks article:not([data-venue="' + original + '"])').first();
  const next = await second.getAttribute('data-venue');
  await second.locator('.add-button').click();
  await page.locator('.confirm-modal').waitFor();
  const replacement = offers.picks.find((p) => ![original, next].includes(p.dish.restaurant_id));
  assert.ok((await post('cart/items', { dish_id: replacement.dish.dish_id, replace_cart: true })).ok());
  await page.locator('.cart-button').first().getByText('1 ·', { exact: false }).waitFor();
  await page.locator('.confirm-modal .danger-button').click();
  await page
    .getByText(/bag changed/i)
    .first()
    .waitFor();
  assert.equal((await get('cart')).cart.restaurant.restaurant_id, replacement.dish.restaurant_id);
  console.log('PASS stale replacement consent cannot discard a newer bag');
  const preview = await turn('preview');
  assert.ok(preview.review);
  await post('auth/logout', {});
  await page.reload();
  await page.locator('.guest-home').waitFor();
  await page.locator('.search-box input').first().fill('yes');
  await page.locator('.result-main').first().click();
  await page.getByText('Already registered? Sign in').click();
  await page.locator('input[name=email]').fill(creds.email);
  await page.locator('input[name=password]').fill(creds.password);
  await page.locator('input[name=password]').press('Enter');
  await page.getByLabel('Message Genie', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Message Genie', { exact: true }).inputValue(), 'yes');
  assert.equal((await get('chat')).review, undefined);
  assert.equal((await get('chat')).revision, preview.revision);
  await turn('yes');
  assert.equal((await get('orders')).orders.length, 0);
  console.log('PASS login restores only a draft and old approval is unusable');
  await page.reload();
  await add.waitFor();
  await page.route('**/api/discover*', (r) => r.abort());
  await page.getByText('Within 30 min', { exact: true }).first().click();
  await page.getByText('Something went wrong').waitFor();
  assert.equal(await page.locator('.genie-picks article').count(), 0);
  await page.unroute('**/api/discover*');
  console.log('PASS failed filters clear old picks');
  const host = await browser.newPage();
  const hostPost = (p, data) => host.request.post(base + '/api/' + p, { headers, data });
  assert.ok(
    (
      await hostPost('auth/signup', {
        name: 'Host',
        email: crypto.randomUUID() + '@example.test',
        password: crypto.randomUUID(),
        city: 'Bengaluru',
        diet: 'veg',
        budget: 5000,
      })
    ).ok(),
  );
  const { invite } = await (await hostPost('group', { action: 'create' })).json();
  assert.ok((await post('group', { action: 'join', token: invite })).ok());
  await page.reload();
  await page.locator('.cart-button').first().getByText('1 ·', { exact: false }).waitFor();
  await page.locator('.cart-button').first().click();
  await page.locator('.cart-item .quantity-control').waitFor();
  await page.getByText('Clear bag').waitFor();
  console.log('PASS guest keeps personal bag controls');
  const group = async () => (await get('group')).group;
  const item = async (fn, quantity) => {
    const { id, version } = await group();
    assert.ok(
      (await fn('group', { action: 'item', id, version, item: { dish_id: visible[0].dish_id, quantity } })).ok(),
    );
  };
  await item(post, 1);
  await item(hostPost, 2);
  await host.goto(base);
  await host.locator('.cart-button').first().getByText('3 ·', { exact: false }).waitFor();
  await host.locator('.cart-button').first().click();
  await host.locator('.cart-item .quantity-control button').last().click();
  await host.locator('.cart-button').first().getByText('4 ·', { exact: false }).waitFor();
  const shared = await group();
  assert.equal(shared.items.find((i) => i.alias === shared.people.find((p) => p.host).alias).quantity, 3);
  console.log('PASS duplicate dishes retain group ownership');
} finally {
  await browser.close();
}
