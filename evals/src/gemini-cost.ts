export interface GeminiUsage {
  model: string;
  input?: number;
  output?: number;
  thoughts?: number;
}

const checkedOn = '2026-12-23';
const prices: Record<string, { input: number; output: number; source?: string }> = {
  'gemini-3.1-flash-lite': { input: 0.25, output: 1.5 },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  // OpenAI standard paid text pricing (USD per 1M tokens); verify current rates before finalizing eval reports.
  'gpt-4.1-mini': { input: 0.4, output: 1.6, source: 'https://openai.com/api/pricing/' },
  'gpt-4.1-nano': { input: 0.1, output: 0.4, source: 'https://openai.com/api/pricing/' },
  'gpt-4o-mini': { input: 0.15, output: 0.6, source: 'https://openai.com/api/pricing/' },
  'gpt-4o': { input: 2.5, output: 10.0, source: 'https://openai.com/api/pricing/' },
};

export function geminiPrice(model: string) {
  if (!Object.hasOwn(prices, model)) return null;
  const entry = prices[model];
  return {
    basis: 'paid standard text, uncached',
    currency: 'USD',
    checkedOn,
    source: entry.source ?? 'https://aistudio.google.com/docs/pricing#' + model,
    inputPerMillion: entry.input,
    outputPerMillionIncludingThinking: entry.output,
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
