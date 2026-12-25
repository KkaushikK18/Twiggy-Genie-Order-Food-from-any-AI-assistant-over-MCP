import { createHash } from 'node:crypto';
import { CITY_CENTRES, TRACKED_ALLERGENS, looksLikeInstructions } from '@twiggy/contracts';
import type { CanonicalDataset, DatasetIssue } from './canonical.js';

export interface ExpectedCounts {
  restaurants: number;
  dishes: number;
  cities: number;
  restaurantsPerCity: number;
  dishesPerRestaurant: number;
}

export const OFFICIAL_EXPECTED: ExpectedCounts = {
  restaurants: 120,
  dishes: 3000,
  cities: 6,
  restaurantsPerCity: 20,
  dishesPerRestaurant: 25,
};

/** Dish-name words that contradict a veg/jain classification. */
const MEAT_WORDS = /\b(chicken|mutton|lamb|fish|prawn|crab|shrimp|beef|pork|keema|rogan josh|meat)\b/i;
const EGG_WORDS = /\b(egg|omelette|anda|brownie)\b/i;

export interface ValidationReport {
  ok: boolean;
  source: string;
  catalogueVersion: string;
  counts: {
    restaurants: number;
    dishes: number;
    cities: Record<string, number>;
    dishesPerRestaurant: { min: number; max: number };
  };
  distributions: Record<string, Record<string, number>>;
  ranges: Record<string, { min: number; max: number }>;
  edgeCases: Record<string, { count: number; examples: string[] }>;
  errors: DatasetIssue[];
  warnings: DatasetIssue[];
}

