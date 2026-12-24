import { describe, expect, it, vi } from 'vitest';
import { parseBundle } from '../../apps/server/src/genie/bundle.js';
import { interpret, normalized, positive } from '../../apps/server/src/genie/language.js';

describe('Genie language boundaries', () => {
  const parse = (s: string) => interpret(s, {}, () => {});
  it('distinguishes a leading Hinglish budget from dish quantities', () => {
    expect(parseBundle('Bhai 900 ke andar kuch teekha veg dikhao, moongfali bilkul nahi')).toBeUndefined();
    expect(parseBundle('Do masala dosa aur ek idli 900 ke andar mangwa do')).toMatchObject({
      lines: [{query: 'masala dosa', quantity: 2}, {query: 'idli', quantity: 1}],
      intent: {budget: 900, exclusive: false},
    });
  });
  it('bounds the model retry and retains the budget on timeout', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    try {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('GENIE_MODE', 'live');
      vi.stubEnv('GEMINI_API_KEY', 'test-only');
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error(), { name: 'TimeoutError' })));
      const emit = vi.fn();
      const intent = await interpret('show me dosa under 300', {}, emit);
      expect(timeout.mock.calls).toEqual([[8000], [4000]]);
      expect(emit).toHaveBeenCalledWith('model.fallback', expect.objectContaining({ reason: 'TimeoutError' }));
      expect(intent).toMatchObject({
        action: 'browse',
        budget: 300,
        exclusive: true,
      });
    } finally {
      timeout.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it('recognizes Roman Hindi budget, dietary and allergy limits', async () => {
    expect(await parse('Bhai 300 ke andar kuch teekha veg dikhao, moongfali bilkul nahi')).toMatchObject({
      action: 'browse',
      budget: 300,
      diet: 'veg',
      minSpice: 3,
      exclusions: ['moongfali'],
      hinglish: true,
    });
    expect(await parse('do kar do')).toMatchObject({
      action: 'quantity',
      quantity: 2,
    });
    expect(await parse('kam teekha wala')).toMatchObject({
      action: 'swap',
      lessSpicy: true,
    });
    expect(await parse('doosra wala')).toMatchObject({
      action: 'add',
      index: 2,
    });
  });
  it('handles Hinglish follow-ups and reviewed Hindi transcripts', async () => {
    expect(await parse('Pehle wala hi mangwa do.')).toMatchObject({ action: 'add', index: 1 });
    expect(await parse('Thoda kam teekha wala chahiye.')).toMatchObject({ action: 'swap', lessSpicy: true });
    expect(await parse('Nahi bhai, abhi order mat karna.')).toMatchObject({ action: 'reject' });
    expect(await parse('दो कर दो')).toMatchObject({ action: 'quantity', quantity: 2 });
    expect(positive.test(normalized('Haan, confirm kar do.'))).toBe(true);
    expect(positive.test(normalized('हाँ लेकिन अभी मत करना'))).toBe(false);
  });
  it('keeps negative and mixed utterances out of approval', async () => {
    for (const text of ['haan lekin ek aur', 'nahi abhi mat karo', 'yes but change it', 'not yet', 'no']) {
      expect(positive.test(normalized(text))).toBe(false);
      expect((await parse(text)).action).toBe('reject');
    }
  });
  it('separates ETA minutes from rupee ceilings', async () => {
    const i = await parse('Show me options within 30 minutes');
    expect(i.eta).toBe(30);
    expect(i.budget).toBeUndefined();
  });
});
