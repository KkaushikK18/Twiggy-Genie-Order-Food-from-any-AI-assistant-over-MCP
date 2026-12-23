import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const base = process.argv[2] ?? 'http://localhost:3000';
const browsers = [];
const errors = [];
const credentials = new Map();
async function open(name, width) {
  const browser = await chromium.launch();
  browsers.push(browser);
  const page = await browser.newPage({ viewport: { width, height: 820 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const login = { email: crypto.randomUUID() + '@example.com', password: crypto.randomUUID() };
  credentials.set(page, login);
  const res = await page.request.post(base + '/api/auth/signup', {
    headers: { 'x-twiggy-client': 'web', origin: base },
    data: { ...login, name, diet: 'veg', city: 'Bengaluru', budget: 5000, allergens: ['peanut'] },
  });
  assert(res.ok(), 'signup ' + res.status());
  await page.goto(base);
  await btn(page, 'Group order').waitFor();
  return page;
}
const btn = (page, name) => page.getByRole('button', { name, exact: true });
const snap = async (p, name) => {
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.screenshot({ path: join(tmpdir(), 'twiggy-' + name + '.png') });
};
try {
  const h = await open('Host', 1366),
    g = await open('Guest', 360);
  await h.locator('.now button').waitFor();
  await snap(h, 'desktop');
  await snap(g, 'mobile');
  await btn(h, 'Group order').click();
  await btn(h, 'Start group').click();
  const link = await h.getByLabel('Invite link').inputValue();
  await g.goto('about:blank');
  await g.context().clearCookies();
  await g.goto(link);
  const login = g.getByRole('dialog', { name: 'Account' });
  await login.locator('[name=email]').fill(credentials.get(g).email);
  assert(!g.url().includes('join='));
  await login.locator('[name=password]').fill(credentials.get(g).password);
  await btn(login, 'Sign in').click();

  await btn(g, 'Join group').click();
  assert(!g.url().includes('join='));
  await h.getByText(/2 at the table/).waitFor();
  await g.locator('.partyMenu button').first().click();
  await g.locator('.guest .portion').waitFor();
  await h.locator('.guest .portion').waitFor();
  await snap(g, 'guest');
  await g.setViewportSize({ width: 768, height: 900 });
  await snap(g, 'tablet');
  await h.locator('.partyMenu button').first().click();
  await h.locator('.guest .portion').nth(1).waitFor();
  await snap(h, 'host');
  await btn(h, 'Lock for review').click();
  await g.getByText('Locked for review', { exact: true }).waitFor();
  await h.locator('.partyActions').getByRole('button', { name: /^Review / }).click();
  await h.locator('.review .primary').click();
  await g.locator('.partyTotal strong').getByText(/^(placed|accepted|preparing)$/i).waitFor();
  assert.equal((await (await g.request.get(base + '/api/orders')).json()).orders.length, 0);
  const orders = (await (await h.request.get(base + '/api/orders')).json()).orders;
  assert.equal(orders.length, 1);
  console.log('PASS two browsers, invite, SSE, checkout, guest status, mobile/tablet/desktop');
  await btn(g, 'Close group').click();
  // The Genie composer now lives in the Genie drawer.
  await btn(g, 'Ask Genie').click();
  // Synthetic device events exercise the browser controls without collecting audio.
  await g.evaluate(() => {
    window.spoken = [];
    Object.defineProperty(window, 'SpeechRecognition', {
      value: class {
        start() {
          window.lastMic = this;
        }
        stop() {
          this.onend();
        }
        abort() {
          this.onend();
        }
      },
    });
    window.speechSynthesis.speak = (u) => window.spoken.push(u.text);
  });
  await g.getByLabel('Speech language').selectOption('hi-IN');
  await btn(g, 'Voice input').click();
  assert.equal(await g.evaluate(() => window.lastMic.lang), 'hi-IN');
  await btn(g, 'Cancel').click();
  await btn(g, 'Voice input').click();
  await g.evaluate(() => {
    window.lastMic.onresult({ results: [[{ transcript: 'yes' }]] });
    window.lastMic.stop();
  });
  const input = g.getByRole('textbox', { name: 'Message Genie' });
  await g.waitForFunction(() => document.querySelector('[aria-label="Message Genie"]').value === 'yes');
  assert.equal((await (await g.request.get(base + '/api/chat')).json()).history.length, 0);
  await input.fill('What should I eat now?');
  await btn(g, 'Read aloud').click();
  await btn(g, 'Send').click();
  await g.waitForFunction(() => window.spoken.length === 1);
  await btn(g, 'Mute').click();
  assert.equal((await (await g.request.get(base + '/api/chat')).json()).history.length, 1);
  console.log('PASS voice controls with synthetic transcript and speech output, contextual suggestions');
  assert.deepEqual(errors, []);
} finally {
  await Promise.all(browsers.map((b) => b.close()));
}
