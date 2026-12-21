import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { rupeesToPaise } from '@twiggy/contracts';
import {
  baseDishName,
  parseOpenHours,
  type CanonicalDataset,
  type CanonicalDish,
  type CanonicalRestaurant,
  type DatasetIssue,
} from '../canonical.js';
import { parseCsv } from '../csv.js';

/**
 * Adapter for the organisers' "Twiggy Genie dataset (v1)".
 *
 * ALL source-specific field names live in this file:
 *   restaurants: id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
 *   dishes:      id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
 *
 * JSON is canonical. The CSV twins are parsed only to verify equivalence.
 */
export const OFFICIAL_FILES = {
  restaurantsJson: 'restaurants.json',
  dishesJson: 'dishes.json',
  restaurantsCsv: 'restaurants.csv',
  dishesCsv: 'dishes.csv',
  intents: 'intents.json',
} as const;

/** Source allergen label -> canonical id. Values outside this table are reported, never dropped. */
const ALLERGEN_MAP: Record<string, string> = {
  peanut: 'peanut',
  tree_nut: 'tree_nut',
  dairy: 'dairy',
  egg: 'egg',
  gluten: 'gluten',
  soy: 'soy',
  shellfish: 'shellfish',
};

type Raw = Record<string, unknown>;

function sha256(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

function asBool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true') return true;
    if (s === 'false') return false;
  }
  return null;
}

function asNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

export function mapRestaurant(r: Raw, issues: DatasetIssue[]): CanonicalRestaurant | null {
  const id = String(r.id ?? '').trim();
  const hours = parseOpenHours(String(r.open_hours ?? ''));
  const lat = asNum(r.lat);
  const lng = asNum(r.lng);
  const rating = asNum(r.rating);
  const band = asNum(r.price_band);
  const isOpen = asBool(r.is_open);
  const bad = (field: string) =>
    issues.push({ severity: 'error', code: 'INVALID_FIELD', message: `restaurant ${id || '?'}: invalid ${field}`, recordId: id });
  if (!id) bad('id');
  if (!hours) bad('open_hours');
  if (lat === null) bad('lat');
  if (lng === null) bad('lng');
  if (rating === null) bad('rating');
  if (band === null) bad('price_band');
  if (isOpen === null) bad('is_open');
  if (!id || !hours || lat === null || lng === null || rating === null || band === null || isOpen === null) return null;
  return {
    id,
    name: String(r.name ?? '').trim(),
    city: String(r.city ?? '').trim(),
    cuisine: String(r.cuisine ?? '').trim(),
    description: String(r.description ?? ''),
    lat,
    lng,
    rating,
    priceBand: band,
    openHours: String(r.open_hours).trim(),
    opensAtMinute: hours.opens,
    closesAtMinute: hours.closes,
    isOpen,
  };
}

export function mapDish(d: Raw, issues: DatasetIssue[]): CanonicalDish | null {
  const id = String(d.id ?? '').trim();
  const bad = (field: string) =>
    issues.push({ severity: 'error', code: 'INVALID_FIELD', message: `dish ${id || '?'}: invalid ${field}`, recordId: id });
  const vegType = String(d.veg_type ?? '').trim().toLowerCase();
  const jain = asBool(d.jain_friendly);
  const spice = asNum(d.spice_level);
  const price = asNum(d.price);
  const prep = asNum(d.prep_minutes);
  const rating = asNum(d.rating);

  // Allergens: JSON array, or ";"-separated string in the CSV. A missing field
  // (null/undefined) means "unknown", which is different from a verified empty list.
  let rawAllergens: string[] | null;
  if (Array.isArray(d.allergens)) rawAllergens = d.allergens.map((a) => String(a));
  else if (typeof d.allergens === 'string') rawAllergens = d.allergens.split(';').map((s) => s.trim()).filter(Boolean);
  else rawAllergens = null;

  const allergens: string[] = [];
  for (const a of rawAllergens ?? []) {
    const key = a.trim().toLowerCase();
    const mapped = ALLERGEN_MAP[key];
    if (mapped) allergens.push(mapped);
    else {
      issues.push({ severity: 'error', code: 'UNKNOWN_ALLERGEN', message: `dish ${id}: unknown allergen label "${a}"`, recordId: id });
      allergens.push(`other:${key}`);
    }
  }

  if (!id) bad('id');
  if (!['veg', 'egg', 'nonveg'].includes(vegType)) bad('veg_type');
  if (jain === null) bad('jain_friendly');
  if (spice === null || !Number.isInteger(spice)) bad('spice_level');
  if (price === null) bad('price');
  if (prep === null || !Number.isInteger(prep)) bad('prep_minutes');
  if (rating === null) bad('rating');
  if (!id || !['veg', 'egg', 'nonveg'].includes(vegType) || jain === null || spice === null || price === null || prep === null || rating === null)
    return null;
  if (rawAllergens === null)
    issues.push({ severity: 'warning', code: 'ALLERGENS_UNKNOWN', message: `dish ${id}: allergen information missing`, recordId: id });

  const name = String(d.name ?? '').trim();
  return {
    id,
    restaurantId: String(d.restaurant_id ?? '').trim(),
    name,
    baseName: baseDishName(name),
    vegType: vegType as CanonicalDish['vegType'],
    jainFriendly: jain,
    spiceLevel: spice,
    allergens: [...new Set(allergens)].sort(),
    allergensKnown: rawAllergens !== null,
    pricePaise: rupeesToPaise(price),
    prepMinutes: prep,
    rating,
    // The official dataset has no availability field: every listed dish is available.
    isAvailable: d.is_available === undefined ? true : asBool(d.is_available) ?? true,
  };
}

