import {
  TRACKED_ALLERGEN_SET,
  UNTRACKED_ALLERGEN_KEYWORDS,
  normaliseAllergens,
  type Diet,
  type DishDiet,
  type ErrorCode,
} from '@twiggy/contracts';

/**
 * Deterministic food-safety policy. This is the single source of truth for
 * diet and allergen eligibility, used by search, menu, cart mutations,
 * preview and placement alike.
 */

const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };

/** Diets form a chain nonveg ⊃ eggetarian ⊃ veg ⊃ jain, so intersection = the stricter one. */
export function stricterDiet(a: Diet, b: Diet | null | undefined): Diet {
  if (!b) return a;
  return STRICTNESS[b] > STRICTNESS[a] ? b : a;
}

export function allowedVegTypes(diet: Diet): DishDiet[] {
  switch (diet) {
    case 'nonveg':
      return ['veg', 'egg', 'nonveg'];
    case 'eggetarian':
      return ['veg', 'egg'];
    case 'veg':
    case 'jain':
      return ['veg'];
  }
}

const DIET_ALIASES: Record<string, Diet> = {
  veg: 'veg',
  vegetarian: 'veg',
  'pure veg': 'veg',
  jain: 'jain',
  eggetarian: 'eggetarian',
  eggitarian: 'eggetarian',
  egg: 'eggetarian',
  ovo: 'eggetarian',
  'ovo vegetarian': 'eggetarian',
  nonveg: 'nonveg',
  'non veg': 'nonveg',
  'non vegetarian': 'nonveg',
  'non-veg': 'nonveg',
  non_veg: 'nonveg',
  omnivore: 'nonveg',
};

export function parseDiet(input: string): Diet | null {
  const k = input.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return DIET_ALIASES[k] ?? DIET_ALIASES[k.replace(/ /g, '')] ?? null;
}

export interface EffectivePolicy {
  diet: Diet;
  allowedVegTypes: DishDiet[];
  jainRequired: boolean;
  /** Canonical allergens tracked per dish by the catalogue. */
  trackedExclusions: string[];
  /** Canonical allergens the catalogue does not track (fish, sesame...). Screened by name. */
  untrackedExclusions: string[];
  /** User terms we could not map. Screened by name, never dropped. */
  otherExclusions: string[];
}

export function buildPolicy(profileDiet: Diet, profileAllergens: readonly string[], extra?: { diet?: Diet | null; allergens?: readonly string[] }): EffectivePolicy {
  const diet = stricterDiet(profileDiet, extra?.diet ?? null);
  const n = normaliseAllergens([...profileAllergens, ...(extra?.allergens ?? [])]);
  return {
    diet,
    allowedVegTypes: allowedVegTypes(diet),
    jainRequired: diet === 'jain',
    trackedExclusions: n.canonical.filter((a) => TRACKED_ALLERGEN_SET.has(a)),
    untrackedExclusions: n.canonical.filter((a) => !TRACKED_ALLERGEN_SET.has(a)),
    otherExclusions: n.unrecognised,
  };
}

export function allExclusions(p: EffectivePolicy): string[] {
  return [...p.trackedExclusions, ...p.untrackedExclusions, ...p.otherExclusions];
}

export interface DishSafetyInput {
  name: string;
  vegType: DishDiet;
  jainFriendly: boolean;
  allergens: string[];
  allergensKnown: boolean;
}

export interface Block {
  code: ErrorCode;
  message: string;
}

export interface SafetyResult {
  ok: boolean;
  blocks: Block[];
  warnings: string[];
}

const DIET_LABEL: Record<Diet, string> = {
  veg: 'vegetarian',
  jain: 'Jain',
  eggetarian: 'eggetarian',
  nonveg: 'non-vegetarian',
};

export function checkDishSafety(dish: DishSafetyInput, p: EffectivePolicy): SafetyResult {
  const blocks: Block[] = [];
  const warnings: string[] = [];
  if (!p.allowedVegTypes.includes(dish.vegType)) {
    blocks.push({
      code: 'DIET_CONFLICT',
      message: `${dish.name} is ${dish.vegType === 'egg' ? 'an egg dish' : dish.vegType === 'nonveg' ? 'non-vegetarian' : 'vegetarian'}, which a ${DIET_LABEL[p.diet]} diet does not allow`,
    });
  } else if (p.jainRequired && !dish.jainFriendly) {
    blocks.push({ code: 'DIET_CONFLICT', message: `${dish.name} is not marked Jain-friendly` });
  }

  if (p.trackedExclusions.length) {
    if (!dish.allergensKnown) {
      blocks.push({ code: 'SAFETY_UNKNOWN', message: `Allergen information for ${dish.name} is missing, so it cannot be verified safe` });
    } else {
      const hit = p.trackedExclusions.filter((a) => dish.allergens.includes(a));
      if (hit.length) blocks.push({ code: 'ALLERGEN_CONFLICT', message: `${dish.name} lists ${hit.join(', ')}` });
    }
  }
  const lowerName = ` ${dish.name.toLowerCase()} `;
  for (const a of p.untrackedExclusions) {
    const words = UNTRACKED_ALLERGEN_KEYWORDS[a] ?? [a];
    if (words.some((w) => lowerName.includes(w))) blocks.push({ code: 'ALLERGEN_CONFLICT', message: `${dish.name} likely contains ${a}` });
    else blocks.push({ code: 'SAFETY_UNKNOWN', message: `The catalogue cannot verify whether this dish contains ${a}` });
  }
  for (const term of p.otherExclusions) {
    if (lowerName.includes(term)) blocks.push({ code: 'ALLERGEN_CONFLICT', message: `${dish.name} appears to contain "${term}"` });
    else blocks.push({ code: 'SAFETY_UNKNOWN', message: `The catalogue cannot verify whether this dish contains ${term}` });
  }
  if (allExclusions(p).length && blocks.length === 0) warnings.unshift('Based on listed allergens; cross-contact cannot be ruled out');
  return { ok: blocks.length === 0, blocks, warnings: [...new Set(warnings)] };
}
