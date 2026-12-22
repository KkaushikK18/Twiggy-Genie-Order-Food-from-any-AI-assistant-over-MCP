// Microphone check with a fake capture device that plays a spoken clip.
//   node scripts/mic-check.mjs [baseUrl] [chromium|chrome|msedge]
// Needs a server WITHOUT GENIE_MODE=rules and with GEMINI_API_KEY for the
// cloud-dictation part. Creates one simulated account. Uses a little Gemini quota.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:3000';
const channel = process.argv[3] && process.argv[3] !== 'chromium' ? process.argv[3] : undefined;
const wav = resolve('qa/mic-test.wav');
if (!existsSync(wav)) {
  mkdirSync('qa', { recursive: true });
  // Windows text-to-speech produces the spoken test clip.
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); $s.SetOutputToWaveFile('${wav}', $f); $s.Speak('Show me spicy vegetarian food under three hundred rupees, no peanuts.'); $s.Dispose()`,
  ]);
}

const browser = await chromium.launch({
  channel,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}%noloop`],
});
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, reducedMotion: 'reduce', permissions: ['microphone'] });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const r = await page.request.post(base + '/api/auth/signup', {
    headers: { 'x-twiggy-client': 'web', origin: base },
    data: { email: crypto.randomUUID() + '@example.com', password: crypto.randomUUID(), name: 'Mic', diet: 'veg', city: 'Bengaluru', budget: 1000, allergens: [] },
  });
  assert(r.ok(), 'signup ' + r.status());
  const ctx = await (await page.request.get(base + '/api/context')).json();
  assert(ctx.dictation, 'server reports cloud dictation disabled (GENIE_MODE=rules or no GEMINI_API_KEY)');
  await page.goto(base);
  await page.getByRole('button', { name: 'Ask Genie', exact: true }).click();
  const input = page.getByLabel('Message Genie');

  // 1. Browser speech recognition: either a transcript arrives, or the user gets a clear message and a fallback.
  await page.getByRole('button', { name: 'Voice input' }).click();
  await page.locator('.listening-bar').waitFor();
  await page.locator('.listening-bar').waitFor({ state: 'detached', timeout: 20000 });
  const draft = await input.inputValue();
  const alert = await page.locator('.composer-alert').textContent().catch(() => '');
  assert(draft || alert, 'browser recognition ended silently');
  console.log(`PASS browser recognition ${draft ? 'filled the draft: "' + draft + '"' : 'ended with a clear message: ' + alert}`);
  assert.equal((await (await page.request.get(base + '/api/chat')).json()).history.length, 0, 'voice must never send automatically');

  // 2. Gemini dictation with consent: records the fake microphone, uploads, fills the editable draft.
  await input.fill('');
  if (!(await page.getByRole('button', { name: 'Gemini dictation' }).isVisible())) {
    console.log('SKIP Gemini dictation (browser recognition succeeded, fallback not offered)');
  } else {
    await page.getByRole('button', { name: 'Gemini dictation' }).click();
    await page.getByRole('dialog', { name: 'Use Gemini dictation?' }).getByRole('button', { name: 'Record' }).click();
    await page.locator('.listening-bar').waitFor();
    await page.waitForTimeout(7500);
    await page.getByRole('button', { name: 'Stop listening' }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Message Genie"]').value.length > 0, null, { timeout: 25000 });
    const text = await input.inputValue();
    assert.match(text, /spicy/i);
    assert.match(text, /(?:no|without)\s+peanuts?/i);
    console.log(`PASS Gemini dictation filled the draft: "${text}"`);
    assert.equal((await (await page.request.get(base + '/api/chat')).json()).history.length, 0, 'voice must never send automatically');
  }
  console.log('PASS nothing was sent to Genie without an explicit Send');
} finally {
  await browser.close();
}
