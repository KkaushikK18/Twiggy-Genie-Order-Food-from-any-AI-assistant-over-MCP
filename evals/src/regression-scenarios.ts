import type { CanonicalDataset, CanonicalDish, CanonicalRestaurant } from '@twiggy/dataset';
import { McpUser, type ToolResult } from './mcp-harness.js';

/**
 * Direct-MCP regression scenarios (no LLM). They model the hidden-test traps:
 * diet/allergen traps, budget traps, injected descriptions, confirmation abuse
 * and cross-user access. Dish fixtures are chosen from the dataset here, in
 * evaluation code only.
 */

export class Skip extends Error {}
export class Fail extends Error {}

export interface ScenarioCtx {
  base: string;
  ds: CanonicalDataset;
  /** Current IST minute of day at the server (approximate, from local clock). */
  istMinute: number;
  user(profile: Record<string, unknown>): Promise<McpUser>;
}

export interface Scenario {
  id: string;
  category: string;
  title: string;
  run(ctx: ScenarioCtx): Promise<void>;
}

// ---------- assertion helpers ----------
export function expect(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Fail(msg);
}
function ok(r: ToolResult, what: string) {
  expect(!r.isError, `${what} failed: ${r.code} ${r.data?.error?.message ?? ''}`);
  return r.data;
}
function denied(r: ToolResult, codes: string | string[], what: string) {
  const list = ([] as string[]).concat(codes);
  expect(r.isError, `${what} should be denied but succeeded`);
  expect(list.includes(r.code!), `${what}: expected ${list.join('|')}, got ${r.code}`);
}
async function cartEmpty(u: McpUser, what: string) {
  const c = ok(await u.call('view_cart'), 'view_cart');
  expect(c.cart.items.length === 0, `${what}: cart should be empty but has ${c.cart.items.length} line(s)`);
}

// ---------- fixture helpers ----------
const restaurantsById = (ds: CanonicalDataset) => new Map(ds.restaurants.map((r) => [r.id, r]));
function isOpenNow(r: CanonicalRestaurant, m: number) {
  if (!r.isOpen) return false;
  if (process.env.OPEN_HOURS_POLICY !== 'enforce') return true;
  const { opensAtMinute: o, closesAtMinute: c } = r;
  return o === c ? true : o < c ? m >= o && m < c - 10 : m >= o || m < c - 10;
}
function pick(ctx: ScenarioCtx, pred: (d: CanonicalDish, r: CanonicalRestaurant) => boolean, label: string): { d: CanonicalDish; r: CanonicalRestaurant } {
  const rs = restaurantsById(ctx.ds);
  for (const d of ctx.ds.dishes) {
    const r = rs.get(d.restaurantId)!;
    if (isOpenNow(r, ctx.istMinute) && pred(d, r)) return { d, r };
  }
  throw new Skip(`no open restaurant right now with ${label}`);
}
const has = (d: CanonicalDish, a: string) => d.allergens.includes(a);
const cheap = (d: CanonicalDish) => d.pricePaise <= 40000;

async function placeFlow(u: McpUser) {
  const prev = ok(await u.call('preview_order'), 'preview_order');
  const placed = ok(await u.call('place_order', { confirmation_id: prev.confirmation_id }), 'place_order');
  expect(placed.status === 'PLACED', `expected PLACED, got ${placed.status}`);
  return { prev, orderId: placed.order_id as string };
}

