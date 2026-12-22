import { toPlainLabel, type DiscoverPick, type DiscoverResponse, type DiscoverRestaurant, type SearchRestaurantsInput } from '@twiggy/contracts';
import { loadUserContext, searchRestaurants, type CommerceContext, type Principal } from '@twiggy/commerce';
import { mealContext, preferred } from './genie/context.js';
import { usualFor } from './genie/memory.js';

/**
 * Read-only discovery aggregator for the homepage. It runs ONE search through
 * the same commerce function as the search_restaurants MCP tool (so every hard
 * filter, diet and allergen rule is enforced server-side), then ranks the
 * eligible dishes deterministically. No model calls.
 */

const baseName = (name: string) => name.replace(/\s+\((Regular|Large|Special|Combo)\)$/i, '').trim();
const DIET_REASON: Record<string, string> = {
  veg: 'Matches your vegetarian preference',
  jain: 'Jain-friendly, as you prefer',
  eggetarian: 'Fits your eggetarian preference',
};

export async function discover(ctx: CommerceContext, principal: Principal, input: SearchRestaurantsInput): Promise<DiscoverResponse> {
  const [search, user, usual] = await Promise.all([
    searchRestaurants(ctx, principal, { ...input, limit: 20, dishes_per_restaurant: 25, include_closed: true, cursor: undefined }),
    loadUserContext(ctx.db, principal.userId),
    usualFor(ctx.db, principal.userId),
  ]);
  // The provider request still populates the shared cache after the homepage deadline.
  const context = await Promise.race([
    mealContext(user.address?.city ?? '', ctx.now()).catch(() => null),
    new Promise<null>(resolve=>setTimeout(()=>resolve(null),650).unref()),
  ]);

  const restaurants: DiscoverRestaurant[] = search.results.map(({ matching_dishes, matching_dish_count, ...r }) => {
    const etas = matching_dishes.map((d) => d.eta_minutes).filter((e): e is number => e !== null);
    const prices = matching_dishes.map((d) => d.price);
    return {
      ...r,
      from_price: prices.length ? Math.min(...prices) : null,
      eta_min: etas.length ? Math.min(...etas) : null,
      eta_max: etas.length ? Math.max(...etas) : null,
      matching_dish_count,
      top_dish_id: matching_dishes[0]?.dish_id ?? null,
    };
  });

  const budget = search.applied_policy.budget_limit;
  type Candidate = DiscoverPick & { score: number; base: string };
  const candidates: Candidate[] = [];
  for (const r of search.results) {
    if (!r.accepting_orders) continue;
    for (const dish of r.matching_dishes) {
      if (!dish.eligible) continue;
      if (budget !== null && dish.price > budget) continue;
      const isUsual = !!usual && usual.dish === dish.dish_id;
      const fitsMoment = !!context && preferred(dish.name, context.match);
      const fitsMeal = !!context && preferred(dish.name, context.meal);
      const reasons: string[] = [];
      if (isUsual) reasons.push('From your previous orders');
      if (fitsMoment && context!.weather && context!.match !== context!.meal)
        reasons.push(context!.weather.rain ? 'Warm comfort for the rain' : `Suits ${context!.weather.temperature}°C today`);
      else if (fitsMeal) reasons.push(`A good ${context!.meal.toLowerCase()} pick`);
      if (dish.price < 300) reasons.push('Under ₹300');
      if (dish.eta_minutes !== null && dish.eta_minutes <= 30) reasons.push(`Arrives in about ${dish.eta_minutes} min`);
      if (dish.rating >= 4.5) reasons.push('Highly rated');
      if (DIET_REASON[search.applied_policy.diet]) reasons.push(DIET_REASON[search.applied_policy.diet]);
      const eta = dish.eta_minutes ?? 90;
      const score =
        dish.rating + r.rating * 0.3 + (isUsual ? 3 : 0) + (fitsMoment ? 0.8 : fitsMeal ? 0.5 : 0) + Math.max(0, 45 - eta) / 60;
      candidates.push({
        dish,
        restaurant: { restaurant_id: r.restaurant_id, name: toPlainLabel(r.name, 80), cuisine: r.cuisine },
        reasons,
        score,
        base: baseName(dish.name),
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.dish.price - b.dish.price || a.dish.dish_id.localeCompare(b.dish.dish_id));

  // Diversity: prefer distinct base dishes from distinct restaurants, then relax.
  const picks: Candidate[] = [];
  const LIMIT = 8;
  const passes: ((c: Candidate) => boolean)[] = [
    (c) => !picks.some((p) => p.base === c.base || p.restaurant.restaurant_id === c.restaurant.restaurant_id),
    (c) => !picks.some((p) => p.base === c.base),
    () => true,
  ];
  for (const pass of passes) {
    for (const c of candidates) {
      if (picks.length >= LIMIT) break;
      if (!picks.includes(c) && pass(c)) picks.push(c);
    }
  }

  return {
    city: user.address?.city ?? null,
    restaurants,
    picks: picks.map(({ dish, restaurant, reasons }) => ({ dish, restaurant, reasons })),
    applied_policy: search.applied_policy,
    notes: search.notes,
    usual: usual && candidates.some(c=>c.dish.dish_id===usual.dish && c.dish.restaurant_id===usual.restaurant) ? { dish_id: usual.dish, restaurant_id: usual.restaurant, name: usual.name, count: usual.count } : null,
  };
}
