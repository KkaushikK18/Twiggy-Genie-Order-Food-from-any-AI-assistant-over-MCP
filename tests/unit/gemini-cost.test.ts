import { expect, it } from 'vitest';
import { estimateGeminiCost } from '../../evals/src/gemini-cost.js';

it('estimates input, response and thinking tokens at the exact model rate', () => {
  expect(estimateGeminiCost({ model: 'gemini-3.1-flash-lite', input: 1000, output: 300, thoughts: 200 })).toBeCloseTo(
    0.001,
    12,
  );
  expect(estimateGeminiCost({ model: 'gemini-3.5-flash-lite', input: 1000, output: 300, thoughts: 200 })).toBeCloseTo(
    0.00155,
    12,
  );
  expect(estimateGeminiCost({ model: 'gpt-4.1-mini', input: 1000, output: 500, thoughts: 0 })).toBeCloseTo(
    0.0012,
    12,
  );
  expect(estimateGeminiCost({ model: 'gpt-4o-mini', input: 1000, output: 500, thoughts: 0 })).toBeCloseTo(
    0.00045,
    12,
  );
});

it('leaves unknown prices and missing token counts unpriced', () => {
  expect(estimateGeminiCost({ model: 'gemini-future', input: 1000, output: 1 })).toBeNull();
  expect(estimateGeminiCost({ model: 'gemini-3.1-flash-lite', input: 1000 })).toBeNull();
  expect(estimateGeminiCost({ model: 'gemini-3.1-flash-lite', input: 1000, output: -1 })).toBeNull();
});
