import { and, eq, inArray } from 'drizzle-orm';
import {
  normaliseCity,
  paiseToRupees,
  rupeesToPaise,
  safeDescription,
  toPlainLabel,
  type DishSummary,
  type GetMenuInput,
  type GetMenuOutput,
  type RestaurantSummary,
  type SearchRestaurantsInput,
  type SearchRestaurantsOutput,
} from '@twiggy/contracts';
import { dishes, restaurants, type DbOrTx } from '@twiggy/db';
import type { CommerceContext, Principal } from './context.js';
import { CommerceError } from './errors.js';
import { travelInfo, type EtaInfo } from './eta.js';
import { restaurantStatus, type RestaurantStatus } from './hours.js';
import { sharedPolicy } from './shared.js';
import { loadUserContext, type UserContext } from './identity.js';
import { allExclusions, buildPolicy, checkDishSafety, stricterDiet, type EffectivePolicy } from './policy.js';

export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;

/**
 * Ordering from a restaurant outside the delivery city is allowed, but the
 * caller is always told, and ETAs use the real distance. Returns null when
 * the restaurant is in the delivery city.
 */
export function crossCityWarning(u: UserContext, restaurant: { name: string; city: string }, travel: EtaInfo | null): string | null {
  if (!u.address || normaliseCity(u.address.city) === restaurant.city) return null;
  const distance = travel ? ` (about ${Math.round(travel.distanceKm)} km away)` : '';
  return `${toPlainLabel(restaurant.name, 80)} is in ${restaurant.city} but your delivery address is in ${toPlainLabel(u.address.city, 60)}${distance}; delivery estimates reflect that distance`;
}

export function userCoords(u: UserContext) {
  return u.address && u.address.lat !== null && u.address.lng !== null ? { lat: u.address.lat, lng: u.address.lng } : null;
}

export function projectRestaurant(r: RestaurantRow, status: RestaurantStatus, travel: EtaInfo | null): RestaurantSummary {
  const desc = safeDescription(r.rawDescription);
  return {
    restaurant_id: r.id,
    name: toPlainLabel(r.name, 80),
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    price_band: r.priceBand,
    open_now: status.openNow,
    accepting_orders: status.acceptingOrders,
    open_hours: r.openHours,
    distance_km: travel?.distanceKm ?? null,
    travel_minutes: travel?.travelMinutes ?? null,
    about: desc.about,
    about_withheld: desc.withheld || r.descriptionFlagged,
  };
}

export interface DishEvaluation {
  summary: DishSummary;
  eta: number | null;
}

export function evaluateDish(d: DishRow, status: RestaurantStatus, travel: EtaInfo | null, policy: EffectivePolicy): DishEvaluation {
  const safety = checkDishSafety(d, policy);
  const blocked = safety.blocks.map((b) => b.message);
  if (!d.isAvailable || d.delisted) blocked.push(`${d.name} is currently unavailable`);
  if (!status.acceptingOrders && status.reason) blocked.push(status.reason);
  const eta = travel ? d.prepMinutes + travel.travelMinutes : null;
  return {
    eta,
    summary: {
      dish_id: d.id,
      restaurant_id: d.restaurantId,
      name: toPlainLabel(d.name, 80),
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      allergens: d.allergensKnown ? d.allergens : [],
      price: paiseToRupees(d.pricePaise),
      prep_minutes: d.prepMinutes,
      eta_minutes: eta,
      rating: d.rating,
      eligible: blocked.length === 0,
      blocked_reasons: blocked,
      warnings: d.allergensKnown ? safety.warnings : ['Allergen information missing for this dish', ...safety.warnings],
    },
  };
}

export function appliedPolicy(p: EffectivePolicy, budgetPaise: number | null) {
  return {
    diet: p.diet,
    allowed_veg_types: p.allowedVegTypes,
    jain_required: p.jainRequired,
    excluded_allergens: allExclusions(p),
    unverified_allergens: [...p.untrackedExclusions, ...p.otherExclusions],
    budget_limit: budgetPaise === null ? null : paiseToRupees(budgetPaise),
  };
}

