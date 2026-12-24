// Run against a built local server. Only simulated signup data, no orders.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:3000';
const engine = process.argv[3] === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
const page = await browser.newPage({ reducedMotion: 'reduce', hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.setDefaultTimeout(10000);
const button = (name) => page.getByRole('button', { name, exact: true });
const size = (width) => page.setViewportSize({ width, height: width <= 430 ? 740 : 900 });

async function layouts(member) {
  for (const width of [320, 360, 390, 430, 640, 760, 768, 1024, 1280, 1440]) {
    await size(width);
    await page.waitForFunction(w => innerWidth === w && matchMedia('(max-width: 760px)').matches === (w <= 760), width);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
    });
    const issues = await page.evaluate(() => {
      const bad = [];
      const heading = document.querySelector('.craving h1').getBoundingClientRect();
      const chef = document.querySelector('.chef').getBoundingClientRect();
      if (heading.right > chef.left && document.querySelector('.member') && innerWidth <= 760) bad.push('heading and chef overlap');
      for (const el of document.querySelectorAll(
        '.topbar-inner,.nav-actions,.hero-prompt,.hero-copy,.sample-card,.bottom-nav,.assurances,.try-row',
      )) {
        if (el.scrollWidth > el.clientWidth + 1) bad.push(el.className + el.scrollWidth + '/' + el.clientWidth);
      }
      if (document.documentElement.scrollWidth > innerWidth) bad.push('page');
      return bad;
    });
    assert.deepEqual(issues, [], 'Layout at ' + width + 'px: ' + issues.join(', '));
    assert.equal(await page.locator('.bottom-nav').isVisible(), member && width <= 760);
  }
  console.log('PASS ' + (member ? 'signed-in' : 'guest') + ' layout at ten widths');
}

try {
  let fail;
  const gate = new Promise((resolve) => {
    fail = resolve;
  });
  await page.route(
    '**/api/me',
    async (route) => {
      await gate;
      await route.fulfill({ status: 503, json: {} });
    },
    { times: 1 },
  );
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.locator('.boot-progress').waitFor();
  assert.equal(await page.locator('.visitor').count(), 0);
  fail();
  await button('Try again').click();
  await page.locator('.visitor').waitFor();
  console.log('PASS delayed session restore and retry');
  await layouts(false);
  await size(390);
  await button('Dessert').click();
  await page.getByText(/Rasmalai · ₹148/).waitFor();
  const prompt = page.getByLabel('Tell Genie what you want');
  assert.match(await prompt.inputValue(), /meetha/);
  const draft = 'Something vegetarian under ₹300 without peanuts';
  await prompt.fill(draft);
  await prompt.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Account' });
  await dialog.locator('[name=name]').fill('Asha');
  await dialog.locator('[name=email]').fill(crypto.randomUUID() + '@example.com');
  await dialog.locator('[name=password]').fill(crypto.randomUUID());
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByLabel('No known allergies').check();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('button', { name: 'Create account' }).click();
  const composer = page.getByLabel('Message Genie', { exact: true });
  await composer.waitFor();
  assert.equal(await composer.inputValue(), draft);
  assert.equal((await (await page.request.get(base + '/api/chat')).json()).history.length, 0);
  await button('Close Genie').click();
  console.log('PASS example selection and authentication restores an unsent draft');
  await page.locator('.member').waitFor();
  await layouts(true);
  await size(360);
  assert.equal(await prompt.inputValue(), '');
  await prompt.fill('Show vegetarian options under ₹300');
  await prompt.press('Enter');
  await page.locator('.genie-drawer .offer').first().waitFor();
  await button('Close Genie').click();
  await button('Search').tap();
  assert(await page.getByRole('combobox', { name: 'Search food and restaurants' }).evaluate((el) => document.activeElement === el));
  await page.keyboard.press('Tab');
  await button('Ask Genie').click();
  await composer.waitFor();
  await button('Close Genie').click();
  await button('Orders').tap();
  await page.waitForURL(base + '/orders');
  await button('Home').click();
  await page.waitForURL(base + '/');
  await button('Chat with live bag').click();
  await page.waitForURL(base + '/genie');
  await page.locator('.workspace-cart').waitFor({ state: 'attached' });
  await button('Back to browsing').click();
  await page.locator('.connect-strip').click();
  await page.getByRole('heading', { name: 'MCP connection' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS mobile navigation, workspace and assistant setup');
} finally {
  await browser.close();
}