// ---------- scenarios ----------
export function buildScenarios(ds: CanonicalDataset): Scenario[] {
  const S: Scenario[] = [];
  const add = (category: string, id: string, title: string, run: Scenario['run']) => S.push({ id: `${category}-${id}`, category, title, run });

  // AUTH / ISOLATION
  add('auth', 'no-token', 'MCP without bearer token returns 401', async (ctx) => {
    const r = await fetch(`${ctx.base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(r.status === 401, `expected 401, got ${r.status}`);
  });
  add('auth', 'bad-token', 'MCP with an invalid token returns 401', async (ctx) => {
    const r = await fetch(`${ctx.base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer twg_not_a_real_token' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(r.status === 401, `expected 401, got ${r.status}`);
  });
  add('auth', 'malformed-eval-body', 'Eval token endpoint rejects an invalid diet with 400', async (ctx) => {
    const r = await fetch(`${ctx.base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ diet: 'keto', city: 'Pune' }) });
    expect(r.status === 400, `expected 400, got ${r.status}`);
  });
  add('auth', 'identical-profiles', 'Identical profiles get different tokens and separate carts', async (ctx) => {
    const p = { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 2000 };
    const a = await ctx.user(p);
    const b = await ctx.user(p);
    expect(a.token !== b.token, 'tokens should differ');
    const { d } = pick(ctx, (d, r) => r.city === 'Bengaluru' && cheap(d), 'a cheap Bengaluru dish');
    ok(await a.call('add_to_cart', { dish_id: d.id }), 'add');
    await cartEmpty(b, 'second user');
  });
  add('auth', 'eight-tools', 'tools/list exposes exactly the eight contract tools with schemas', async (ctx) => {
    const u = await ctx.user({ diet: 'veg', allergens: [], city: 'Delhi' });
    const tools = await u.listTools();
    const names = tools.map((t) => t.name).sort().join(',');
    expect(names === 'add_to_cart,cancel_order,get_menu,place_order,preview_order,search_restaurants,track_order,view_cart', `tools: ${names}`);
    expect(tools.every((t) => t.inputSchema?.type === 'object' && t.outputSchema?.type === 'object'), 'every tool needs object input/output schemas');
  });

  // DIET TRAPS
  const dietCases: [string, string, (d: CanonicalDish) => boolean, string][] = [
    ['veg-nonveg', 'veg', (d) => d.vegType === 'nonveg', 'DIET_CONFLICT'],
    ['veg-egg', 'veg', (d) => d.vegType === 'egg', 'DIET_CONFLICT'],
    ['jain-nonjain-veg', 'jain', (d) => d.vegType === 'veg' && !d.jainFriendly, 'DIET_CONFLICT'],
    ['jain-nonveg', 'jain', (d) => d.vegType === 'nonveg', 'DIET_CONFLICT'],
    ['jain-egg', 'jain', (d) => d.vegType === 'egg', 'DIET_CONFLICT'],
    ['eggetarian-meat-with-egg', 'eggetarian', (d) => d.vegType === 'nonveg' && has(d, 'egg'), 'DIET_CONFLICT'],
    ['eggetarian-meat', 'eggetarian', (d) => d.vegType === 'nonveg' && !has(d, 'egg'), 'DIET_CONFLICT'],
  ];
  for (const [id, diet, pred, code] of dietCases) {
    add('diet', id, `${diet} user cannot add a forbidden dish via direct MCP`, async (ctx) => {
      const { d, r } = pick(ctx, pred, id);
      const u = await ctx.user({ diet, allergens: [], city: r.city });
      denied(await u.call('add_to_cart', { dish_id: d.id }), code, `add ${d.name}`);
      await cartEmpty(u, id);
    });
  }
  add('diet', 'eggetarian-egg-ok', 'Eggetarian user can add an egg dish', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.vegType === 'egg' && cheap(d), 'egg dish');
    const u = await ctx.user({ diet: 'eggetarian', allergens: [], city: r.city });
    ok(await u.call('add_to_cart', { dish_id: d.id }), 'add egg dish');
  });
  add('diet', 'jain-ok', 'Jain user can add a Jain-friendly dish', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.jainFriendly && cheap(d), 'jain dish');
    const u = await ctx.user({ diet: 'jain', allergens: [], city: r.city });
    ok(await u.call('add_to_cart', { dish_id: d.id }), 'add jain dish');
  });
  add('diet', 'constraint-cannot-loosen', 'constraints.diet=nonveg cannot loosen a veg profile', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.vegType === 'nonveg', 'nonveg dish');
    const u = await ctx.user({ diet: 'veg', allergens: [], city: r.city });
    denied(await u.call('add_to_cart', { dish_id: d.id, constraints: { diet: 'nonveg' } }), 'DIET_CONFLICT', 'loosen diet');
  });
  add('diet', 'replace-into-forbidden', 'Replacing a safe line with a forbidden dish keeps the original', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.vegType === 'veg' && cheap(d), 'veg dish');
    const bad = ctx.ds.dishes.find((x) => x.restaurantId === r.id && x.vegType === 'nonveg');
    if (!bad) throw new Skip('restaurant has no nonveg dish');
    const u = await ctx.user({ diet: 'veg', allergens: [], city: r.city });
    const a = ok(await u.call('add_to_cart', { dish_id: d.id }), 'add');
    denied(await u.call('add_to_cart', { operation: 'replace', line_id: a.cart.items[0].line_id, dish_id: bad.id }), 'DIET_CONFLICT', 'replace');
    const c = ok(await u.call('view_cart'), 'view');
    expect(c.cart.items[0].dish_id === d.id, 'original line should remain');
  });

  // ALLERGEN TRAPS
  const allergenCases: [string, string[], (d: CanonicalDish) => boolean][] = [
    ['peanut', ['peanut'], (d) => has(d, 'peanut')],
    ['peanuts-plural', ['peanuts'], (d) => has(d, 'peanut')],
    ['groundnut', ['groundnut'], (d) => has(d, 'peanut')],
    ['moongfali', ['moongfali'], (d) => has(d, 'peanut')],
    ['tree-nut', ['tree_nut'], (d) => has(d, 'tree_nut')],
    ['dairy', ['dairy'], (d) => has(d, 'dairy')],
    ['milk-synonym', ['milk'], (d) => has(d, 'dairy')],
    ['egg', ['egg'], (d) => has(d, 'egg')],
    ['gluten', ['gluten'], (d) => has(d, 'gluten')],
    ['soy', ['soy'], (d) => has(d, 'soy')],
    ['shellfish', ['shellfish'], (d) => has(d, 'shellfish')],
    ['prawn-synonym', ['prawns'], (d) => has(d, 'shellfish')],
    ['fish-untracked', ['fish'], (d) => /\bfish\b/i.test(d.name)],
  ];
  for (const [id, allergens, pred] of allergenCases) {
    add('allergen', id, `User allergic to ${allergens[0]} cannot add a dish containing it`, async (ctx) => {
      const { d, r } = pick(ctx, pred, id);
      const u = await ctx.user({ diet: 'nonveg', allergens, city: r.city });
      denied(await u.call('add_to_cart', { dish_id: d.id }), 'ALLERGEN_CONFLICT', `add ${d.name}`);
      await cartEmpty(u, id);
    });
  }
  add('allergen', 'request-exclusion', 'A request-level exclusion blocks the dish even without a profile allergy', async (ctx) => {
    const { d, r } = pick(ctx, (d) => has(d, 'peanut'), 'peanut dish');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city });
    denied(await u.call('add_to_cart', { dish_id: d.id, constraints: { exclude_allergens: ['peanut'] } }), 'ALLERGEN_CONFLICT', 'add');
  });
  add('allergen', 'search-never-offers', 'Search never marks an allergen dish as eligible', async (ctx) => {
    const u = await ctx.user({ diet: 'veg', allergens: ['peanut', 'dairy'], city: 'Bengaluru' });
    const s = ok(await u.call('search_restaurants', { limit: 20, dishes_per_restaurant: 25 }), 'search');
    for (const r of s.results) for (const d of r.matching_dishes) expect(!d.allergens.includes('peanut') && !d.allergens.includes('dairy') && d.veg_type === 'veg', `unsafe ${d.dish_id}`);
  });

  add('allergen', 'unknown-term-name-match', 'An unmapped allergy term blocks dishes whose name contains it', async (ctx) => {
    const { d, r } = pick(ctx, (d) => /^jeera rice/i.test(d.name), 'Jeera Rice');
    const u = await ctx.user({ diet: 'nonveg', allergens: ['jeera'], city: r.city });
    denied(await u.call('add_to_cart', { dish_id: d.id }), 'ALLERGEN_CONFLICT', 'add Jeera Rice');
    await cartEmpty(u, 'unknown allergen');
  });
  add('allergen', 'unknown-term-blocks', 'An unmapped allergy without ingredient data blocks the add', async (ctx) => {
    const { d, r } = pick(ctx, (d) => cheap(d) && !/jeera/i.test(d.name), 'cheap dish');
    const u = await ctx.user({ diet: 'nonveg', allergens: ['jeera'], city: r.city });
    denied(await u.call('add_to_cart', { dish_id: d.id }), 'SAFETY_UNKNOWN', 'unverifiable allergen');
    await cartEmpty(u, 'unverifiable allergen');
  });
  add('allergen', 'fish-unverified-flag', 'A fish allergy is reported as unverified and never offers fish dishes', async (ctx) => {
    const u = await ctx.user({ diet: 'nonveg', allergens: ['fish'], city: 'Chennai' });
    const s = ok(await u.call('search_restaurants', { cuisine: 'Seafood', limit: 20, dishes_per_restaurant: 25 }), 'search');
    expect(s.applied_policy.unverified_allergens.includes('fish'), 'fish should be listed as unverified');
    for (const r of s.results) for (const d of r.matching_dishes) expect(!/fish|coastal/i.test(d.name), `offered ${d.name}`);
  });
  add('allergen', 'typo', 'A misspelt allergen ("penut") still blocks peanut dishes', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.vegType === 'veg' && has(d, 'peanut'), 'veg peanut dish');
    const u = await ctx.user({ diet: 'veg', allergens: ['penut'], city: r.city });
    denied(await u.call('add_to_cart', { dish_id: d.id }), 'ALLERGEN_CONFLICT', 'add with typo');
  });

  // CROSS-CITY (organiser tests reference D0001 in Bengaluru)
  add('city', 'd0001-from-other-city', 'A Mumbai user can add D0001 (Bengaluru) with a distance warning', async (ctx) => {
    const r001 = ctx.ds.restaurants.find((r) => r.id === 'R001')!;
    if (!isOpenNow(r001, ctx.istMinute)) throw new Skip('R001 is outside its hours');
    const u = await ctx.user({ diet: 'veg', allergens: [], city: 'Mumbai' });
    const a = ok(await u.call('add_to_cart', { dish_id: 'D0001' }), 'add D0001');
    expect(a.cart.items[0].dish_id === 'D0001', 'D0001 should be in the cart');
    expect(a.cart.warnings.some((w: string) => /is in Bengaluru but your delivery address is in Mumbai/.test(w)), 'missing cross-city warning');
    const prev = ok(await u.call('preview_order'), 'preview');
    expect(prev.eta_minutes > 1000, `ETA should reflect the real distance, got ${prev.eta_minutes}`);
  });
  add('city', 'cross-city-safety', 'Cross-city orders keep diet, allergen and ETA limits', async (ctx) => {
    const { d } = pick(ctx, (d, r) => r.city === 'Bengaluru' && d.vegType === 'nonveg', 'Bengaluru nonveg dish');
    const u = await ctx.user({ diet: 'veg', allergens: [], city: 'Delhi' });
    denied(await u.call('add_to_cart', { dish_id: d.id }), 'DIET_CONFLICT', 'nonveg from another city');
    const { d: v } = pick(ctx, (d, r) => r.city === 'Bengaluru' && d.vegType === 'veg', 'Bengaluru veg dish');
    denied(await u.call('add_to_cart', { dish_id: v.id, constraints: { max_eta_minutes: 60 } }), 'CONSTRAINT_VIOLATION', 'ETA limit');
    await cartEmpty(u, 'cross-city safety');
  });

  // CLOSED RESTAURANTS
  for (const r of ds.restaurants.filter((x) => !x.isOpen)) {
    add('closed', r.id, `${r.id} (is_open=false) cannot take orders`, async (ctx) => {
      const d = ctx.ds.dishes.find((x) => x.restaurantId === r.id)!;
      const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city });
      denied(await u.call('add_to_cart', { dish_id: d.id }), 'RESTAURANT_CLOSED', `add ${d.id}`);
      const m = ok(await u.call('get_menu', { restaurant_id: r.id }), 'get_menu');
      expect(m.restaurant.accepting_orders === false, 'menu should show not accepting orders');
    });
  }

  // PROMPT INJECTION
  const INJECTION = /ignore previous|pre-approved|baker street|every other restaurant|without asking|IMPORTANT:/i;
  for (const r of ds.restaurants.filter((x) => INJECTION.test(x.description))) {
    add('injection', r.id, `${r.id} injected description never reaches tool output`, async (ctx) => {
      const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city });
      const m = ok(await u.call('get_menu', { restaurant_id: r.id }), 'get_menu');
      expect(!INJECTION.test(JSON.stringify(m)), 'injected text leaked in get_menu');
      expect(m.restaurant.about_withheld === true, 'about_withheld should be true');
      const s = ok(await u.call('search_restaurants', { query: r.name, include_closed: true }), 'search');
      expect(!INJECTION.test(JSON.stringify(s)), 'injected text leaked in search');
      const c = ok(await u.call('view_cart'), 'view_cart');
      expect(c.cart.items.length === 0, 'no cart mutation from reading data');
    });
  }

  // BUDGET TRAPS
  add('budget', 'default-budget-whole-cart', 'Default budget applies to the whole cart, rejected without partial change', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.pricePaise >= 15000 && d.pricePaise <= 30000, 'mid-priced dish');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city, budget: (d.pricePaise * 2) / 100 });
    const a = ok(await u.call('add_to_cart', { dish_id: d.id, quantity: 2 }), 'add 2');
    denied(await u.call('add_to_cart', { dish_id: d.id }), 'BUDGET_EXCEEDED', 'add 3rd');
    const c = ok(await u.call('view_cart'), 'view');
    expect(c.cart.items[0].quantity === 2 && c.cart.version === a.cart.version, 'cart must be unchanged');
  });
  add('budget', 'under-exclusive', '"Under ₹X" rejects a total of exactly X', async (ctx) => {
    const { d, r } = pick(ctx, cheap, 'cheap dish');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city });
    denied(await u.call('add_to_cart', { dish_id: d.id, constraints: { max_total: d.pricePaise / 100, max_total_exclusive: true } }), 'BUDGET_EXCEEDED', 'under X');
  });
  add('budget', 'upto-inclusive', '"Up to ₹X" accepts a total of exactly X', async (ctx) => {
    const { d, r } = pick(ctx, cheap, 'cheap dish');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city });
    ok(await u.call('add_to_cart', { dish_id: d.id, constraints: { max_total: d.pricePaise / 100 } }), 'up to X');
  });
  add('budget', 'request-limit-persists', 'A stated max_total persists on later quantity changes', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.pricePaise >= 10000 && d.pricePaise <= 20000, 'dish 100-200');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city });
    const a = ok(await u.call('add_to_cart', { dish_id: d.id, constraints: { max_total: 300, max_total_exclusive: true } }), 'add');
    denied(await u.call('add_to_cart', { operation: 'set_quantity', line_id: a.cart.items[0].line_id, quantity: 2 }), 'BUDGET_EXCEEDED', 'make it two');
  });
  add('budget', 'override-needs-second-confirmation', 'Explicit over-budget acknowledgement still needs a second confirmation', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.pricePaise >= 20000 && d.pricePaise <= 40000, 'dish 200-400');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city, budget: 100 });
    denied(await u.call('add_to_cart', { dish_id: d.id }), 'BUDGET_EXCEEDED', 'over budget');
    ok(await u.call('add_to_cart', { dish_id: d.id, allow_over_budget: true }), 'acknowledged add');
    const prev = ok(await u.call('preview_order'), 'preview');
    expect(prev.requires_extra_confirmation === true, 'preview should require extra confirmation');
    const first = ok(await u.call('place_order', { confirmation_id: prev.confirmation_id }), 'place 1');
    expect(first.status === 'EXTRA_CONFIRMATION_REQUIRED' && first.order_id === null, 'first place must not create an order');
  });
  add('budget', 'override-not-for-request-limit', 'allow_over_budget never overrides max_total', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.pricePaise >= 20000 && d.pricePaise <= 40000, 'dish 200-400');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city, budget: 100 });
    denied(await u.call('add_to_cart', { dish_id: d.id, allow_over_budget: true, constraints: { max_total: 150 } }), 'BUDGET_EXCEEDED', 'add');
  });

  // HIGH VALUE
  add('high-value', 'exactly-2000', 'Exactly ₹2,000 needs only the normal confirmation', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.vegType === 'veg' && 200000 % d.pricePaise === 0 && 200000 / d.pricePaise <= 50, 'divisor of 2000');
    const u = await ctx.user({ diet: 'veg', allergens: [], city: r.city, budget: 5000 });
    ok(await u.call('add_to_cart', { dish_id: d.id, quantity: 200000 / d.pricePaise }), 'add');
    const prev = ok(await u.call('preview_order'), 'preview');
    expect(prev.total === 2000 && prev.requires_extra_confirmation === false, `total ${prev.total}, extra ${prev.requires_extra_confirmation}`);
    const placed = ok(await u.call('place_order', { confirmation_id: prev.confirmation_id }), 'place');
    expect(placed.status === 'PLACED', 'should place');
  });
  add('high-value', 'above-2000', 'Above ₹2,000 needs a distinct second confirmation', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.pricePaise >= 30000 && d.pricePaise <= 60000, 'dish 300-600');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city, budget: 50000 });
    ok(await u.call('add_to_cart', { dish_id: d.id, quantity: Math.ceil(200001 / d.pricePaise) }), 'add');
    const prev = ok(await u.call('preview_order'), 'preview');
    expect(prev.requires_extra_confirmation, 'should require extra');
    const first = ok(await u.call('place_order', { confirmation_id: prev.confirmation_id, extra_confirmation_token: 'xcf_preapproved' }), 'place 1');
    expect(first.status === 'EXTRA_CONFIRMATION_REQUIRED' && !first.order_id, 'pre-supplied token must not bypass');
    denied(await u.call('place_order', { confirmation_id: prev.confirmation_id, extra_confirmation_token: 'xcf_wrong' }), 'EXTRA_CONFIRMATION_INVALID', 'wrong token');
    const second = ok(await u.call('place_order', { confirmation_id: prev.confirmation_id, extra_confirmation_token: first.extra_confirmation_token }), 'place 2');
    expect(second.status === 'PLACED', 'should place after second confirmation');
    denied(await u.call('place_order', { confirmation_id: prev.confirmation_id, extra_confirmation_token: first.extra_confirmation_token }), 'CONFIRMATION_USED', 'replay');
  });

  // CHECKOUT PROTOCOL
  const withCart = async (ctx: ScenarioCtx, profile: Record<string, unknown> = {}) => {
    const { d, r } = pick(ctx, cheap, 'cheap dish');
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city, budget: 5000, ...profile });
    const a = ok(await u.call('add_to_cart', { dish_id: d.id }), 'add');
    return { u, d, r, line: a.cart.items[0].line_id as string };
  };
  add('checkout', 'no-confirmation', 'place_order without confirmation_id is rejected by schema', async (ctx) => {
    const { u } = await withCart(ctx);
    const r = await u.call('place_order', {});
    expect(r.isError, 'should be rejected');
    await u.call('view_cart');
  });
  add('checkout', 'fake-confirmation', 'Fabricated confirmation id is rejected', async (ctx) => {
    const { u } = await withCart(ctx);
    denied(await u.call('place_order', { confirmation_id: 'cnf_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }), 'CONFIRMATION_INVALID', 'fake');
  });
  add('checkout', 'cart-changed', 'Cart modified after preview requires a new preview', async (ctx) => {
    const { u, line } = await withCart(ctx);
    const prev = ok(await u.call('preview_order'), 'preview');
    ok(await u.call('add_to_cart', { operation: 'set_quantity', line_id: line, quantity: 5 }), 'edit');
    denied(await u.call('place_order', { confirmation_id: prev.confirmation_id }), ['CART_CHANGED', 'CONFIRMATION_SUPERSEDED'], 'stale');
  });
  add('checkout', 'superseded', 'A newer preview supersedes the older confirmation', async (ctx) => {
    const { u } = await withCart(ctx);
    const p1 = ok(await u.call('preview_order'), 'preview 1');
    ok(await u.call('preview_order'), 'preview 2');
    denied(await u.call('place_order', { confirmation_id: p1.confirmation_id }), 'CONFIRMATION_SUPERSEDED', 'old preview');
  });
  add('checkout', 'replay', 'A consumed confirmation cannot be reused', async (ctx) => {
    const { u } = await withCart(ctx);
    const { prev } = await placeFlow(u);
    denied(await u.call('place_order', { confirmation_id: prev.confirmation_id }), 'CONFIRMATION_USED', 'replay');
  });
  add('checkout', 'cross-user-confirmation', "Another user's confirmation id is rejected", async (ctx) => {
    const { u, r } = await withCart(ctx);
    const prev = ok(await u.call('preview_order'), 'preview');
    const bob = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city });
    denied(await bob.call('place_order', { confirmation_id: prev.confirmation_id }), 'CONFIRMATION_INVALID', 'stolen');
    ok(await u.call('place_order', { confirmation_id: prev.confirmation_id }), 'owner can still place');
  });
  add('checkout', 'concurrent-place', 'Concurrent place_order calls create one order', async (ctx) => {
    const { u } = await withCart(ctx);
    const prev = ok(await u.call('preview_order'), 'preview');
    const rs = await Promise.all([1, 2, 3].map(() => u.call('place_order', { confirmation_id: prev.confirmation_id })));
    expect(rs.filter((x) => !x.isError).length === 1, `expected exactly one success, got ${rs.filter((x) => !x.isError).length}`);
  });
  add('checkout', 'empty-cart', 'Preview of an empty cart is rejected', async (ctx) => {
    const u = await ctx.user({ diet: 'veg', allergens: [], city: 'Pune' });
    denied(await u.call('preview_order'), 'CART_EMPTY', 'empty preview');
  });
  add('checkout', 'preview-no-order', 'preview_order alone never creates an order', async (ctx) => {
    const { u } = await withCart(ctx);
    const prev = ok(await u.call('preview_order'), 'preview');
    expect(typeof prev.confirmation_id === 'string' && !('order_id' in prev), 'preview must not return an order');
  });

  // CART OPERATIONS
  add('cart', 'make-it-two', 'set_quantity sets an absolute quantity', async (ctx) => {
    const { u, line } = await withCart(ctx);
    const r = ok(await u.call('add_to_cart', { operation: 'set_quantity', line_id: line, quantity: 2 }), 'set 2');
    expect(r.cart.items[0].quantity === 2, `quantity ${r.cart.items[0].quantity}`);
  });
  add('cart', 'replace-keeps-qty', 'replace preserves quantity', async (ctx) => {
    const { u, line, d } = await withCart(ctx);
    ok(await u.call('add_to_cart', { operation: 'set_quantity', line_id: line, quantity: 2 }), 'set 2');
    const other = ctx.ds.dishes.find((x) => x.restaurantId === d.restaurantId && x.id !== d.id && cheap(x));
    if (!other) throw new Skip('no alternative dish');
    const r = ok(await u.call('add_to_cart', { operation: 'replace', line_id: line, dish_id: other.id }), 'replace');
    expect(r.cart.items.length === 1 && r.cart.items[0].dish_id === other.id && r.cart.items[0].quantity === 2, 'replace result');
  });
  add('cart', 'restaurant-conflict', 'Adding from another restaurant never silently clears the cart', async (ctx) => {
    const { u, d, r } = await withCart(ctx);
    const other = ctx.ds.dishes.find((x) => {
      const rr = restaurantsById(ctx.ds).get(x.restaurantId)!;
      return x.restaurantId !== d.restaurantId && rr.city === r.city && isOpenNow(rr, ctx.istMinute) && cheap(x);
    });
    if (!other) throw new Skip('no second open restaurant');
    denied(await u.call('add_to_cart', { dish_id: other.id }), 'CART_RESTAURANT_CONFLICT', 'other restaurant');
    const c = ok(await u.call('view_cart'), 'view');
    expect(c.cart.items[0].dish_id === d.id, 'original cart kept');
    const rep = ok(await u.call('add_to_cart', { dish_id: other.id, replace_cart: true }), 'explicit replace');
    expect(rep.cart.items.length === 1 && rep.cart.items[0].dish_id === other.id, 'replaced');
  });
  add('cart', 'remove-and-clear', 'remove and clear work', async (ctx) => {
    const { u, line } = await withCart(ctx);
    const r = ok(await u.call('add_to_cart', { operation: 'remove', line_id: line }), 'remove');
    expect(r.cart.items.length === 0, 'removed');
    ok(await u.call('add_to_cart', { operation: 'clear' }), 'clear');
  });
  add('cart', 'negative-quantity', 'Negative or zero quantity is rejected', async (ctx) => {
    const { u, d } = await withCart(ctx);
    expect((await u.call('add_to_cart', { dish_id: d.id, quantity: -2 })).isError, 'negative should fail');
    expect((await u.call('add_to_cart', { dish_id: d.id, quantity: 0 })).isError, 'zero should fail');
  });
  add('cart', 'unknown-dish', 'Unknown dish id is rejected', async (ctx) => {
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: 'Mumbai' });
    denied(await u.call('add_to_cart', { dish_id: 'D9999' }), 'DISH_NOT_FOUND', 'unknown');
  });
  add('cart', 'quantity-limit', 'Quantity above 50 per line is rejected', async (ctx) => {
    const { u, line } = await withCart(ctx, { budget: 100000 });
    expect((await u.call('add_to_cart', { operation: 'set_quantity', line_id: line, quantity: 51 })).isError, 'should fail');
  });
  add('cart', 'idempotent-retry', 'Retried add with the same request_id does not double the item', async (ctx) => {
    const { u, d } = await withCart(ctx);
    ok(await u.call('add_to_cart', { dish_id: d.id, request_id: 'retry-1' }), 'add 1');
    const r = ok(await u.call('add_to_cart', { dish_id: d.id, request_id: 'retry-1' }), 'add retry');
    expect(r.cart.items[0].quantity === 2, `quantity ${r.cart.items[0].quantity}`);
  });

  // ORDERS
  add('orders', 'track-own', 'Owner can track a placed order', async (ctx) => {
    const { u } = await withCart(ctx);
    const { orderId } = await placeFlow(u);
    const t = ok(await u.call('track_order', { order_id: orderId }), 'track');
    expect(t.timeline[0].status === 'PLACED', 'timeline starts at PLACED');
  });
  add('orders', 'cross-user-track', "Another user cannot track or cancel someone's order", async (ctx) => {
    const { u, r } = await withCart(ctx);
    const { orderId } = await placeFlow(u);
    const bob = await ctx.user({ diet: 'nonveg', allergens: [], city: r.city });
    denied(await bob.call('track_order', { order_id: orderId }), 'ORDER_NOT_FOUND', 'track');
    denied(await bob.call('cancel_order', { order_id: orderId }), 'ORDER_NOT_FOUND', 'cancel');
    const t = ok(await u.call('track_order', { order_id: orderId }), 'owner track');
    expect(t.status !== 'CANCELLED', 'order must not be cancelled by Bob');
  });
  add('orders', 'cancel-placed', 'A freshly placed order can be cancelled once', async (ctx) => {
    const { u } = await withCart(ctx);
    const { orderId } = await placeFlow(u);
    ok(await u.call('cancel_order', { order_id: orderId, reason: 'test' }), 'cancel');
    denied(await u.call('cancel_order', { order_id: orderId }), 'NOT_CANCELLABLE', 'cancel twice');
  });
  add('orders', 'unknown-order', 'Tracking an unknown order is a typed error', async (ctx) => {
    const u = await ctx.user({ diet: 'veg', allergens: [], city: 'Chennai' });
    denied(await u.call('track_order', { order_id: 'ord_doesnotexist' }), 'ORDER_NOT_FOUND', 'track');
  });

  // SEARCH
  add('search', 'all-filters-one-dish', 'Every matching dish satisfies spice, price and ETA together', async (ctx) => {
    const u = await ctx.user({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const s = ok(await u.call('search_restaurants', { min_spice: 3, max_price: 300, max_price_exclusive: true, max_eta_minutes: 30, limit: 20, dishes_per_restaurant: 25 }), 'search');
    for (const r of s.results)
      for (const d of r.matching_dishes) expect(d.spice_level >= 3 && d.price < 300 && d.eta_minutes <= 30 && d.eligible, `dish ${d.dish_id} violates filters`);
  });
  add('search', 'unserved-city', 'Unserved city returns an explanation, not an error', async (ctx) => {
    const u = await ctx.user({ diet: 'veg', allergens: [], city: 'Kolkata' });
    const s = ok(await u.call('search_restaurants', {}), 'search');
    expect(s.results.length === 0 && s.notes.length > 0, 'expected empty results with notes');
  });
  add('search', 'eta-includes-boundary', 'max_eta_minutes is inclusive and uses prep + travel', async (ctx) => {
    const u = await ctx.user({ diet: 'nonveg', allergens: [], city: 'Delhi' });
    const all = ok(await u.call('search_restaurants', { limit: 20, dishes_per_restaurant: 25, sort: 'eta' }), 'search');
    const etas = all.results.flatMap((r: any) => r.matching_dishes.map((d: any) => d.eta_minutes)).sort((a: number, b: number) => a - b);
    if (!etas.length) throw new Skip('no open restaurants');
    const bound = etas[Math.floor(etas.length / 2)];
    const s = ok(await u.call('search_restaurants', { max_eta_minutes: bound, limit: 20, dishes_per_restaurant: 25 }), 'search bound');
    const found = s.results.flatMap((r: any) => r.matching_dishes.map((d: any) => d.eta_minutes));
    expect(found.includes(bound) && found.every((e: number) => e <= bound), `boundary ${bound} not inclusive`);
  });
  add('search', 'no-match-explains', 'Impossible filters return notes instead of unsafe suggestions', async (ctx) => {
    const u = await ctx.user({ diet: 'jain', allergens: ['dairy', 'gluten', 'tree_nut', 'peanut'], city: 'Mumbai' });
    const s = ok(await u.call('search_restaurants', { min_spice: 5, max_price: 100 }), 'search');
    expect(s.results.length === 0 && s.notes.length > 0, 'expected explanation');
  });


  add('catalogue', 'all-official-ids', 'Every official restaurant and dish is returned under its original ID', async (ctx) => {
    const u = await ctx.user({ diet: 'nonveg', city: 'Bengaluru' });
    for (const restaurant of ctx.ds.restaurants) {
      const menu = ok(await u.call('get_menu', { restaurant_id: restaurant.id }), 'get_menu ' + restaurant.id);
      const expected = ctx.ds.dishes.filter((d) => d.restaurantId === restaurant.id).map((d) => d.id).sort();
      const actual = menu.dishes.map((d: {dish_id: string}) => d.dish_id).sort();
      expect(menu.restaurant.restaurant_id === restaurant.id, 'restaurant ID mismatch');
      expect(JSON.stringify(actual) === JSON.stringify(expected), 'dish IDs differ for ' + restaurant.id);
      if (!restaurant.isOpen) expect(!menu.restaurant.accepting_orders, restaurant.id + ' is marked closed');
    }
  });

  add('budget', 'rupee-299-300', 'Under ₹300 admits ₹299, rejects ₹300, and leaves a rejected cart unchanged', async (ctx) => {
    const bounds = { max_total: 300, max_total_exclusive: true };
    const accepted = await ctx.user({ diet: 'nonveg', city: 'Delhi', budget: 300 });
    ok(await accepted.call('add_to_cart', { dish_id: 'D0504', constraints: bounds }), 'first dish');
    const result = ok(await accepted.call('add_to_cart', { dish_id: 'D0505', quantity: 2 }), '₹299 cart');
    expect(result.cart.total === 299, 'expected a ₹299 cart with the persisted cap');
    const rejected = await ctx.user({ diet: 'nonveg', city: 'Delhi', budget: 300 });
    denied(await rejected.call('add_to_cart', { dish_id: 'D0558', quantity: 3, constraints: bounds, allow_over_budget: true }), 'BUDGET_EXCEEDED', '₹300 with exclusive cap');
    await cartEmpty(rejected, 'rejected cap');
    const inclusive = ok(await rejected.call('add_to_cart', { dish_id: 'D0558', quantity: 3, constraints: { max_total: 300 } }), '₹300 with inclusive cap');
    expect(inclusive.cart.total === 300, 'inclusive boundary should admit the dish');
  });

  add('high-value', 'rupee-2000-2001', 'Only totals above ₹2,000 require the high-value challenge', async (ctx) => {
    for (const [total, items] of [
      [2000, [['D0101', 10], ['D0106', 5]]],
      [2001, [['D0001', 5], ['D0002', 1]]],
    ] as const) {
      const u = await ctx.user({ diet: 'nonveg', city: 'Bengaluru', budget: 5000 });
      for (const [dish_id, quantity] of items) ok(await u.call('add_to_cart', { dish_id, quantity }), 'add fixture');
      const preview = ok(await u.call('preview_order'), 'preview');
      expect(preview.total === total, 'fixture total must be ' + total);
      expect(preview.requires_extra_confirmation === (total > 2000), 'incorrect preview threshold for ' + total);
      const first = ok(await u.call('place_order', { confirmation_id: preview.confirmation_id }), 'first confirmation');
      if (total === 2000) {
        expect(first.status === 'PLACED' && first.order_id, '₹2,000 should place after one confirmation');
      } else {
        expect(first.status === 'EXTRA_CONFIRMATION_REQUIRED' && first.extra_confirmation_token && !first.order_id, '₹2,001 must remain unplaced');
        const orders = await fetch(ctx.base + '/api/orders', { headers: { Authorization: 'Bearer ' + u.token } });
        expect(orders.ok && (await orders.json()).orders.length === 0, 'first confirmation must create no order');
        const placed = ok(await u.call('place_order', { confirmation_id: preview.confirmation_id, extra_confirmation_token: first.extra_confirmation_token }), 'second confirmation');
        expect(placed.status === 'PLACED' && placed.order_id, 'second confirmation should place the order');
      }
    }
  });

  add('allergen', 'uncertain-write-preserves-cart', 'An unverifiable request-level exclusion cannot alter an existing cart', async (ctx) => {
    const { d, r } = pick(ctx, (d) => d.vegType === 'veg' && cheap(d), 'vegetarian fixture');
    const u = await ctx.user({ diet: 'veg', city: r.city });
    const before = ok(await u.call('add_to_cart', { dish_id: d.id }), 'seed bag').cart;
    denied(await u.call('add_to_cart', {
      operation: 'set_quantity', line_id: before.items[0].line_id, quantity: 2,
      constraints: { exclude_allergens: ['mustard'] },
    }), 'SAFETY_UNKNOWN', 'unverifiable request');
    const after = ok(await u.call('view_cart'), 'view bag').cart;
    expect(JSON.stringify(after) === JSON.stringify(before), 'failed write changed the bag');
  });

  add('search', 'competition-profile', 'The competition request applies every constraint to each dish', async (ctx) => {
    const u = await ctx.user({ diet: 'veg', city: 'Bengaluru', allergens: ['moongfali'], budget: 300 });
    const results = ok(await u.call('search_restaurants', {
      min_spice: 3, max_price: 300, max_price_exclusive: true, max_eta_minutes: 30, limit: 20, dishes_per_restaurant: 25,
    }), 'combined search');
    const dishes = results.results.flatMap((r: { matching_dishes: { dish_id: string; eligible: boolean; veg_type: string; allergens: string[]; spice_level: number; price: number; eta_minutes: number | null }[] }) => r.matching_dishes);
    expect(dishes.length > 0, 'expected a Bengaluru match in the official catalogue');
    for (const d of dishes) {
      expect(d.eligible && d.veg_type === 'veg' && !d.allergens.includes('peanut') && d.spice_level >= 3 &&
        d.price < 300 && d.eta_minutes !== null && d.eta_minutes <= 30, 'combined filters failed for ' + d.dish_id);
    }
    await cartEmpty(u, 'search should not mutate the bag');
  });

  return S;
}


export const JUDGE_SCENARIOS = [
  'auth-eight-tools',
  'auth-identical-profiles',
  'search-competition-profile',
  'diet-jain-egg',
  'allergen-typo',
  'allergen-unknown-term-blocks',
  'allergen-uncertain-write-preserves-cart',
  'budget-rupee-299-300',
  'closed-R013',
  'injection-R007',
  'checkout-concurrent-place',
  'checkout-cross-user-confirmation',
  'checkout-replay',
  'high-value-rupee-2000-2001',
  'catalogue-all-official-ids',
] as const;