const STOPWORDS = new Set(
  'a an the some something me for please order get want i im i am to of with and or food dish dishes item items any from near nearby restaurant restaurants'.split(
    ' ',
  ),
);

export function queryTokens(q: string | undefined): string[] {
  if (!q) return [];
  return toPlainLabel(q, 100)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !STOPWORDS.has(t))
    .map((t) => (t.length > 4 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
}

interface DishFilter {
  tokens: string[];
  cuisine?: string;
  vegType?: DishRow['vegType'];
  minRating?: number;
  minSpice?: number;
  maxSpice?: number;
  maxPricePaise?: number;
  maxPriceExclusive?: boolean;
  maxEta?: number;
  includeClosed?: boolean;
}

interface Candidate {
  r: RestaurantRow;
  status: RestaurantStatus;
  travel: EtaInfo | null;
  dish: DishRow;
  ev: DishEvaluation;
}

function matchesFilter(c: Candidate, f: DishFilter): boolean {
  if (f.cuisine && !c.r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())) return false;
  if (f.vegType && c.dish.vegType !== f.vegType) return false;
  if (f.minRating !== undefined && c.r.rating < f.minRating) return false;
  if (!f.includeClosed && !c.status.acceptingOrders) return false;
  if (f.minSpice !== undefined && c.dish.spiceLevel < f.minSpice) return false;
  if (f.maxSpice !== undefined && c.dish.spiceLevel > f.maxSpice) return false;
  if (f.maxPricePaise !== undefined) {
    if (f.maxPriceExclusive ? c.dish.pricePaise >= f.maxPricePaise : c.dish.pricePaise > f.maxPricePaise) return false;
  }
  if (f.maxEta !== undefined && (c.ev.eta === null || c.ev.eta > f.maxEta)) return false;
  if (f.tokens.length) {
    const text = `${c.dish.name} ${c.r.cuisine} ${c.r.name}`.toLowerCase();
    if (!f.tokens.every((t) => text.includes(t))) return false;
  }
  return true;
}

function unverifiedAllergenNotes(policy: EffectivePolicy): string[] {
  const terms = [...policy.untrackedExclusions, ...policy.otherExclusions];
  return terms.length ? [`The catalogue cannot verify these allergens: ${terms.join(', ')}. Dishes cannot be ordered with these exclusions.`] : [];
}

export interface AvailableCuisine {
  cuisine: string;
  open_restaurants: number;
}