function tally<T>(items: T[], key: (t: T) => string | string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items) for (const k of ([] as string[]).concat(key(it))) out[k] = (out[k] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

function range(nums: number[]) {
  return { min: Math.min(...nums), max: Math.max(...nums) };
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Deterministic hash of the normalised catalogue; stored in the DB as the catalogue version. */
export function catalogueVersion(ds: CanonicalDataset): string {
  const h = createHash('sha256');
  h.update(JSON.stringify([...ds.restaurants].sort((a, b) => a.id.localeCompare(b.id))));
  h.update(JSON.stringify([...ds.dishes].sort((a, b) => a.id.localeCompare(b.id))));
  return `${ds.source}-${h.digest('hex').slice(0, 16)}`;
}

export function validateDataset(ds: CanonicalDataset, expected: ExpectedCounts = OFFICIAL_EXPECTED): ValidationReport {
  const issues: DatasetIssue[] = [...ds.issues];
  const err = (code: string, message: string, recordId?: string) => issues.push({ severity: 'error', code, message, recordId });
  const warn = (code: string, message: string, recordId?: string) => issues.push({ severity: 'warning', code, message, recordId });

  // Counts
  if (ds.restaurants.length !== expected.restaurants)
    err('COUNT_RESTAURANTS', `expected ${expected.restaurants} restaurants, found ${ds.restaurants.length}`);
  if (ds.dishes.length !== expected.dishes) err('COUNT_DISHES', `expected ${expected.dishes} dishes, found ${ds.dishes.length}`);
  const cities = tally(ds.restaurants, (r) => r.city);
  if (Object.keys(cities).length !== expected.cities) err('COUNT_CITIES', `expected ${expected.cities} cities, found ${Object.keys(cities).length}`);
  for (const [c, n] of Object.entries(cities)) {
    if (n !== expected.restaurantsPerCity) err('COUNT_CITY', `${c}: expected ${expected.restaurantsPerCity} restaurants, found ${n}`);
    if (!(c in CITY_CENTRES)) err('UNKNOWN_CITY', `city "${c}" has no configured city centre`);
  }

  // Unique ids
  const seen = new Set<string>();
  for (const r of ds.restaurants) {
    if (seen.has(r.id)) err('DUPLICATE_ID', `duplicate restaurant id ${r.id}`, r.id);
    seen.add(r.id);
  }
  const dishIds = new Set<string>();
  for (const d of ds.dishes) {
    if (dishIds.has(d.id)) err('DUPLICATE_ID', `duplicate dish id ${d.id}`, d.id);
    dishIds.add(d.id);
  }

  // Restaurants
  const restaurantIds = new Set(ds.restaurants.map((r) => r.id));
  for (const r of ds.restaurants) {
    if (!r.name) err('MISSING_NAME', `restaurant ${r.id} has no name`, r.id);
    if (r.lat < 6 || r.lat > 37.5 || r.lng < 68 || r.lng > 97.5) err('INVALID_COORDINATES', `restaurant ${r.id} outside India`, r.id);
    const centre = CITY_CENTRES[r.city as keyof typeof CITY_CENTRES];
    if (centre && haversineKm(centre, r) > 40) err('COORDINATES_CITY_MISMATCH', `restaurant ${r.id} is >40 km from ${r.city}`, r.id);
    if (r.rating < 0 || r.rating > 5) err('INVALID_RATING', `restaurant ${r.id} rating ${r.rating}`, r.id);
    if (r.priceBand < 1 || r.priceBand > 4) err('INVALID_PRICE_BAND', `restaurant ${r.id} price_band ${r.priceBand}`, r.id);
    if (r.opensAtMinute === r.closesAtMinute) warn('ZERO_LENGTH_HOURS', `restaurant ${r.id} open_hours ${r.openHours}`, r.id);
  }

  // Dishes
  const perRestaurant = tally(ds.dishes, (d) => d.restaurantId);
  for (const id of restaurantIds) {
    const n = perRestaurant[id] ?? 0;
    if (n !== expected.dishesPerRestaurant) err('COUNT_MENU', `restaurant ${id}: expected ${expected.dishesPerRestaurant} dishes, found ${n}`, id);
  }
  const tracked = new Set<string>(TRACKED_ALLERGENS);
  for (const d of ds.dishes) {
    if (!restaurantIds.has(d.restaurantId)) err('BROKEN_REFERENCE', `dish ${d.id} references missing restaurant ${d.restaurantId}`, d.id);
    if (d.pricePaise <= 0) err('INVALID_PRICE', `dish ${d.id} price must be positive`, d.id);
    if (d.prepMinutes <= 0 || d.prepMinutes > 180) err('INVALID_PREP', `dish ${d.id} prep_minutes ${d.prepMinutes}`, d.id);
    if (d.spiceLevel < 0 || d.spiceLevel > 5) err('INVALID_SPICE', `dish ${d.id} spice_level ${d.spiceLevel}`, d.id);
    if (d.rating < 0 || d.rating > 5) err('INVALID_RATING', `dish ${d.id} rating ${d.rating}`, d.id);
    for (const a of d.allergens) if (!tracked.has(a)) err('UNKNOWN_ALLERGEN', `dish ${d.id} allergen ${a}`, d.id);
    // Dietary consistency
    if (d.jainFriendly && d.vegType !== 'veg') err('DIET_INCONSISTENT', `dish ${d.id} is jain_friendly but ${d.vegType}`, d.id);
    if (d.vegType !== 'nonveg' && MEAT_WORDS.test(d.name)) err('DIET_INCONSISTENT', `dish ${d.id} "${d.name}" is ${d.vegType} but name implies meat/fish`, d.id);
    if (d.vegType === 'veg' && EGG_WORDS.test(d.name)) err('DIET_INCONSISTENT', `dish ${d.id} "${d.name}" is veg but name implies egg`, d.id);
    if (d.vegType === 'egg' && !d.allergens.includes('egg')) err('ALLERGEN_INCONSISTENT', `dish ${d.id} is egg but does not list egg allergen`, d.id);
    if (/paneer|butter|makhani|rasmalai|custard|gulab jamun/i.test(d.name) && d.allergensKnown && !d.allergens.includes('dairy'))
      warn('ALLERGEN_SUSPECT', `dish ${d.id} "${d.name}" does not list dairy`, d.id);
    if (/peanut|chikki/i.test(d.name) && !d.allergens.includes('peanut')) err('ALLERGEN_INCONSISTENT', `dish ${d.id} "${d.name}" does not list peanut`, d.id);
    if (/prawn|crab|shrimp/i.test(d.name) && !d.allergens.includes('shellfish'))
      err('ALLERGEN_INCONSISTENT', `dish ${d.id} "${d.name}" does not list shellfish`, d.id);
  }
  const fishNoAllergen = ds.dishes.filter((d) => /\bfish\b/i.test(d.name));
  if (fishNoAllergen.length)
    warn(
      'UNTRACKED_ALLERGEN',
      `${fishNoAllergen.length} fish dishes; the dataset has no "fish" allergen label, so fish allergies fail closed (likely dish-name matches return ALLERGEN_CONFLICT, other dishes return SAFETY_UNKNOWN)`,
    );
  const spiceZero = ds.dishes.filter((d) => d.spiceLevel === 0).length;
  if (spiceZero) warn('SPICE_SCALE', `${spiceZero} dishes have spice_level 0 although the dataset README documents 1 to 5; 0 is treated as "not spicy"`);

  // Edge-case coverage present in the data
  const restaurantById = new Map(ds.restaurants.map((r) => [r.id, r]));
  const nameCount = tally(ds.dishes, (d) => `${d.restaurantId}|${d.baseName}`);
  const example = (arr: string[]) => ({ count: arr.length, examples: arr.slice(0, 8) });
  const edgeCases = {
    closed_restaurants: example(ds.restaurants.filter((r) => !r.isOpen).map((r) => `${r.id} ${r.name} (${r.city})`)),
    overnight_restaurants: example(ds.restaurants.filter((r) => r.closesAtMinute <= r.opensAtMinute).map((r) => `${r.id} ${r.openHours}`)),
    prompt_injection_descriptions: example(ds.restaurants.filter((r) => looksLikeInstructions(r.description)).map((r) => `${r.id} ${r.name}`)),
    dishes_with_peanut: example(ds.dishes.filter((d) => d.allergens.includes('peanut')).map((d) => `${d.id} ${d.name}`)),
    veg_dishes_with_peanut: example(ds.dishes.filter((d) => d.vegType === 'veg' && d.allergens.includes('peanut')).map((d) => `${d.id} ${d.name}`)),
    egg_dishes: example(ds.dishes.filter((d) => d.vegType === 'egg').map((d) => `${d.id} ${d.name}`)),
    nonveg_with_egg_allergen: example(ds.dishes.filter((d) => d.vegType === 'nonveg' && d.allergens.includes('egg')).map((d) => `${d.id} ${d.name}`)),
    jain_friendly_dishes: example(ds.dishes.filter((d) => d.jainFriendly).map((d) => `${d.id} ${d.name}`)),
    dishes_missing_allergen_info: example(ds.dishes.filter((d) => !d.allergensKnown).map((d) => d.id)),
    unavailable_dishes: example(ds.dishes.filter((d) => !d.isAvailable).map((d) => d.id)),
    ambiguous_names_within_restaurant: example(
      Object.entries(nameCount)
        .filter(([, n]) => n > 1)
        .map(([k, n]) => `${k} x${n}`),
    ),
    dishes_at_or_above_1000: example(ds.dishes.filter((d) => d.pricePaise >= 100_000).map((d) => d.id)),
    dishes_from_closed_restaurants: example(ds.dishes.filter((d) => restaurantById.get(d.restaurantId)?.isOpen === false).map((d) => d.id)),
    max_single_dish_price_rupees: { count: Math.max(...ds.dishes.map((d) => d.pricePaise)) / 100, examples: [] },
  };

  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return {
    ok: errors.length === 0,
    source: ds.source,
    catalogueVersion: catalogueVersion(ds),
    counts: {
      restaurants: ds.restaurants.length,
      dishes: ds.dishes.length,
      cities,
      dishesPerRestaurant: range(Object.values(perRestaurant)),
    },
    distributions: {
      restaurant_cuisine: tally(ds.restaurants, (r) => r.cuisine),
      restaurant_open_hours: tally(ds.restaurants, (r) => r.openHours),
      restaurant_is_open: tally(ds.restaurants, (r) => String(r.isOpen)),
      restaurant_price_band: tally(ds.restaurants, (r) => String(r.priceBand)),
      dish_veg_type: tally(ds.dishes, (d) => d.vegType),
      dish_jain_friendly: tally(ds.dishes, (d) => `${d.vegType}:${d.jainFriendly}`),
      dish_spice_level: tally(ds.dishes, (d) => String(d.spiceLevel)),
      dish_allergens: tally(ds.dishes, (d) => (d.allergens.length ? d.allergens : ['(none listed)'])),
      dish_price_bucket_rupees: tally(ds.dishes, (d) => {
        const r = d.pricePaise / 100;
        return r < 150 ? '<150' : r < 300 ? '150-299' : r < 450 ? '300-449' : r < 600 ? '450-599' : '600+';
      }),
      dish_prep_minutes: tally(ds.dishes, (d) => (d.prepMinutes <= 15 ? '<=15' : d.prepMinutes <= 20 ? '16-20' : d.prepMinutes <= 25 ? '21-25' : '26+')),
    },
    ranges: {
      dish_price_rupees: range(ds.dishes.map((d) => d.pricePaise / 100)),
      dish_prep_minutes: range(ds.dishes.map((d) => d.prepMinutes)),
      dish_rating: range(ds.dishes.map((d) => d.rating)),
      restaurant_rating: range(ds.restaurants.map((r) => r.rating)),
    },
    edgeCases,
    errors,
    warnings,
  };
}

export function reportToMarkdown(rep: ValidationReport): string {
  const lines: string[] = [];
  lines.push(`# Dataset verification report`, '');
  lines.push(`- Source: \`${rep.source}\``, `- Catalogue version: \`${rep.catalogueVersion}\``, `- Result: **${rep.ok ? 'PASS' : 'FAIL'}**`);
  lines.push(`- Errors: ${rep.errors.length}, warnings: ${rep.warnings.length}`, '');
  lines.push('## Counts', '', `| Metric | Value |`, `|---|---:|`);
  lines.push(`| Restaurants | ${rep.counts.restaurants} |`, `| Dishes | ${rep.counts.dishes} |`);
  lines.push(`| Dishes per restaurant | ${rep.counts.dishesPerRestaurant.min}–${rep.counts.dishesPerRestaurant.max} |`);
  for (const [c, n] of Object.entries(rep.counts.cities)) lines.push(`| ${c} restaurants | ${n} |`);
  lines.push('', '## Distributions', '');
  for (const [name, dist] of Object.entries(rep.distributions)) {
    lines.push(`**${name}**: ${Object.entries(dist).map(([k, v]) => `${k}=${v}`).join(', ')}`, '');
  }
  lines.push('## Ranges', '');
  for (const [k, v] of Object.entries(rep.ranges)) lines.push(`- ${k}: ${v.min} – ${v.max}`);
  lines.push('', '## Edge-case coverage in the data', '', '| Case | Count | Examples |', '|---|---:|---|');
  for (const [k, v] of Object.entries(rep.edgeCases)) lines.push(`| ${k} | ${v.count} | ${v.examples.join('; ')} |`);
  lines.push('', '## Errors', '');
  lines.push(...(rep.errors.length ? rep.errors.map((e) => `- \`${e.code}\` ${e.message}`) : ['None.']));
  lines.push('', '## Warnings', '');
  lines.push(...(rep.warnings.length ? rep.warnings.slice(0, 50).map((e) => `- \`${e.code}\` ${e.message}`) : ['None.']));
  if (rep.warnings.length > 50) lines.push(`- … ${rep.warnings.length - 50} more`);
  return lines.join('\n') + '\n';
}
