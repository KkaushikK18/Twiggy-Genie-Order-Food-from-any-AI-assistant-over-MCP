// Visual QA: signs up a fresh simulated account and captures screenshots of the
// main surfaces at desktop and mobile widths. Writes to qa/screenshots (git-ignored).
//   node scripts/frontend-qa.mjs [baseUrl] [only]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const base = process.argv[2] ?? 'http://localhost:3000';
const only = process.argv[3];
const out = 'qa/screenshots';
mkdirSync(out, { recursive: true });
const errors = [];
const browser = await chromium.launch();

async function session(width, height = 900, profile = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`[${width}] pageerror ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${width}] console ${m.text()}`));
  const res = await page.request.post(base + '/api/auth/signup', {
    headers: { 'x-twiggy-client': 'web', origin: base },
    data: { email: crypto.randomUUID() + '@example.com', password: crypto.randomUUID(), name: 'Kaushik', diet: 'veg', city: 'Bengaluru', budget: 1000, allergens: ['peanut'], ...profile },
  });
  if (!res.ok()) throw new Error('signup ' + res.status());
  return page;
}
const shot = async (page, name, full = false) => {
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (overflow > 0) errors.push(`${name}: horizontal overflow ${overflow}px`);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: full });
  console.log('saved', name);
};
const want = (n) => !only || only.split(',').includes(n);

try {
  if (want('desktop')) {
    const p = await session(1440);
    await p.goto(base);
    await p.locator('.dish-card img').first().waitFor();
    await p.locator('.restaurant-card img').first().waitFor();
    await shot(p, 'desktop-home-top');
    await shot(p, 'desktop-home-full', true);
    await p.locator('.dish-card .add-button').first().click();
    await p.locator('.dish-card .quantity-control').first().waitFor();
    await p.getByRole('button', { name: /Open bag/ }).click();
    await p.locator('.cart-panel .cart-item').first().waitFor();
    await shot(p, 'desktop-cart');
    await p.getByRole('button', { name: 'Review order' }).click();
    await p.locator('.cart-panel .review').waitFor();
    await shot(p, 'desktop-checkout-preview');
    await p.getByRole('button', { name: 'Not yet' }).click();
    await p.locator('.cart-panel .review').waitFor({ state: 'detached' });
    await p.getByRole('button', { name: 'Close bag' }).click();
    await p.getByRole('button', { name: 'Ask Genie', exact: true }).click();
    await p.locator('.genie-drawer').waitFor();
    await shot(p, 'desktop-genie-drawer');
    await p.getByRole('button', { name: 'Close Genie' }).click();
    await p.locator('.restaurant-card a').first().click();
    await p.locator('.menu-item').first().waitFor();
    await p.locator('.restaurant-banner img').waitFor();
    await shot(p, 'desktop-restaurant');
    await p.locator('.menu-item .photo-button').first().click();
    await p.locator('.dish-modal').waitFor();
    await shot(p, 'desktop-dish-modal');
    await p.keyboard.press('Escape');
    await p.goto(base + '/genie');
    await p.locator('.workspace-chat').waitFor();
    await shot(p, 'desktop-genie-workspace');
    await p.getByRole('button', { name: 'Group order', exact: true }).click();
    await p.locator('.party').waitFor();
    await shot(p, 'desktop-group');
    await p.getByRole('button', { name: 'Close group' }).click();
    await p.getByRole('button', { name: 'Your account' }).click();
    await p.getByRole('menuitem', { name: /My profile/ }).click();
    await p.locator('.profile-panel').waitFor();
    await shot(p, 'desktop-profile');
    await p.context().close();
  }
  if (want('signedout')) {
    const c = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const p = await c.newPage();
    await p.goto(base);
    await p.locator('.signed-out').waitFor();
    await shot(p, 'desktop-signed-out');
    await p.getByRole('button', { name: 'Sign in' }).first().click();
    await p.getByRole('dialog', { name: 'Account' }).waitFor();
    await shot(p, 'desktop-login');
    await c.close();
  }
  if (want('mobile')) {
    for (const w of [390, 360]) {
      const p = await session(w, 844);
      await p.goto(base);
      await p.locator('.dish-card img').first().waitFor();
      await shot(p, `mobile-${w}-home`);
      if (w === 390) {
        await shot(p, 'mobile-390-home-full', true);
        await p.locator('.dish-card .add-button').first().click();
        await p.locator('.dish-card .quantity-control').first().waitFor();
        await p.getByRole('button', { name: /Open bag/ }).click();
        await p.locator('.cart-panel .cart-item').first().waitFor();
        await shot(p, 'mobile-390-cart');
        await p.getByRole('button', { name: 'Close bag' }).click();
        await p.getByRole('button', { name: 'Ask Genie for food help' }).click({ force: true });
        await p.locator('.genie-drawer').waitFor();
        await shot(p, 'mobile-390-genie');
      }
      await p.context().close();
    }
  }
  if (want('tablet')) {
    for (const w of [1280, 1024, 768]) {
      const p = await session(w, 900);
      await p.goto(base);
      await p.locator('.dish-card img').first().waitFor();
      await shot(p, `width-${w}-home`);
      await p.context().close();
    }
  }
} finally {
  await browser.close();
  console.log(errors.length ? 'ISSUES:\n' + errors.join('\n') : 'No console errors or overflow detected');
}