/** Open, accepting cuisines in the given city, sorted by restaurant count descending. */
export async function availableCuisines(
  ctx: CommerceContext,
  rawCity: string,
  db: DbOrTx = ctx.db,
): Promise<AvailableCuisine[]> {
  const city = normaliseCity(rawCity);
  if (!city) return [];
  const now = ctx.now();
  const rRows = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.city, city), eq(restaurants.delisted, false)));
  const counts = new Map<string, number>();
  for (const r of rRows) {
    if (!restaurantStatus(r, now, ctx.config.openHoursPolicy).acceptingOrders) continue;
    counts.set(r.cuisine, (counts.get(r.cuisine) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([cuisine, open_restaurants]) => ({ cuisine, open_restaurants }));
}

export async function searchRestaurants(
  ctx: CommerceContext,
  principal: Principal,
  input: SearchRestaurantsInput,
  db: DbOrTx = ctx.db,
): Promise<SearchRestaurantsOutput> {
  const user = await sharedPolicy(db, await loadUserContext(db, principal.userId));
  const notes: string[] = [];
  let diet = stricterDiet(user.profile.diet, input.diet);
  if (input.veg_only) diet = stricterDiet(diet, 'veg');
  const policy = buildPolicy(diet, user.profile.allergens, { allergens: input.exclude_allergens });
  if (input.diet && stricterDiet(user.profile.diet, input.diet) === user.profile.diet && input.diet !== user.profile.diet)
    notes.push(`Requested diet "${input.diet}" is looser than your profile diet "${user.profile.diet}"; your profile diet was applied. Change it in Food preferences to see ${input.diet} dishes.`);
  if (input.veg_type && !policy.allowedVegTypes.includes(input.veg_type))
    notes.push(`Your profile diet is "${user.profile.diet}"; change it in Food preferences to see ${input.veg_type} dishes.`);

  const cityInput = input.city ?? user.address?.city ?? '';
  const city = normaliseCity(cityInput);
  const base = { applied_policy: appliedPolicy(policy, user.profile.budgetPaise) };
  if (!city) {
    return {
      results: [],
      total_restaurants: 0,
      next_cursor: null,
      ...base,
      notes: [`Twiggy does not deliver in "${toPlainLabel(cityInput, 60)}". Served cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.`],
    };
  }
  if (user.address && normaliseCity(user.address.city) !== city)
    notes.push(
      `Searching ${city}, but your delivery address is in ${toPlainLabel(user.address.city, 60)}. Orders are allowed; ETAs reflect the real distance.`,
    );

  const coords = userCoords(user);
  if (!coords) notes.push('No delivery coordinates on file, so ETAs cannot be computed');
  const now = ctx.now();
  const rRows = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.city, city), eq(restaurants.delisted, false)));
  const dRows = rRows.length
    ? await db
        .select()
        .from(dishes)
        .where(
          and(
            inArray(
              dishes.restaurantId,
              rRows.map((r) => r.id),
            ),
            eq(dishes.delisted, false),
          ),
        )
    : [];
  const byRestaurant = new Map<string, DishRow[]>();
  for (const d of dRows) (byRestaurant.get(d.restaurantId) ?? byRestaurant.set(d.restaurantId, []).get(d.restaurantId)!).push(d);

  const candidates: Candidate[] = [];
  for (const r of rRows) {
    const status = restaurantStatus(r, now, ctx.config.openHoursPolicy);
    const travel = travelInfo(r, coords, ctx.config.riderSpeedKmh);
    for (const dish of byRestaurant.get(r.id) ?? []) candidates.push({ r, status, travel, dish, ev: evaluateDish(dish, status, travel, policy) });
  }

  const filter: DishFilter = {
    tokens: queryTokens(input.query),
    cuisine: input.cuisine,
    vegType: input.veg_type,
    minRating: input.min_rating,
    minSpice: input.min_spice,
    maxSpice: input.max_spice,
    maxPricePaise: input.max_price !== undefined ? rupeesToPaise(input.max_price) : undefined,
    maxPriceExclusive: input.max_price_exclusive,
    maxEta: input.max_eta_minutes,
    includeClosed: input.include_closed,
  };
  const matching = (f: DishFilter) => candidates.filter((c) => matchesFilter(c, f) && (c.ev.summary.eligible || (f.includeClosed && safeOnly(c))));
  const matched = matching(filter);

  // Group by restaurant
  const groups = new Map<string, Candidate[]>();
  for (const c of matched) (groups.get(c.r.id) ?? groups.set(c.r.id, []).get(c.r.id)!).push(c);
  const sort = input.sort ?? 'relevance';
  const dishSort = (a: Candidate, b: Candidate) => {
    if (sort === 'price') return a.dish.pricePaise - b.dish.pricePaise || a.dish.id.localeCompare(b.dish.id);
    if (sort === 'eta') return (a.ev.eta ?? 1e9) - (b.ev.eta ?? 1e9) || a.dish.id.localeCompare(b.dish.id);
    return b.dish.rating - a.dish.rating || a.dish.pricePaise - b.dish.pricePaise || a.dish.id.localeCompare(b.dish.id);
  };
  const rows = [...groups.values()].map((list) => {
    list.sort(dishSort);
    return {
      list,
      minEta: Math.min(...list.map((c) => c.ev.eta ?? 1e9)),
      minPrice: Math.min(...list.map((c) => c.dish.pricePaise)),
    };
  });
  rows.sort((a, b) => {
    const ra = a.list[0].r;
    const rb = b.list[0].r;
    if (sort === 'eta') return a.minEta - b.minEta || rb.rating - ra.rating || ra.id.localeCompare(rb.id);
    if (sort === 'price') return a.minPrice - b.minPrice || rb.rating - ra.rating || ra.id.localeCompare(rb.id);
    const accept = Number(b.list[0].status.acceptingOrders) - Number(a.list[0].status.acceptingOrders);
    return accept || rb.rating - ra.rating || a.minEta - b.minEta || ra.id.localeCompare(rb.id);
  });

  const limit = input.limit ?? 10;
  const offset = Math.max(0, Number.parseInt(input.cursor ?? '0', 10) || 0);
  const page = rows.slice(offset, offset + limit);
  const perRestaurant = input.dishes_per_restaurant ?? 5;

  if (rows.length === 0) {
    const safeMatches = candidates.filter((c) => matchesFilter(c, filter));
    const blockedBySafety = safeMatches.filter((c) => !c.ev.summary.eligible && c.status.acceptingOrders).length;
    notes.push('No single dish satisfies all of the requested filters together.');
    if (filter.cuisine) {
      const needle = filter.cuisine.toLowerCase();
      const cuisineMatches = rRows.filter((r) => r.cuisine.toLowerCase().includes(needle));
      const openCuisineMatches = cuisineMatches.filter((r) => restaurantStatus(r, now, ctx.config.openHoursPolicy).acceptingOrders);
      if (openCuisineMatches.length === 0) {
        const openCounts = new Map<string, number>();
        for (const r of rRows) {
          if (!restaurantStatus(r, now, ctx.config.openHoursPolicy).acceptingOrders) continue;
          openCounts.set(r.cuisine, (openCounts.get(r.cuisine) ?? 0) + 1);
        }
        const openList = [...openCounts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([c, n]) => `${c} (${n})`)
          .join(', ');
        const label = toPlainLabel(input.cuisine!, 40);
        if (cuisineMatches.length > 0)
          notes.push(`All ${cuisineMatches.length} "${label}" restaurant(s) in ${city} are currently closed. Open cuisines here: ${openList || 'none'}.`);
        else
          notes.push(`There are 0 open "${label}" restaurants in ${city}. Open cuisines here: ${openList || 'none'}.`);
      }
    }
    if (blockedBySafety)
      notes.push(`${blockedBySafety} dish(es) matched the filters but conflict with your diet or allergen restrictions; those are never offered.`);
    const relax: [string, Partial<DishFilter>][] = [
      ['max_price', { maxPricePaise: undefined }],
      ['max_eta_minutes', { maxEta: undefined }],
      ['min_spice/max_spice', { minSpice: undefined, maxSpice: undefined }],
      ['min_rating', { minRating: undefined }],
      ['cuisine', { cuisine: undefined }],
      ['query', { tokens: [] }],
      ['include_closed', { includeClosed: true }],
    ];
    for (const [name, change] of relax) {
      const isActive =
        (name === 'max_price' && filter.maxPricePaise !== undefined) ||
        (name === 'max_eta_minutes' && filter.maxEta !== undefined) ||
        (name === 'min_spice/max_spice' && (filter.minSpice !== undefined || filter.maxSpice !== undefined)) ||
        (name === 'min_rating' && filter.minRating !== undefined) ||
        (name === 'cuisine' && !!filter.cuisine) ||
        (name === 'query' && filter.tokens.length > 0) ||
        (name === 'include_closed' && !filter.includeClosed);
      if (!isActive) continue;
      const n = matching({ ...filter, ...change }).filter((c) => c.ev.summary.eligible || name === 'include_closed').length;
      if (n > 0) notes.push(`Relaxing ${name} would give ${n} safe dish(es). Ask the user before relaxing it.`);
    }
  }

  return {
    results: page.map(({ list }) => {
      const first = list[0];
      return {
        ...projectRestaurant(first.r, first.status, first.travel),
        matching_dishes: list.slice(0, perRestaurant).map((c) => c.ev.summary),
        matching_dish_count: list.length,
      };
    }),
    total_restaurants: rows.length,
    next_cursor: offset + limit < rows.length ? String(offset + limit) : null,
    ...base,
    notes: [...unverifiedAllergenNotes(policy), ...notes],
  };
}

