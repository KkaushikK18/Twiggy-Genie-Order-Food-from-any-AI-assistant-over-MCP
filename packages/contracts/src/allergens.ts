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

export function normaliseAllergenTerm(term: string): Allergen[] | null {
  const t = cleanTerm(term);
  if (!t) return null;
  const direct = SYNONYMS[t] ?? SYNONYMS[t.replace(/ /g, '_')];
  if (direct) return direct;
  return null;
}

export function normaliseAllergens(terms: readonly string[]): NormalisedAllergens {
  const canonical = new Set<Allergen>();
  const unrecognised = new Set<string>();
  for (const raw of terms) {
    if (raw.startsWith('other:')) {
      const rest = cleanTerm(raw.slice(6));
      if (rest) unrecognised.add(rest);
      continue;
    }
    const hit = normaliseAllergenTerm(raw);
    if (hit) hit.forEach((a) => canonical.add(a));
    else {
      const c = cleanTerm(raw);
      if (c) unrecognised.add(c);
    }
  }
  return { canonical: [...canonical].sort(), unrecognised: [...unrecognised].sort() };
}

/** Storage form used for profiles and cart constraints: canonical ids plus "other:<term>". */
export function toStoredAllergens(n: NormalisedAllergens): string[] {
  return [...n.canonical, ...n.unrecognised.map((u) => `other:${u}`)];
}

export const TRACKED_ALLERGEN_SET: ReadonlySet<string> = new Set(TRACKED_ALLERGENS);

/**
 * Dish-name keywords used for allergens the catalogue does not list per dish
 * (fish, sesame, ...). This is a conservative extra screen, never a guarantee.
 */
export const UNTRACKED_ALLERGEN_KEYWORDS: Record<string, string[]> = {
  fish: ['fish', 'machli', 'seafood', 'coastal'],
  sesame: ['sesame', 'til '],
  mustard: ['mustard', 'sarson'],
  celery: ['celery'],
  sulphite: ['wine', 'vinegar'],
};
