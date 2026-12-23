import { nameMentions, type AddToCartInput, type CartView } from '@twiggy/contracts';
import { normalized, type Intent } from './language.js';
import type { Tools } from './tools.js';

type Limits = NonNullable<AddToCartInput['constraints']>;
type Selection = NonNullable<AddToCartInput['items']>[number];
type Line = { query: string; quantity: number };
type Bundle = { lines: Line[]; intent: Intent };
const countWords: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
};

export function parseBundle(raw: string): Bundle | 'clarify' | undefined {
  const text = normalized(raw)
    .replace(/^(?:please |bhai,? )/, '')
    .replace(/ please$/, '');
  const order = text.match(/^(?:order|get me|get|add|bring|i want)\s+(.+)$/);
  const hinglish = text.match(/^(.+?)\s+(?:mangwa do|mangao|add karo)$/);
  const bare = /^(?:a|an|one|two|three|four|five|ek|do|teen|\d+)\s/.test(text);
  // A leading amount in “900 ke andar” is a budget, never a portion count.
  if (!order && !hinglish && (!bare || /^\d+(?:\.\d{1,2})?\s+(?:ke (?:andar|neeche)|rupees?|minutes?)\b/.test(text)))
    return;
  const body = order?.[1] ?? hinglish?.[1] ?? text;
  const suffix = body.search(
    /(?:\s|,)+(?=(?:under|below|within|up to|budget|in \d+|(?:with )?(?:no|without|bina|avoid|excluding|allergic))\b|(?:₹\s*)?\d+(?:\.\d{1,2})?\s+ke (?:andar|neeche)\b)/,
  );
  const names = (suffix < 0 ? body : body.slice(0, suffix))
    .trim()
    .replace(/(?:,|\s+but)$/, '')
    .trim();
  if (!/\band\b|\baur\b|,/.test(names)) return;
  if (raw.includes('?') || /\b(?:not|never|don['’]t|do not|mat|nahi|nahin|or|ya|unless)\b/.test(text)) return 'clarify';
  const parts = names.replace(/,\s*(?:and|aur)\s+/g, ', ').split(/\s*(?:,|\band\b|\baur\b)\s*/);
  if (parts.length < 2 || parts.length > 3) return 'clarify';

  const lines: Line[] = [];
  let diet: Intent['diet'];
  for (const part of parts) {
    const match = part.match(/^(\d+|[a-z]+)\s+([a-z]+(?:[ -][a-z]+){0,5})$/);
    if (!match) return 'clarify';
    const quantity = Object.hasOwn(countWords, match[1]) ? countWords[match[1]] : Number(match[1]);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) return 'clarify';
    const dietWord = match[2].match(/^(jain|vegetarian|veg|eggetarian|nonveg)\s+/)?.[1];
    const lineDiet = dietWord === 'vegetarian' ? 'veg' : (dietWord as Intent['diet']);
    if (lineDiet && diet && lineDiet !== diet) return 'clarify';
    diet ??= lineDiet;
    if (/\b(?:vegan|halal|kosher|less|extra|spicy|mild)\b/.test(match[2])) return 'clarify';
    const query = match[2]
      .replace(/^(jain|vegetarian|veg|eggetarian|nonveg)\s+/, '')
      .trim()
      .replace(/\b(dosa|idli|samosa|lassi|biryani|vada|wrap|roll|paratha|uttapam|pizza)s\b/g, '$1');
    if (lines.some((line) => line.query === query)) return 'clarify';
    lines.push({ query, quantity });
  }

  const intent: Intent = { action: 'add', diet };
  let rest = suffix < 0 ? '' : body.slice(suffix).trim();
  while (rest) {
    rest = rest.replace(/^(?:(?:,|\bbut\b|\band\b|\bwith\b)\s*)+/, '').trim();
    if (!rest) break;
    const eta = rest.match(/^(?:within|in|under)\s+(\d+)\s*(?:minutes?|mins?)\b/);
    const rupees = rest.match(
      /^(under|below|within|up to|budget(?: of)?)\s*(?:₹|rs\.?)?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)(?:\s+rupees)?(?=$|[\s,])/,
    );
    const hindiBudget = rest.match(/^(?:₹\s*)?(\d+(?:\.\d{1,2})?)\s+ke (andar|neeche)\b/);
    if (eta && !intent.eta && Number(eta[1]) > 0) {
      intent.eta = Number(eta[1]);
      rest = rest.slice(eta[0].length).trim();
    } else if ((rupees || hindiBudget) && !intent.budget) {
      const amount = Number((rupees?.[2] ?? hindiBudget![1]).replaceAll(',', ''));
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return 'clarify';
      intent.budget = amount;
      intent.exclusive = rupees ? /^(under|below)$/.test(rupees[1]) : hindiBudget![2] === 'neeche';
      rest = rest.slice((rupees ?? hindiBudget)![0].length).trim();
    } else {
      const allergy = rest.match(
        /^(?:no|without|bina|avoid|excluding|allergic to)\s+([a-z][a-z ,_-]{0,100}?)(?=$|(?:\s|,)+(?:under|below|within|up to|budget|in \d+)\b)/,
      );
      if (!allergy || intent.exclusions) return 'clarify';
      const terms = allergy[1]
        .split(/\s*(?:,|\band\b|\baur\b)\s*/)
        .map((term) => term.trim())
        .filter(Boolean);
      if (!terms.length || terms.length > 15 || terms.some((term) => term.length > 40)) return 'clarify';
      intent.exclusions = terms;
      rest = rest.slice(allergy[0].length).trim();
    }
  }
  return { lines, intent };
}

export function totalFits(total: number, cap: number | null | undefined, exclusive = false): boolean {
  if (cap == null) return true;
  const paise = Math.round(total * 100);
  const limit = Math.round(cap * 100);
  return exclusive ? paise < limit : paise <= limit;
}

export async function planBundle(bundle: Bundle, cart: CartView, limits: Limits, tools: Tools) {
  const groups = [];
  let defaultBudget: number | null = null;
  for (const { query, quantity } of bundle.lines) {
    const result = await tools.call('search_restaurants', {
      query,
      diet: limits.diet,
      exclude_allergens: limits.exclude_allergens?.length ? limits.exclude_allergens : undefined,
      max_eta_minutes: limits.max_eta_minutes,
      limit: 20,
      dishes_per_restaurant: 25,
    });
    if (result.applied_policy.unverified_allergens.length) {
      return {
        unverified: true as const,
        reason:
          'The catalogue cannot verify these allergens: ' + result.applied_policy.unverified_allergens.join(', ') + '.',
      };
    }
    defaultBudget = result.applied_policy.budget_limit;
    const candidates = result.results
      .filter((r) => r.accepting_orders && (!cart.restaurant || r.restaurant_id === cart.restaurant.restaurant_id))
      .flatMap((r) => r.matching_dishes)
      .filter((d) => d.eligible && query.split(/[\s-]+/).every((word) => nameMentions(d.name, [word])))
      .sort((a, b) => a.price - b.price || b.rating - a.rating || a.dish_id.localeCompare(b.dish_id));
    if (!candidates.length)
      return {
        reason:
          'I couldn’t find an eligible match for ' +
          query +
          (cart.restaurant ? ' at ' + cart.restaurant.name : '') +
          '.',
      };
    groups.push({ quantity, candidates });
  }
  let best: { items: Selection[]; cost: number } | undefined;
  for (const restaurant of new Set(groups[0].candidates.map((d) => d.restaurant_id))) {
    const lines = groups.map(({ quantity, candidates }) => ({
      quantity,
      candidates: candidates.filter((d) => d.restaurant_id === restaurant),
    }));
    const visit = (items: Selection[], cost: number) => {
      if (best && cost >= best.cost) return;
      const total = cart.total + cost;
      if (
        !totalFits(total, limits.max_total, limits.max_total_exclusive) ||
        (!cart.constraints.over_budget_acknowledged && !totalFits(total, defaultBudget))
      )
        return;
      if (items.length === lines.length) {
        best = { items, cost };
        return;
      }
      const { candidates, quantity } = lines[items.length];
      for (const dish of candidates) {
        if (items.some((item) => item.dish_id === dish.dish_id)) continue;
        const existing = cart.items.filter((item) => item.dish_id === dish.dish_id);
        if (existing.some((item) => item.quantity + quantity > 50)) continue;
        visit([...items, { dish_id: dish.dish_id, quantity }], cost + dish.price * quantity);
      }
    };
    visit([], 0);
  }
  return best
    ? { items: best.items }
    : { reason: 'I couldn’t find the full combination at one restaurant within your budget and delivery limits.' };
}