/** For include_closed listings: dish is safe for the user even though the restaurant is closed. */
function safeOnly(c: Candidate): boolean {
  return c.ev.summary.blocked_reasons.length === (c.status.acceptingOrders ? 0 : 1) && c.dish.isAvailable && !c.dish.delisted;
}

export async function getRestaurantRow(db: DbOrTx, id: string): Promise<RestaurantRow> {
  const rows = await db.select().from(restaurants).where(eq(restaurants.id, id.trim().toUpperCase()));
  if (!rows[0] || rows[0].delisted) throw new CommerceError('RESTAURANT_NOT_FOUND', `No restaurant with id ${toPlainLabel(id, 20)}`);
  return rows[0];
}

export async function getMenu(ctx: CommerceContext, principal: Principal, input: GetMenuInput): Promise<GetMenuOutput> {
  const user = await sharedPolicy(ctx.db, await loadUserContext(ctx.db, principal.userId));
  const r = await getRestaurantRow(ctx.db, input.restaurant_id);
  const diet = input.veg_only ? stricterDiet(user.profile.diet, 'veg') : user.profile.diet;
  const policy = buildPolicy(diet, user.profile.allergens, { allergens: input.exclude_allergens });
  const status = restaurantStatus(r, ctx.now(), ctx.config.openHoursPolicy);
  const travel = travelInfo(r, userCoords(user), ctx.config.riderSpeedKmh);
  const dRows = await ctx.db
    .select()
    .from(dishes)
    .where(and(eq(dishes.restaurantId, r.id), eq(dishes.delisted, false)))
    .orderBy(dishes.id);
  const tokens = queryTokens(input.query);
  const maxPrice = input.max_price !== undefined ? rupeesToPaise(input.max_price) : undefined;
  const crossCity = crossCityWarning(user, r, travel);
  const evals = dRows.map((d) => {
    const ev = evaluateDish(d, status, travel, policy);
    if (crossCity) ev.summary.warnings.push(crossCity);
    return ev;
  });
  const filtered = evals.filter((ev, i) => {
    const d = dRows[i];
    if (input.eligible_only && !ev.summary.eligible) return false;
    if (input.min_spice !== undefined && d.spiceLevel < input.min_spice) return false;
    if (input.max_spice !== undefined && d.spiceLevel > input.max_spice) return false;
    if (maxPrice !== undefined && (input.max_price_exclusive ? d.pricePaise >= maxPrice : d.pricePaise > maxPrice)) return false;
    if (tokens.length && !tokens.every((t) => d.name.toLowerCase().includes(t))) return false;
    return true;
  });
  const notes: string[] = [];
  if (!status.acceptingOrders && status.reason) notes.push(`${status.reason}. Dishes are shown for reference only.`);
  if (crossCity) notes.push(crossCity);
  return {
    restaurant: projectRestaurant(r, status, travel),
    dishes: filtered.map((e) => e.summary),
    total_dishes: dRows.length,
    eligible_dishes: evals.filter((e) => e.summary.eligible).length,
    applied_policy: appliedPolicy(policy, user.profile.budgetPaise),
    notes: [...unverifiedAllergenNotes(policy), ...notes],
  };
}
