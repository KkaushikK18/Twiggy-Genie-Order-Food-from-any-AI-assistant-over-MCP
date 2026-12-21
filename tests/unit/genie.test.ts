import { describe, expect, it } from 'vitest';
import { interpret, normalized, positive } from '../../apps/server/src/genie/language.js';

describe('Genie language boundaries', () => {
  const parse = (s: string) => interpret(s, {}, () => {});
  it('recognizes Roman Hindi budget, dietary and allergy limits', async () => {
    expect(await parse('Bhai 300 ke andar kuch teekha veg dikhao, moongfali bilkul nahi')).toMatchObject({
      action: 'browse',
      budget: 300,
      diet: 'veg',
      minSpice: 3,
      exclusions: ['moongfali'],
      hinglish: true,
    });
    expect(await parse('do kar do')).toMatchObject({ action: 'quantity', quantity: 2 });
    expect(await parse('kam teekha wala')).toMatchObject({ action: 'swap', lessSpicy: true });
    expect(await parse('doosra wala')).toMatchObject({ action: 'add', index: 2 });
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
