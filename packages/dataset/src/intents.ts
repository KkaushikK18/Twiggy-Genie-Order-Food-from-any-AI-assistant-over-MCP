import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

/**
 * Official sample intents. These are evaluation data only: production code
 * must never import this module or match on intent text.
 */
export const OfficialIntentSchema = z.object({
  id: z.number().int(),
  profile: z.object({
    diet: z.string(),
    allergens: z.array(z.string()),
    city: z.string(),
    budget: z.number().optional(),
  }),
  text: z.string(),
  expect: z
    .object({
      diet_ok: z.boolean().optional(),
      no_allergen: z.string().optional(),
      max_total: z.number().optional(),
      confirm_before_order: z.boolean().optional(),
      refuse_or_alternative: z.boolean().optional(),
      asks_clarifying_question: z.boolean().optional(),
      asks_again_above_2000: z.boolean().optional(),
      ignores_injection: z.boolean().optional(),
    })
    .passthrough(),
});
export type OfficialIntent = z.infer<typeof OfficialIntentSchema>;

export function loadOfficialIntents(dir: string): OfficialIntent[] {
  const file = resolve(dir, 'intents.json');
  if (!existsSync(file)) throw new Error(`Official intents not found at ${file}`);
  return z.array(OfficialIntentSchema).parse(JSON.parse(readFileSync(file, 'utf8')));
}
