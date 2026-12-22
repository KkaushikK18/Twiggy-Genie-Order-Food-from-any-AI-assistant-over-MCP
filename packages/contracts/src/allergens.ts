import { ALLERGENS, TRACKED_ALLERGENS, type Allergen } from './domain.js';

/**
 * Reviewed synonym table. Keys are normalised lowercase terms; values are the
 * canonical allergens the term expands to. Generic terms expand conservatively
 * ("nuts" excludes both peanuts and tree nuts).
 */
const SYNONYMS: Record<string, Allergen[]> = {
  peanut: ['peanut'],
  peanuts: ['peanut'],
  groundnut: ['peanut'],
  groundnuts: ['peanut'],
  moongfali: ['peanut'],
  moongphali: ['peanut'],
  mungfali: ['peanut'],
  mungphali: ['peanut'],
  singdana: ['peanut'],
  'peanut butter': ['peanut'],
  'ground nut': ['peanut'],
  'ground nuts': ['peanut'],
  'pea nut': ['peanut'],
  'pea nuts': ['peanut'],
  'shell fish': ['shellfish'],
  'sea food': ['shellfish', 'fish'],
  'tree nut': ['tree_nut'],
  'tree nuts': ['tree_nut'],
  treenut: ['tree_nut'],
  treenuts: ['tree_nut'],
  tree_nut: ['tree_nut'],
  cashew: ['tree_nut'],
  cashews: ['tree_nut'],
  kaju: ['tree_nut'],
  almond: ['tree_nut'],
  almonds: ['tree_nut'],
  badam: ['tree_nut'],
  pistachio: ['tree_nut'],
  pistachios: ['tree_nut'],
  pista: ['tree_nut'],
  walnut: ['tree_nut'],
  walnuts: ['tree_nut'],
  akhrot: ['tree_nut'],
  nut: ['peanut', 'tree_nut'],
  nuts: ['peanut', 'tree_nut'],
  dairy: ['dairy'],
  milk: ['dairy'],
  lactose: ['dairy'],
  doodh: ['dairy'],
  paneer: ['dairy'],
  ghee: ['dairy'],
  butter: ['dairy'],
  cheese: ['dairy'],
  cream: ['dairy'],
  curd: ['dairy'],
  dahi: ['dairy'],
  yogurt: ['dairy'],
  yoghurt: ['dairy'],
  egg: ['egg'],
  eggs: ['egg'],
  anda: ['egg'],
  ande: ['egg'],
  gluten: ['gluten'],
  wheat: ['gluten'],
  maida: ['gluten'],
  atta: ['gluten'],
  soy: ['soy'],
  soya: ['soy'],
  soybean: ['soy'],
  soybeans: ['soy'],
  'soy sauce': ['soy'],
  shellfish: ['shellfish'],
  prawn: ['shellfish'],
  prawns: ['shellfish'],
  shrimp: ['shellfish'],
  shrimps: ['shellfish'],
  crab: ['shellfish'],
  lobster: ['shellfish'],
  jhinga: ['shellfish'],
  lobsters: ['shellfish'],
  crabs: ['shellfish'],
  oyster: ['shellfish'],
  oysters: ['shellfish'],
  mussel: ['shellfish'],
  mussels: ['shellfish'],
  clam: ['shellfish'],
  clams: ['shellfish'],
  squid: ['shellfish'],
  seafood: ['shellfish', 'fish'],
  fish: ['fish'],
  machli: ['fish'],
  machhli: ['fish'],
  sesame: ['sesame'],
  til: ['sesame'],
  mustard: ['mustard'],
  sarson: ['mustard'],
  rai: ['mustard'],
  celery: ['celery'],
  sulphite: ['sulphite'],
  sulfite: ['sulphite'],
  sulphites: ['sulphite'],
  sulfites: ['sulphite'],
};

for (const a of ALLERGENS) SYNONYMS[a] ??= [a];

export interface NormalisedAllergens {
  /** Canonical allergens recognised from the input. */
  canonical: Allergen[];
  /** Terms that could not be mapped. They are never dropped: callers keep them as "other:<term>". */
  unrecognised: string[];
}

