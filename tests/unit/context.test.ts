import { describe, it, expect, vi, afterEach } from 'vitest';
import { describe as context, preferred, mealContext } from '../../apps/server/src/genie/context.js';
const hour = (h: number) => new Date(Date.UTC(2026, 11, 21, h - 5, -30));
afterEach(() => vi.unstubAllGlobals());
describe('time and city recommendations', () => {
  it.each([
    [5, 'Late night'],
    [6, 'Breakfast'],
    [11, 'Lunch'],
    [15, 'Snack time'],
    [18, 'Dinner'],
    [22, 'Late night'],
  ] as const)('uses IST at %i', (h, label) => {
    expect(context(hour(h), null).label).toBe(label);
  });
  it('ranks only reviewed categories for weather', () => {
    expect(preferred('Samosa', context(hour(18), { temperature: 25, rain: true }).match)).toBe(true);
    expect(preferred('Lassi', context(hour(13), { temperature: 36, rain: false }).match)).toBe(true);
    expect(preferred('Spinach soup', context(hour(13), { temperature: 15, rain: false }).match)).toBe(true);
    expect(preferred('Aloo Tikki Chaat', 'Snack time')).toBe(true);
    expect(preferred('Veg Momos', 'Snack time')).toBe(true);
    expect(preferred('Veg Dum Biryani', 'Snack time')).toBe(false);
  });
  it('caches by city and never sends a street', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ current: { temperature_2m: 25, precipitation: 4 } }) });
    vi.stubGlobal('fetch', fetcher);
    expect((await mealContext('Delhi', hour(9))).label).toContain('Rain');
    await mealContext('Delhi', hour(10));
    await mealContext('123 Example Street', hour(11));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toContain('latitude=28.6139');
  });
  it('identifies an hourly fallback forecast when current conditions fail', async () => {
    const data = {
      instant: { details: { air_temperature: 22 } },
      next_1_hours: { details: { precipitation_amount: 2 } },
    };
    const timeseries = [{ time: new Date(Date.now() - 5000).toISOString(), data }];
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(Error('down'))
        .mockResolvedValue(Response.json({ properties: { timeseries } })),
    );
    expect(await mealContext('Mumbai', hour(16))).toMatchObject({
      match: 'hot snacks',
      weather: { forecast: true, temperature: 22 },
    });
  });
  it('omits weather when the provider fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await mealContext('Pune', hour(16))).toMatchObject({ weather: null, label: 'Snack time' });
  });
});
