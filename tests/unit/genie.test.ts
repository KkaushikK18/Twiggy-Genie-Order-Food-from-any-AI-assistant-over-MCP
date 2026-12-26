import { describe, expect, it, vi } from 'vitest';
import { parseBundle } from '../../apps/server/src/genie/bundle.js';
import { interpret, normalized, positive } from '../../apps/server/src/genie/language.js';
import { isDirectControlTurn } from '../../apps/server/src/genie/routes.js';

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
  it('keeps negative and mixed utterances out of approval while accepting unambiguous approvals', async () => {
    const isApproval = (text: string) => positive.test(normalized(text)) && !text.includes('?');
    for (const text of ['haan lekin ek aur', 'nahi abhi mat karo', 'yes but change it', 'yes, wait', 'not yet', 'no', 'yes?']) {
      expect(isApproval(text)).toBe(false);
    }
    for (const text of ['haan lekin ek aur', 'nahi abhi mat karo', 'yes but change it', 'not yet', 'no']) {
      expect((await parse(text)).action).toBe('reject');
    }
    for (const text of [
      'yes',
      'yes, place it',
      'yes confirm',
      'yes do it',
      'confirm it',
      'go ahead',
      'haan place kar do',
      'haan, confirm kar do',
      'Haa HAa kar do',
      'haan kar do',
      'ha kar do',
      'haa kardo',
      'haan order kar do',
      'हां हां कर दो',
      'हाँ कर दो',
    ]) {
      expect(isApproval(text)).toBe(true);
    }
    // Spoken questions, laughter or mixed/conditional Hinglish must still never approve.
    for (const text of ['ha ha', 'haa kar do?', 'haan kar do lekin kam teekha', 'haan haan abhi mat karna']) {
      expect(isApproval(text)).toBe(false);
    }
    // Conversational follow-ups like "Yes do that" stay on Gemini when no checkout review is open,
    // while still pausing checkout safely whenever a review is active.
    for (const text of ['Yes do that', 'Yes, relax the spicy filter', 'Confirm the price']) {
      expect(isDirectControlTurn({ text }, false)).toBe(false);
      expect(isDirectControlTurn({ text }, true)).toBe(true);
    }
    expect(isDirectControlTurn({ text: 'No, show me something milder' }, false)).toBe(false);
    expect(isDirectControlTurn({ text: 'No, show me something milder' }, true)).toBe(true);
    expect(isDirectControlTurn({ text: 'Confirm the price, not the order' }, false)).toBe(true);
    expect(await parse('Confirm the price, not the order')).toMatchObject({ action: 'reject' });
    expect((await parse('Yes do that')).action).not.toBe('reject');
  });
  it('separates ETA minutes from rupee ceilings', async () => {
    const i = await parse('Show me options within 30 minutes');
    expect(i.eta).toBe(30);
    expect(i.budget).toBeUndefined();
  });
  it('routes "cancel it" to order cancellation instead of clearing the cart', async () => {
    for (const phrase of ['cancel it', 'cancel that', 'cancel this']) {
      expect(await parse(phrase)).toEqual({ action: 'cancel' });
    }
  });
  it('keeps "confirm my order" out of direct approval while accepting "confirm" and "confirm it"', async () => {
    for (const phrase of ['confirm', 'confirm it']) {
      expect(positive.test(normalized(phrase))).toBe(true);
      expect(isDirectControlTurn({ text: phrase }, true)).toBe(true);
    }
    for (const phrase of ['confirm order', 'confirm my order', 'confirm the order', 'confirm this order']) {
      expect(positive.test(normalized(phrase))).toBe(false);
      // With a review open, routes safely to controller so checkout pauses instead of placing the order.
      expect(isDirectControlTurn({ text: phrase }, true)).toBe(true);
      expect(isDirectControlTurn({ text: phrase }, false)).toBe(false);
    }
    expect(positive.test(normalized('confirm my order?')) && !'confirm my order?'.includes('?')).toBe(false);
    expect(positive.test(normalized('confirm my order, but wait'))).toBe(false);
    expect(await parse('review my cart')).toEqual({ action: 'preview' });
    expect(await parse('preview my order')).toEqual({ action: 'preview' });
    expect(await parse('place my order')).toEqual({ action: 'preview' });
  });
});