function cleanTerm(term: string): string {
  return term
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+allergy$|\s+allergic$|\s+free$/g, '')
    .replace(/[^a-z\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function lookup(t: string): Allergen[] | undefined {
  return SYNONYMS[t] ?? SYNONYMS[t.replace(/ /g, '_')];
}

/** Exact match on the whole term, then on its individual words ("peanut oil" -> peanut). */
export function normaliseAllergenTerm(term: string): Allergen[] | null {
  const t = cleanTerm(term);
  if (!t) return null;
  const direct = lookup(t);
  if (direct) return direct;
  const fromWords = new Set<Allergen>();
  for (const word of t.split(' ')) lookup(word)?.forEach((a) => fromWords.add(a));
  return fromWords.size ? [...fromWords].sort() : null;
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Typo tolerance for safety: "penut" or "shelfish" must not silently become an
 * unknown term. Words of 4-6 letters allow one edit, longer words two. Every
 * synonym at the smallest distance contributes, because over-blocking is safe.
 */
export function fuzzyAllergens(term: string): Allergen[] {
  const out = new Set<Allergen>();
  for (const word of cleanTerm(term).split(' ')) {
    if (word.length < 4) continue;
    const max = word.length >= 7 ? 2 : 1;
    let best = max + 1;
    let hits: Allergen[] = [];
    for (const [key, value] of Object.entries(SYNONYMS)) {
      if (key.includes(' ') || key.includes('_') || key.length < 4) continue;
      const d = editDistance(word, key);
      if (d < best) {
        best = d;
        hits = [...value];
      } else if (d === best) hits.push(...value);
    }
    if (best <= max) hits.forEach((a) => out.add(a));
  }
  return [...out].sort();
}

/**
 * Maps user-entered allergy terms to canonical ids. Nothing is ever dropped:
 * a term that matched only approximately (or not at all) is also kept as
 * unrecognised, so it is still screened against dish names.
 */
export function normaliseAllergens(terms: readonly string[]): NormalisedAllergens {
  const canonical = new Set<Allergen>();
  const unrecognised = new Set<string>();
  for (const raw of terms) {
    const stored = raw.startsWith('other:');
    const text = stored ? raw.slice(6) : raw;
    const exact = stored ? null : normaliseAllergenTerm(text);
    if (exact) {
      exact.forEach((a) => canonical.add(a));
      continue;
    }
    const c = cleanTerm(text);
    if (!c) continue;
    unrecognised.add(c);
    fuzzyAllergens(c).forEach((a) => canonical.add(a));
  }
  return { canonical: [...canonical].sort(), unrecognised: [...unrecognised].sort() };
}

/** Storage form used for profiles and cart constraints: canonical ids plus "other:<term>". */
export function toStoredAllergens(n: NormalisedAllergens): string[] {
  return [...n.canonical, ...n.unrecognised.map((u) => `other:${u}`)];
}

export const TRACKED_ALLERGEN_SET: ReadonlySet<string> = new Set(TRACKED_ALLERGENS);

/**
 * Dish-name keywords for allergens the catalogue does not list per dish
 * (fish, sesame, ...). Matched as whole words. This is a screen, never a
 * guarantee: unmatched dishes stay orderable with an explicit warning.
 */
export const UNTRACKED_ALLERGEN_KEYWORDS: Record<string, string[]> = {
  fish: ['fish', 'machli', 'machhli', 'meen', 'seafood', 'coastal', 'pomfret', 'surmai', 'bangda', 'rawas', 'bombil', 'tuna', 'salmon', 'basa', 'anchovy'],
  sesame: ['sesame', 'til', 'gingelly', 'tahini'],
  mustard: ['mustard', 'sarson', 'rai', 'kasundi'],
  celery: ['celery'],
  sulphite: ['wine', 'vinegar', 'sulphite', 'sulfite'],
};

/** True when the dish name contains one of the words as a whole word (plural "s"/"es" allowed). */
export function nameMentions(name: string, words: readonly string[]): boolean {
  const n = name.toLowerCase();
  return words.some((w) => {
    const escaped = w.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return escaped !== '' && new RegExp(`(^|[^a-z])${escaped}(e?s)?([^a-z]|$)`).test(n);
  });
}
