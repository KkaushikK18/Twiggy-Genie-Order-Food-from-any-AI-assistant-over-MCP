import { setTimeout as sleep } from 'node:timers/promises';
import { catalogueVersion, loadConfiguredDataset } from '@twiggy/dataset';

// Only retry a read-only probe. Never replay an order or mint tokens on retries.
const url = new URL('/readyz', process.argv[2] ?? 'http://127.0.0.1:3000');
if (url.username || url.password) throw new Error('Supply an origin without credentials');
const expected = catalogueVersion(loadConfiguredDataset());
const started = Date.now();
const remaining = () => 120_000 - (Date.now() - started);
let attempt = 0;
while (true) {
  const left = remaining();
  if (left <= 0) throw new Error('Readiness deadline exceeded after 120 seconds');
  attempt++;
  let status = 0;
  let body: { ok?: boolean; catalogue_version?: string } | null = null;
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(left, 10_000)),
    });
    status = response.status;
    if (status === 200) body = await response.json();
    else await response.body?.cancel();
  } catch {
    if (status === 200) throw new Error('Invalid readiness response');
  }
  if (status === 200) {
    if (body?.ok !== true || body.catalogue_version !== expected)
      throw new Error('Expected a ready database with catalogue ' + expected);
    console.log('Ready on attempt %d after %d ms (%s)', attempt, Date.now() - started, expected);
    break;
  }
  if (status && status < 500 && status !== 429 && status !== 408)
    throw new Error('Unexpected readiness HTTP status ' + status);
  console.warn('Readiness attempt %d failed (%s)', attempt, status || 'network or timeout');
  await sleep(Math.max(0, Math.min(remaining(), 3000)));
}