export interface LoadOfficialOptions {
  dir: string;
}

export function loadOfficialDataset({ dir }: LoadOfficialOptions): CanonicalDataset {
  const abs = resolve(dir);
  const missing = [OFFICIAL_FILES.restaurantsJson, OFFICIAL_FILES.dishesJson].filter((f) => !existsSync(resolve(abs, f)));
  if (missing.length) {
    throw new Error(
      `DATASET_SOURCE=official but required files are missing in ${abs}: ${missing.join(', ')}. ` +
        'Place the official dataset there or set OFFICIAL_DATASET_DIR. There is no fallback dataset.',
    );
  }
  const files: Record<string, string> = {};
  const read = (f: string) => {
    const buf = readFileSync(resolve(abs, f));
    files[f] = sha256(buf);
    return buf.toString('utf8');
  };
  const issues: DatasetIssue[] = [];
  const rawR = JSON.parse(read(OFFICIAL_FILES.restaurantsJson)) as Raw[];
  const rawD = JSON.parse(read(OFFICIAL_FILES.dishesJson)) as Raw[];
  if (!Array.isArray(rawR) || !Array.isArray(rawD)) throw new Error('Official JSON files must contain arrays');

  const restaurants = rawR.map((r) => mapRestaurant(r, issues)).filter((r): r is CanonicalRestaurant => r !== null);
  const dishes = rawD.map((d) => mapDish(d, issues)).filter((d): d is CanonicalDish => d !== null);

  // CSV equivalence check (JSON stays canonical; CSV rows are never loaded as data).
  for (const [csvFile, jsonList, mapper] of [
    [OFFICIAL_FILES.restaurantsCsv, restaurants, mapRestaurant],
    [OFFICIAL_FILES.dishesCsv, dishes, mapDish],
  ] as const) {
    if (!existsSync(resolve(abs, csvFile))) {
      issues.push({ severity: 'warning', code: 'CSV_MISSING', message: `${csvFile} not found; equivalence not checked` });
      continue;
    }
    const csvIssues: DatasetIssue[] = [];
    const rows = parseCsv(read(csvFile)).map((r) => (mapper as (r: Raw, i: DatasetIssue[]) => unknown)(r, csvIssues));
    const byId = new Map((jsonList as { id: string }[]).map((x) => [x.id, JSON.stringify(x)]));
    let mismatches = 0;
    for (const row of rows) {
      const rec = row as { id: string } | null;
      if (!rec || byId.get(rec.id) !== JSON.stringify(rec)) mismatches++;
    }
    if (rows.length !== jsonList.length || mismatches > 0)
      issues.push({
        severity: 'error',
        code: 'CSV_JSON_MISMATCH',
        message: `${csvFile}: ${rows.length} rows vs ${jsonList.length} JSON records, ${mismatches} differing records`,
      });
  }
  if (existsSync(resolve(abs, OFFICIAL_FILES.intents))) read(OFFICIAL_FILES.intents);

  return { source: 'official', restaurants, dishes, issues, files };
}
