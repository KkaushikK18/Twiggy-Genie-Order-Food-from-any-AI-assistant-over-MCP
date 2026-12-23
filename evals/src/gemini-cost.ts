export interface GeminiUsage {
  model: string;
  input?: number;
  output?: number;
  thoughts?: number;
}

const checkedOn = '2026-12-23';
const prices: Record<string, { input: number; output: number }> = {
  'gemini-3.1-flash-lite': { input: 0.25, output: 1.5 },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
};

export function geminiPrice(model: string) {
  if (!Object.hasOwn(prices, model)) return null;
  return {
    basis: 'paid standard text, uncached',
    currency: 'USD',
    checkedOn,
    source: 'https://aistudio.google.com/docs/pricing#' + model,
    inputPerMillion: prices[model].input,
    outputPerMillionIncludingThinking: prices[model].output,
  };
}

export function estimateGeminiCost(usage: GeminiUsage): number | null {
  const price = geminiPrice(usage.model);
  const { input, output, thoughts = 0 } = usage;
  if (
    !price ||
    input === undefined ||
    output === undefined ||
    [input, output, thoughts].some((n) => !Number.isSafeInteger(n) || n < 0)
  )
    return null;
  return (input * price.inputPerMillion + (output + thoughts) * price.outputPerMillionIncludingThinking) / 1_000_000;
}
