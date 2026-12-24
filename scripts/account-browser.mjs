// Local signup, review and profile tests. Uses simulated identities.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
const base = process.argv[2] ?? 'http://localhost:3000';
const browser = await (process.argv[3] === 'webkit' ? webkit : chromium).launch();
try {
  for (const width of [320, 390, 1366]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 320 ? 568 : 800 },
      reducedMotion: 'reduce',
      hasTouch: width < 500,
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(base);
    const btn = (name) => page.getByRole('button', { name, exact: true }).first();
    await btn('Create account').click();
    const dialog = page.getByRole('dialog', { name: 'Account' });
    const input = (name) => dialog.locator('[name=' + name + ']');
    const next = () => btn('Continue').click();
    async function check(stage) {
      await dialog.waitFor();
      assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), stage + ' overflow');
      if (process.env.ACCOUNT_SHOTS) await dialog.screenshot({ path: 'qa/phase-b/' + width + '-' + stage + '.png' });
    }
    await check('account');
    await btn('Already registered? Sign in').click();
    await input('email').fill(crypto.randomUUID() + '@example.com');
    await input('password').fill(crypto.randomUUID());
    await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    await btn('New here? Create an account').click();
    assert.equal(await input('password').inputValue(), '');
    await next();
    await dialog.getByRole('alert').waitFor();
    await dialog.locator('input[name=name]:focus').waitFor();
    await input('name').fill('Diya');
    await input('email').fill(crypto.randomUUID() + '@example.com');
    await input('password').fill('short');
    await next();
    await dialog.getByText(/at least 8/i).waitFor();
    await input('password').fill(crypto.randomUUID());
    await btn('Show password').click();
    assert.equal(await input('password').getAttribute('type'), 'text');
    await next();
    await input('city').selectOption('Pune');
    await input('address_line').fill('12 Park Road');
    await check('delivery');
    await next();
    await check('food');
    await next();
    await dialog.getByRole('alert').waitFor();
    await dialog.getByLabel('No known allergies').check();
    await dialog.getByLabel('Peanut').check();
    assert.equal(await dialog.getByLabel('No known allergies').isChecked(), false);
    await input('other_allergens').fill('mustard');
    await input('budget').fill('0');
    await next();
    await dialog.getByRole('alert').waitFor();
    await dialog.getByRole('button', { name: '₹800' }).click();
    await next();
    await check('review');
    assert(
      await dialog.locator('.review-line button').evaluateAll((nodes) => nodes.every((el) => el.clientHeight <= 48)),
      'Review actions wrap',
    );
    await btn('Edit Delivery').click();
    assert.equal(await input('address_line').inputValue(), '12 Park Road');
    await btn('Back').click();
    assert.equal(await input('password').getAttribute('type'), 'password');
    await next();
    await next();
    await next();
    await dialog.getByText('Avoid Peanut, mustard').waitFor();
    const create = dialog.getByRole('button', { name: 'Create account', exact: true });
    await page.route('**/api/auth/signup', (route) => route.fulfill({ status: 503, json: { error: { message: 'Please retry' } } }), {
      times: 1,
    });
    await create.click();
    await dialog.getByText('Please retry').waitFor();
    await create.click();
    await dialog.waitFor({ state: 'hidden' });
    const me = async () => (await (await page.request.get(base + '/api/me')).json()).user;
    const user = await me();
    assert.equal(user.address.city, 'Pune');
    assert.equal(user.profile.budget, 800);
    assert(user.profile.allergens.includes('peanut'));
    assert(user.profile.allergens.some((a) => a.includes('mustard')));
    await btn('Your account').click();
    await page.getByRole('menuitem', { name: /My profile/ }).click();
    const profile = page.locator('.profile-panel');
    await profile.getByLabel('Jain').check();
    assert(await profile.evaluate((el) => el.scrollWidth <= el.clientWidth), 'Profile overflow');
    await profile.getByRole('button', { name: 'No limit' }).click();
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/me/profile'));
    await btn('Save preferences').click();
    assert((await saved).ok());
    const updated = await me();
    assert.equal(updated.profile.diet, 'jain');
    assert.equal(updated.profile.budget, null);
    assert.deepEqual(updated.profile.allergens, user.profile.allergens);
    const memory = profile.getByLabel(/Remember my usual/);
    const was = await memory.isChecked();
    const changed = page.waitForResponse((r) => r.url().endsWith('/api/chat/memory'));
    await memory.click();
    // Turning memory off forgets earlier orders, so it asks first.
    if (was) await btn('Turn off and forget').click();
    assert((await changed).ok());
    assert.equal((await (await page.request.get(base + '/api/chat')).json()).memory, !was);
    assert.deepEqual(errors, []);
    await page.context().close();
    console.log('PASS account at ' + width);
  }
} finally {
  await browser.close();
}
