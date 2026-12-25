// Local rules-mode coverage for Genie, using a fresh simulated account.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
const base = process.argv[2] ?? 'http://localhost:3000';
const browser = await (process.argv[3] === 'webkit' ? webkit : chromium).launch();
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', hasTouch: true });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const signup = await page.request.post(base + '/api/auth/signup', {
    headers: { 'x-twiggy-client': 'web', origin: base },
    data: {
      email: crypto.randomUUID() + '@example.com',
      password: crypto.randomUUID(),
      name: 'Asha',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
    },
  });
  assert(signup.ok());
  const json = async (path) => (await page.request.get(base + '/api/' + path)).json();
  const input = page.getByLabel('Message Genie', { exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  async function layouts(stage, widths = [320, 390, 768, 960, 1024, 1366]) {
    for (const width of widths) {
      const height = width === 320 ? 568 : width < 600 ? 790 : 870;
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      if (process.env.GENIE_SHOTS && [320, 390, 1366].includes(width))
        await page.screenshot({ path: 'qa/phase-c/' + stage + '-' + width + '.png' });
      const issues = await page.evaluate(() => {
        const els = [
          document.documentElement,
          ...document.querySelectorAll('.feed,.compose,.composer,.workspace-cart,.genie-header,.review,.offer,.trace'),
        ];
        return els
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth]);
      });
      assert.deepEqual(issues, [], stage + ' overflow ' + width + ' ' + JSON.stringify(issues));
      const box = await input.boundingBox();
      assert(box && box.y + box.height <= height + 1 && box.y >= 0, stage + ' input out of view ' + width + ' ' + JSON.stringify(box));
    }
  }
  await page.goto(base + '/genie');
  await page.locator('.prompt-grid').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await layouts('welcome');
  await page.getByRole('button', { name: /Try Hinglish/ }).click();
  assert.match(await input.inputValue(), /meetha/);
  assert.equal((await json('chat')).history.length, 0);
  await input.fill('Show me options under 500');
  await input.press('Shift+Enter');
  assert((await input.inputValue()).includes('\n'));
  await input.press('Enter');
  const add = page.locator('.offer-add').first();
  await add.waitFor();
  await page.locator('.trace-details summary').first().click();
  await page.locator('.trace-step code').first().waitFor();
  await layouts('options');
  await add.click();
  await page.locator('.review').waitFor();
  assert.equal((await json('orders')).orders.length, 0);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForFunction(() => {
    const review = document.querySelector('.review');
    const feed = document.querySelector('.feed');
    return (
      review &&
      feed &&
      review.getBoundingClientRect().top >= feed.getBoundingClientRect().top - 1 &&
      review.getBoundingClientRect().top < feed.getBoundingClientRect().bottom
    );
  });
  await layouts('review');
  assert.equal(await page.locator('.desktop-bag .workspace-line').count(), 1);
  await page.setViewportSize({ width: 390, height: 790 });
  await page.locator('.bag-peek').click();
  await page.locator('.inline-bag .workspace-line').waitFor();
  await layouts('bag', [320, 390]);
  await page.locator('.bag-peek').click();
  await button('Not yet').click();
  await page.locator('.review').waitFor({ state: 'detached' });
  await page.locator('.workspace-chat .exchange').last().locator('.reply-body .rich-text p').waitFor();
  assert.equal((await json('orders')).orders.length, 0);
  await button('Back to browsing').click();
  await button('Ask Genie').click();
  await page.locator('.genie-drawer').waitFor();
  await layouts('drawer', [320, 390, 1366]);
  await input.fill('make it two');
  await button('Open full Genie workspace').click();
  await page.waitForURL(base + '/genie');
  assert.equal(await input.inputValue(), 'make it two');
  await button('New conversation').click();
  await button('Keep chatting').click();
  assert.equal(await input.inputValue(), 'make it two');
  await button('New conversation').click();
  await button('Start fresh').click();
  await page.locator('.prompt-grid').waitFor();
  assert.equal((await json('chat')).cart.item_count, 1);
  assert.equal(await input.inputValue(), '');
  // Exercise the second confirmation in chat itself, without placing an order.
  await page.goto('about:blank');
  await page.context().clearCookies();
  const headers = { 'x-twiggy-client': 'web', origin: base };
  const second = await page.request.post(base + '/api/auth/signup', {
    headers,
    data: {
      email: crypto.randomUUID() + '@example.com',
      password: crypto.randomUUID(),
      name: 'Ravi',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      budget: 10000,
    },
  });
  assert(second.ok());
  const { dish } = (await json('discover')).picks.find((p) => p.dish.price >= 150);
  const bulk = await page.request.post(base + '/api/cart/items', {
    headers,
    data: { dish_id: dish.dish_id, quantity: Math.ceil(2001 / dish.price) },
  });
  assert(bulk.ok());
  await page.goto(base + '/genie');
  await button('Review in chat').click();
  await page.getByText(/need to confirm twice/).waitFor();
  await page.locator('.review .primary').click();
  await page.getByRole('region', { name: 'Second confirmation' }).waitFor();
  assert.equal((await json('orders')).orders.length, 0);
  await layouts('second', [320, 390, 1366]);
  await button('Not yet').click();
  await page.locator('.review').waitFor({ state: 'detached' });
  await page
    .locator('.exchange')
    .last()
    .getByText(/no order placed/i)
    .waitFor();
  assert.equal((await json('orders')).orders.length, 0);
  // Render the persisted fallback state without consuming live Gemini quota.
  await page.route('**/api/chat', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.history.at(-1).mode = 'Local fallback';
    await route.fulfill({ response, json: data });
  });
  await page.reload();
  await page.locator('.fallback-note').waitFor();
  console.log('PASS second approval, refusal and simulated provider fallback notice');
  assert.deepEqual(errors, []);
  console.log('PASS Genie suggestions, multiline editing, tool trace, live bag, approval pause and drawer handoff');
} finally {
  await browser.close();
}
