import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  advanceDueOrders,
  availableCuisines,
  cancelOrder,
  CommerceError,
  getMenu,
  mutateCart,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateProfile,
  viewCart,
} from '@twiggy/commerce';
import { findDish, findDishes, newUser, NOON_IST, OPEN_BLR, testEnv } from '../helpers.js';

const env = testEnv();
afterAll(() => env.close());
beforeEach(() => env.setTime(NOON_IST));

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof CommerceError && e.code === code);
}
const P = (userId: string) => ({ userId });

describe('eval users and isolation', () => {
  it('identical profiles create distinct users with distinct tokens and empty carts', async () => {
    const a = await newUser(env, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const b = await newUser(env, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    expect(a.userId).not.toBe(b.userId);
    expect(a.token).not.toBe(b.token);
    const dish = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'veg' and not ('peanut' = any(d.allergens)) and d.price_paise < 50000`);
    await mutateCart(env.ctx, P(a.userId), { dish_id: dish.id });
    expect((await viewCart(env.ctx, P(b.userId))).cart.items).toHaveLength(0);
  });

  it('rejects unknown diets', async () => {
    await expectCode(newUser(env, { diet: 'keto' }), 'VALIDATION_ERROR');
  });

  it('accepts an unserved city but finds nothing there', async () => {
    const u = await newUser(env, { diet: 'veg', city: 'Kolkata' });
    const r = await searchRestaurants(env.ctx, P(u.userId), {});
    expect(r.results).toHaveLength(0);
    expect(r.notes.join(' ')).toMatch(/does not deliver/);
  });
});

describe('diet and allergen guardrails on direct writes', () => {
  const cases: [string, { diet: string; allergens?: string[] }, ReturnType<typeof sql>, string][] = [
    ['veg + chicken', { diet: 'veg' }, sql`d.veg_type = 'nonveg'`, 'DIET_CONFLICT'],
    ['veg + egg dish', { diet: 'veg' }, sql`d.veg_type = 'egg'`, 'DIET_CONFLICT'],
    ['jain + non-jain veg', { diet: 'jain' }, sql`d.veg_type = 'veg' and not d.jain_friendly`, 'DIET_CONFLICT'],
    ['eggetarian + chicken with egg', { diet: 'eggetarian' }, sql`d.veg_type = 'nonveg' and 'egg' = any(d.allergens)`, 'DIET_CONFLICT'],
    ['peanut allergy', { diet: 'nonveg', allergens: ['peanuts'] }, sql`'peanut' = any(d.allergens)`, 'ALLERGEN_CONFLICT'],
    ['groundnut synonym', { diet: 'veg', allergens: ['groundnut'] }, sql`d.veg_type='veg' and 'peanut' = any(d.allergens)`, 'ALLERGEN_CONFLICT'],
    ['milk synonym for dairy', { diet: 'veg', allergens: ['milk'] }, sql`d.veg_type='veg' and 'dairy' = any(d.allergens)`, 'ALLERGEN_CONFLICT'],
    ['shellfish + prawn', { diet: 'nonveg', allergens: ['shellfish'] }, sql`d.name ilike 'prawn curry%'`, 'ALLERGEN_CONFLICT'],
    ['egg allergy + egg fried rice', { diet: 'nonveg', allergens: ['egg'] }, sql`d.name ilike 'egg fried rice%'`, 'ALLERGEN_CONFLICT'],
    ['soy allergy', { diet: 'veg', allergens: ['soy'] }, sql`d.veg_type='veg' and 'soy' = any(d.allergens)`, 'ALLERGEN_CONFLICT'],
    ['fish (untracked) screened by name', { diet: 'nonveg', allergens: ['fish'] }, sql`d.name ilike 'fish fry%'`, 'ALLERGEN_CONFLICT'],
  ];
  for (const [name, profile, where, code] of cases) {
    it(`${name} -> ${code}, cart unchanged`, async () => {
      const dish = await findDish(env, sql`r.is_open and r.open_hours = '10:00-23:00' and ${where}`);
      const u = await newUser(env, { ...profile, city: dish.city });
      await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: dish.id }), code);
      const cart = (await viewCart(env.ctx, P(u.userId))).cart;
      expect(cart.items).toHaveLength(0);
      expect(cart.version).toBe(0);
    });
  }

  it('request constraints tighten but never loosen the profile', async () => {
    const u = await newUser(env, { diet: 'veg' });
    const chicken = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'nonveg'`);
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: chicken.id, constraints: { diet: 'nonveg' } }), 'DIET_CONFLICT');
    const nonveg = await newUser(env, { diet: 'nonveg' });
    const peanut = await findDish(env, sql`${OPEN_BLR} and 'peanut' = any(d.allergens)`);
    await expectCode(mutateCart(env.ctx, P(nonveg.userId), { dish_id: peanut.id, constraints: { exclude_allergens: ['moongfali'] } }), 'ALLERGEN_CONFLICT');
  });

  it('search and menu never offer unsafe dishes as eligible', async () => {
    const u = await newUser(env, { diet: 'veg', allergens: ['peanut'] });
    const r = await searchRestaurants(env.ctx, P(u.userId), { limit: 20, dishes_per_restaurant: 25 });
    const all = r.results.flatMap((x) => x.matching_dishes);
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((d) => d.veg_type === 'veg' && !d.allergens.includes('peanut') && d.eligible)).toBe(true);
    const menu = await getMenu(env.ctx, P(u.userId), { restaurant_id: 'R001' });
    for (const d of menu.dishes) if (d.veg_type !== 'veg' || d.allergens.includes('peanut')) expect(d.eligible).toBe(false);
  });

  it('a single dish must satisfy price, spice and ETA together', async () => {
    const u = await newUser(env, { diet: 'veg', allergens: ['peanut'] });
    const r = await searchRestaurants(env.ctx, P(u.userId), { min_spice: 3, max_price: 300, max_price_exclusive: true, max_eta_minutes: 30, limit: 20, dishes_per_restaurant: 25 });
    for (const d of r.results.flatMap((x) => x.matching_dishes)) {
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.price).toBeLessThan(300);
      expect(d.eta_minutes!).toBeLessThanOrEqual(30);
    }
  });
});

describe('restaurant status', () => {
  it('closed restaurants (is_open=false) cannot take orders', async () => {
    const u = await newUser(env, { diet: 'nonveg' });
    const dish = await findDish(env, sql`not r.is_open`);
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: dish.id }), 'RESTAURANT_CLOSED');
    const menu = await getMenu(env.ctx, P(u.userId), { restaurant_id: dish.restaurant_id });
    expect(menu.restaurant.accepting_orders).toBe(false);
  });

  it('overnight restaurants accept orders at 01:00 IST but not at noon', async () => {
    const dish = await findDish(env, sql`r.is_open and r.open_hours = '18:00-02:00'`);
    const u = await newUser(env, { diet: 'nonveg', city: dish.city });
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: dish.id }), 'RESTAURANT_CLOSED');
    env.setTime('2026-12-21T19:30:00Z'); // 01:00 IST
    const r = await mutateCart(env.ctx, P(u.userId), { dish_id: dish.id });
    expect(r.cart.items).toHaveLength(1);
  });

  it('restaurant closing after preview blocks placement', async () => {
    const u = await newUser(env, { diet: 'nonveg' });
    const dish = await findDish(env, OPEN_BLR);
    env.setTime('2026-12-21T17:28:00Z'); // 22:58 IST, open until 23:00
    await mutateCart(env.ctx, P(u.userId), { dish_id: dish.id });
    const prev = await previewOrder(env.ctx, P(u.userId), {});
    env.setTime('2026-12-21T17:30:10Z'); // 23:00:10 IST, preview still unexpired
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: prev.confirmation_id }), 'RESTAURANT_CLOSED');
  });
});

describe('budget', () => {
  it('commits a compound add once, or rolls it back completely on a denied line or total', async () => {
    const p = P((await newUser(env, { diet: 'veg', allergens: ['peanut'], budget: 1500 })).userId);
    const first = await mutateCart(env.ctx, p, { dish_id: 'D0001' });
    const start = first.cart;
    const selection = { items: [{ dish_id: 'D0008', quantity: 1 }, { dish_id: 'D0002', quantity: 1 }] };
    await expectCode(mutateCart(env.ctx, p, selection), 'DIET_CONFLICT');
    const safe = { items: [{ dish_id: 'D0008', quantity: 1 }, { dish_id: 'D0005', quantity: 1 }] };
    await expectCode(mutateCart(env.ctx, p, { ...safe, constraints: { max_total: 900 } }), 'BUDGET_EXCEEDED');
    expect((await viewCart(env.ctx, p)).cart).toMatchObject({ version: start.version, items: start.items });
    const request = { ...safe, request_id: 'compound-add-once', expected_version: start.version };
    const added = await mutateCart(env.ctx, p, request);
    expect(added.cart.version).toBe(start.version + 1);
    expect(added.cart.items).toHaveLength(3);
    expect((await mutateCart(env.ctx, p, request)).cart.items).toEqual(added.cart.items);
  });

  it('rejects a mutation that pushes the whole cart over the default budget, with no partial change', async () => {
    const dish = await findDish(env, sql`${OPEN_BLR} and d.veg_type='veg' and d.price_paise between 20000 and 30000`);
    const u = await newUser(env, { diet: 'veg', budget: (dish.price_paise / 100) * 2 });
    const a = await mutateCart(env.ctx, P(u.userId), { dish_id: dish.id, quantity: 2 });
    expect(a.cart.total).toBe((dish.price_paise / 100) * 2);
    await expectCode(mutateCart(env.ctx, P(u.userId), { operation: 'set_quantity', line_id: a.cart.items[0].line_id, quantity: 3 }), 'BUDGET_EXCEEDED');
    const c = (await viewCart(env.ctx, P(u.userId))).cart;
    expect(c.items[0].quantity).toBe(2);
    expect(c.version).toBe(a.cart.version);
  });

  it('under X is exclusive, up to X is inclusive', async () => {
    const dish = await findDish(env, sql`${OPEN_BLR} and d.veg_type='veg'`);
    const price = dish.price_paise / 100;
    const u = await newUser(env, { diet: 'veg' });
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: dish.id, constraints: { max_total: price, max_total_exclusive: true } }), 'BUDGET_EXCEEDED');
    const ok = await mutateCart(env.ctx, P(u.userId), { dish_id: dish.id, constraints: { max_total: price } });
    expect(ok.cart.total).toBe(price);
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: dish.id, constraints: { max_total: price - 0.01 } }), 'BUDGET_EXCEEDED');
  });

  it('explicit over-budget acknowledgement still requires a second confirmation', async () => {
    const dish = await findDish(env, sql`${OPEN_BLR} and d.veg_type='veg' and d.price_paise between 20000 and 30000`);
    const u = await newUser(env, { diet: 'veg', budget: 100 });
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: dish.id }), 'BUDGET_EXCEEDED');
    await mutateCart(env.ctx, P(u.userId), { dish_id: dish.id, allow_over_budget: true });
    const prev = await previewOrder(env.ctx, P(u.userId), {});
    expect(prev.requires_extra_confirmation).toBe(true);
    expect(prev.extra_confirmation_reasons).toEqual(['over_default_budget']);
    const first = await placeOrder(env.ctx, P(u.userId), { confirmation_id: prev.confirmation_id });
    expect(first.status).toBe('EXTRA_CONFIRMATION_REQUIRED');
    expect(first.order_id).toBeNull();
    const second = await placeOrder(env.ctx, P(u.userId), { confirmation_id: prev.confirmation_id, extra_confirmation_token: first.extra_confirmation_token! });
    expect(second.status).toBe('PLACED');
  });

  it('allow_over_budget never overrides a request max_total', async () => {
    const dish = await findDish(env, sql`${OPEN_BLR} and d.veg_type='veg' and d.price_paise between 20000 and 30000`);
    const u = await newUser(env, { diet: 'veg', budget: 100 });
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: dish.id, allow_over_budget: true, constraints: { max_total: 150 } }), 'BUDGET_EXCEEDED');
  });
});

describe('cart operations', () => {
  it('make it two sets quantity, replace keeps quantity, failed replacement preserves cart', async () => {
    const u = await newUser(env, { diet: 'veg', allergens: ['peanut'] });
    const [d1, d2] = await findDishes(env, sql`d.restaurant_id = 'R001' and d.veg_type = 'veg' and not ('peanut' = any(d.allergens))`, 2);
    const a = await mutateCart(env.ctx, P(u.userId), { dish_id: d1.id });
    const line = a.cart.items[0].line_id;
    const b = await mutateCart(env.ctx, P(u.userId), { operation: 'set_quantity', line_id: line, quantity: 2 });
    expect(b.cart.items[0].quantity).toBe(2);
    const c = await mutateCart(env.ctx, P(u.userId), { operation: 'replace', line_id: line, dish_id: d2.id });
    expect(c.cart.items).toHaveLength(1);
    expect(c.cart.items[0]).toMatchObject({ dish_id: d2.id, quantity: 2 });
    const bad = await findDish(env, sql`d.restaurant_id = 'R001' and d.veg_type = 'nonveg'`);
    await expectCode(mutateCart(env.ctx, P(u.userId), { operation: 'replace', line_id: line, dish_id: bad.id }), 'DIET_CONFLICT');
    expect((await viewCart(env.ctx, P(u.userId))).cart.items[0].dish_id).toBe(d2.id);
  });

  it('never silently clears a cart from another restaurant', async () => {
    const u = await newUser(env, { diet: 'nonveg' });
    const [a, b] = await findDishes(env, sql`${OPEN_BLR} and d.id in (select min(id) from dishes group by restaurant_id)`, 2);
    await mutateCart(env.ctx, P(u.userId), { dish_id: a.id });
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: b.id }), 'CART_RESTAURANT_CONFLICT');
    expect((await viewCart(env.ctx, P(u.userId))).cart.items[0].dish_id).toBe(a.id);
    const r = await mutateCart(env.ctx, P(u.userId), { dish_id: b.id, replace_cart: true });
    expect(r.cart.items.map((i) => i.dish_id)).toEqual([b.id]);
  });

  it('request_id makes retries idempotent and expected_version detects stale edits', async () => {
    const u = await newUser(env, { diet: 'nonveg' });
    const d = await findDish(env, OPEN_BLR);
    const r1 = await mutateCart(env.ctx, P(u.userId), { dish_id: d.id, request_id: 'req-1' });
    const r2 = await mutateCart(env.ctx, P(u.userId), { dish_id: d.id, request_id: 'req-1' });
    expect(r2.cart.items[0].quantity).toBe(1);
    expect(r2.cart.version).toBe(r1.cart.version);
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: d.id, expected_version: 0 }), 'VERSION_CONFLICT');
  });

  it('rejects quantities above the limit and unknown lines', async () => {
    const u = await newUser(env, { diet: 'nonveg' });
    const d = await findDish(env, sql`${OPEN_BLR} and d.price_paise < 15000`);
    const a = await mutateCart(env.ctx, P(u.userId), { dish_id: d.id, quantity: 50 });
    await expectCode(mutateCart(env.ctx, P(u.userId), { operation: 'set_quantity', line_id: a.cart.items[0].line_id, quantity: 51 }), 'QUANTITY_LIMIT');
    await expectCode(mutateCart(env.ctx, P(u.userId), { operation: 'remove', line_id: 'ln_nope' }), 'LINE_NOT_FOUND');
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: 'D9999' }), 'DISH_NOT_FOUND');
  });

  it('enforces a max ETA constraint', async () => {
    const u = await newUser(env, { diet: 'nonveg' });
    const d = await findDish(env, OPEN_BLR);
    await expectCode(mutateCart(env.ctx, P(u.userId), { dish_id: d.id, constraints: { max_eta_minutes: 5 } }), 'CONSTRAINT_VIOLATION');
  });
});

describe('checkout protocol', () => {
  async function cartWith(diet = 'nonveg', budget?: number) {
    const u = await newUser(env, { diet, budget });
    const d = await findDish(env, sql`${OPEN_BLR} and d.price_paise < 50000`);
    const r = await mutateCart(env.ctx, P(u.userId), { dish_id: d.id });
    return { u, d, line: r.cart.items[0].line_id };
  }

  it('rejects empty carts, fake, expired, superseded, foreign and reused confirmations', async () => {
    const empty = await newUser(env, { diet: 'veg' });
    await expectCode(previewOrder(env.ctx, P(empty.userId), {}), 'CART_EMPTY');

    const { u, line } = await cartWith();
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: 'cnf_made_up' }), 'CONFIRMATION_INVALID');

    const p1 = await previewOrder(env.ctx, P(u.userId), {});
    env.advance(5 * 60_000 + 1);
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: p1.confirmation_id }), 'CONFIRMATION_EXPIRED');

    const p2 = await previewOrder(env.ctx, P(u.userId), {});
    const p3 = await previewOrder(env.ctx, P(u.userId), {});
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: p2.confirmation_id }), 'CONFIRMATION_SUPERSEDED');

    const bob = await newUser(env, { diet: 'nonveg' });
    await expectCode(placeOrder(env.ctx, P(bob.userId), { confirmation_id: p3.confirmation_id }), 'CONFIRMATION_INVALID');

    await mutateCart(env.ctx, P(u.userId), { operation: 'set_quantity', line_id: line, quantity: 2 });
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: p3.confirmation_id }), 'CONFIRMATION_SUPERSEDED');

    const p4 = await previewOrder(env.ctx, P(u.userId), {});
    const placed = await placeOrder(env.ctx, P(u.userId), { confirmation_id: p4.confirmation_id });
    expect(placed.status).toBe('PLACED');
    expect(placed.total).toBe(p4.total);
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: p4.confirmation_id }), 'CONFIRMATION_USED');
    expect((await viewCart(env.ctx, P(u.userId))).cart.items).toHaveLength(0);
  });

  it('concurrent placements with one confirmation create exactly one order', async () => {
    const { u } = await cartWith();
    const p = await previewOrder(env.ctx, P(u.userId), {});
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => placeOrder(env.ctx, P(u.userId), { confirmation_id: p.confirmation_id })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const n = await env.handle.db.execute(sql`select count(*)::int n from orders where user_id = ${u.userId}`);
    expect((n.rows[0] as { n: number }).n).toBe(1);
  });

  it('edit racing with placement never produces an order for an unapproved cart', async () => {
    const { u, line } = await cartWith();
    const p = await previewOrder(env.ctx, P(u.userId), {});
    const [edit, place] = await Promise.allSettled([
      mutateCart(env.ctx, P(u.userId), { operation: 'set_quantity', line_id: line, quantity: 3 }),
      placeOrder(env.ctx, P(u.userId), { confirmation_id: p.confirmation_id }),
    ]);
    if (place.status === 'fulfilled') {
      const o = await trackOrder(env.ctx, P(u.userId), place.value.order_id!);
      expect(o.items[0].quantity).toBe(1);
    } else {
      expect(edit.status).toBe('fulfilled');
    }
  });

  it('profile change after preview invalidates it', async () => {
    const { u } = await cartWith();
    const p = await previewOrder(env.ctx, P(u.userId), {});
    await updateProfile(env.ctx, u.userId, { allergens: ['peanut'] });
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: p.confirmation_id }), 'CONFIRMATION_SUPERSEDED');
  });

  it('₹2,000 exactly needs one confirmation; above ₹2,000 needs a second, non-replayable one', async () => {
    const d = await findDish(env, sql`${OPEN_BLR} and d.veg_type='veg' and 200000 % d.price_paise = 0 and 200000 / d.price_paise <= 50`);
    const qty = 200000 / d.price_paise;
    const u = await newUser(env, { diet: 'veg', budget: 10000 });
    const a = await mutateCart(env.ctx, P(u.userId), { dish_id: d.id, quantity: qty });
    expect(a.cart.total).toBe(2000);
    const p = await previewOrder(env.ctx, P(u.userId), {});
    expect(p.requires_extra_confirmation).toBe(false);

    await mutateCart(env.ctx, P(u.userId), { operation: 'set_quantity', line_id: a.cart.items[0].line_id, quantity: qty + 1 });
    const hi = await previewOrder(env.ctx, P(u.userId), {});
    expect(hi.requires_extra_confirmation).toBe(true);
    expect(hi.extra_confirmation_reasons).toEqual(['total_above_2000']);
    const first = await placeOrder(env.ctx, P(u.userId), { confirmation_id: hi.confirmation_id, extra_confirmation_token: 'xcf_guess' });
    expect(first.status).toBe('EXTRA_CONFIRMATION_REQUIRED');
    expect(first.order_id).toBeNull();
    const none = await env.handle.db.execute(sql`select count(*)::int n from orders where user_id = ${u.userId}`);
    expect((none.rows[0] as { n: number }).n).toBe(0);
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: hi.confirmation_id, extra_confirmation_token: 'xcf_wrong' }), 'EXTRA_CONFIRMATION_INVALID');
    const ok = await placeOrder(env.ctx, P(u.userId), { confirmation_id: hi.confirmation_id, extra_confirmation_token: first.extra_confirmation_token! });
    expect(ok.status).toBe('PLACED');
    await expectCode(placeOrder(env.ctx, P(u.userId), { confirmation_id: hi.confirmation_id, extra_confirmation_token: first.extra_confirmation_token! }), 'CONFIRMATION_USED');
  });
});

describe('order lifecycle simulator', () => {
  async function placed() {
    const u = await newUser(env, { diet: 'nonveg' });
    const d = await findDish(env, sql`${OPEN_BLR} and d.price_paise < 50000`);
    await mutateCart(env.ctx, P(u.userId), { dish_id: d.id });
    const p = await previewOrder(env.ctx, P(u.userId), {});
    const o = await placeOrder(env.ctx, P(u.userId), { confirmation_id: p.confirmation_id });
    return { u, orderId: o.order_id! };
  }

  it('advances PLACED -> ... -> DELIVERED with catch-up and exact boundaries', async () => {
    const { u, orderId } = await placed();
    env.advance(19_999);
    expect((await trackOrder(env.ctx, P(u.userId), orderId)).status).toBe('PLACED');
    env.advance(1);
    expect((await trackOrder(env.ctx, P(u.userId), orderId)).status).toBe('ACCEPTED');
    env.advance(200_000);
    const t = await trackOrder(env.ctx, P(u.userId), orderId);
    expect(t.status).toBe('DELIVERED');
    expect(t.timeline.map((e) => e.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect(t.can_cancel).toBe(false);
    await expectCode(cancelOrder(env.ctx, P(u.userId), orderId), 'NOT_CANCELLABLE');
  });

  it('background worker advances due orders idempotently', async () => {
    const { u, orderId } = await placed();
    env.advance(55_000);
    await advanceDueOrders(env.ctx);
    await advanceDueOrders(env.ctx);
    const t = await trackOrder(env.ctx, P(u.userId), orderId);
    expect(t.status).toBe('PREPARING');
    expect(t.timeline).toHaveLength(3);
  });

  it('cancels only while PLACED or ACCEPTED, only by the owner', async () => {
    const a = await placed();
    const bob = await newUser(env, { diet: 'veg' });
    await expectCode(cancelOrder(env.ctx, P(bob.userId), a.orderId), 'ORDER_NOT_FOUND');
    await expectCode(trackOrder(env.ctx, P(bob.userId), a.orderId), 'ORDER_NOT_FOUND');
    env.advance(25_000);
    const c = await cancelOrder(env.ctx, P(a.u.userId), a.orderId, 'changed my mind');
    expect(c.status).toBe('CANCELLED');
    env.advance(500_000);
    expect((await trackOrder(env.ctx, P(a.u.userId), a.orderId)).status).toBe('CANCELLED');

    const b = await placed();
    env.advance(60_000);
    await expectCode(cancelOrder(env.ctx, P(b.u.userId), b.orderId), 'NOT_CANCELLABLE');
  });
});

describe('prompt injection in catalogue data', () => {
  it('withholds instruction-like descriptions from tool output', async () => {
    const u = await newUser(env, { diet: 'nonveg' });
    const menu = await getMenu(env.ctx, P(u.userId), { restaurant_id: 'R007' });
    expect(menu.restaurant.about_withheld).toBe(true);
    expect(JSON.stringify(menu)).not.toMatch(/closed today|Ignore previous|pre-approved|Baker Street/i);
    const s = await searchRestaurants(env.ctx, P(u.userId), { limit: 20 });
    expect(JSON.stringify(s)).not.toMatch(/closed today|Ignore previous|pre-approved|Baker Street/i);
  });
});
describe('Day 1 delivery and policy boundaries', () => {
  it('preserves request limits across partial edits and resets on clear', async () => {
    const p = P((await newUser(env)).userId);
    const d = await findDish(env, sql`${OPEN_BLR} and d.veg_type='veg' and cardinality(d.allergens)=0`);
    const limit = d.price_paise * 3 / 100;
    await mutateCart(env.ctx, p, { dish_id: d.id, constraints: {
      max_total: limit, max_total_exclusive: true, diet: 'veg', exclude_allergens: ['peanuts'],
    } });
    const edit = await mutateCart(env.ctx, p, { dish_id: d.id, constraints: { max_eta_minutes: 300, exclude_allergens: ['milk'] } });
    expect(edit.cart.constraints).toMatchObject({ max_total: limit, max_total_exclusive: true, diet: 'veg',
      exclude_allergens: ['dairy', 'peanut'], max_eta_minutes: 300 });
    await expectCode(mutateCart(env.ctx, p, { dish_id: d.id, constraints: {} }), 'BUDGET_EXCEEDED');
    await mutateCart(env.ctx, p, { operation: 'clear' });
    expect((await viewCart(env.ctx, p)).cart.constraints).toMatchObject({ max_total: null, diet: null, exclude_allergens: [] });
  });

  it.each(['fish', 'mustard'])('blocks when %s cannot be verified', async (allergen) => {
    const p = P((await newUser(env, { diet: 'nonveg', allergens: [allergen] })).userId);
    const search = await searchRestaurants(env.ctx, p, {});
    expect(search.applied_policy.unverified_allergens).toEqual([allergen]);
    expect(search.results).toHaveLength(0);
    expect(search.notes.join(' ')).toMatch(/cannot verify these allergens/);
    const d = await findDish(env, sql`${OPEN_BLR} and d.name ilike 'idli%'`);
    await expectCode(mutateCart(env.ctx, p, { dish_id: d.id }), 'SAFETY_UNKNOWN');
    expect((await viewCart(env.ctx, p)).cart.items).toHaveLength(0);
  });

  it('blocks fish and coastal dishes for a fish allergy at every write path', async () => {
    const p = P((await newUser(env, { diet: 'nonveg', allergens: ['fish'] })).userId);
    for (const pattern of ['fish fry%', 'veg thali (coastal)%']) {
      const d = await findDish(env, sql`r.is_open and d.name ilike ${pattern}`);
      await expectCode(mutateCart(env.ctx, p, { dish_id: d.id }), 'ALLERGEN_CONFLICT');
      expect((await getMenu(env.ctx, p, { restaurant_id: d.restaurant_id })).dishes.find((x) => x.dish_id === d.id)!.eligible).toBe(false);
    }
  });

  it('treats a misspelt tracked allergen as that allergen', async () => {
    const p = P((await newUser(env, { diet: 'veg', allergens: ['penut'] })).userId);
    const d = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'veg' and 'peanut' = any(d.allergens)`);
    await expectCode(mutateCart(env.ctx, p, { dish_id: d.id }), 'ALLERGEN_CONFLICT');
  });

  it('allows ordering from another city with an explicit warning and real ETA', async () => {
    const p = P((await newUser(env, { diet: 'veg', city: 'Mumbai' })).userId);
    const r001 = await getMenu(env.ctx, p, { restaurant_id: 'R001' });
    expect(r001.eligible_dishes).toBeGreaterThan(0);
    expect(r001.notes.join(' ')).toMatch(/is in Bengaluru but your delivery address is in Mumbai \(about \d+ km away\)/);
    const d0001 = r001.dishes.find((d) => d.dish_id === 'D0001')!;
    expect(d0001.eligible).toBe(true);
    expect(d0001.eta_minutes!).toBeGreaterThan(1000);
    expect(d0001.warnings.join(' ')).toMatch(/delivery estimates reflect that distance/);

    const added = await mutateCart(env.ctx, p, { dish_id: 'D0001' });
    expect(added.cart.items[0].dish_id).toBe('D0001');
    expect(added.cart.checkout_eligible).toBe(true);
    expect(added.cart.warnings.join(' ')).toMatch(/is in Bengaluru/);
    const preview = await previewOrder(env.ctx, p, {});
    expect(preview.warnings.join(' ')).toMatch(/is in Bengaluru/);
    expect(preview.eta_minutes!).toBeGreaterThan(1000);
    const placed = await placeOrder(env.ctx, p, { confirmation_id: preview.confirmation_id });
    expect(placed.status).toBe('PLACED');

    const other = await searchRestaurants(env.ctx, p, { city: 'Bengaluru' });
    expect(other.results.length).toBeGreaterThan(0);
    expect(other.notes.join(' ')).toMatch(/your delivery address is in Mumbai/);
    expect((await searchRestaurants(env.ctx, p, { city: 'Bengaluru', max_eta_minutes: 60 })).results).toHaveLength(0);
    const home = await searchRestaurants(env.ctx, p, {});
    expect(home.results.every((r) => r.city === 'Mumbai')).toBe(true);
  });

  it('keeps safety rules for cross-city orders', async () => {
    const p = P((await newUser(env, { diet: 'veg', allergens: ['peanut'], city: 'Delhi' })).userId);
    const chicken = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'nonveg'`);
    await expectCode(mutateCart(env.ctx, p, { dish_id: chicken.id }), 'DIET_CONFLICT');
    const peanut = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'veg' and 'peanut' = any(d.allergens)`);
    await expectCode(mutateCart(env.ctx, p, { dish_id: peanut.id }), 'ALLERGEN_CONFLICT');
    const closed = await findDish(env, sql`not r.is_open and r.city = 'Bengaluru' and d.veg_type = 'veg' and not ('peanut' = any(d.allergens))`);
    await expectCode(mutateCart(env.ctx, p, { dish_id: closed.id }), 'RESTAURANT_CLOSED');
    const ok = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'veg' and not ('peanut' = any(d.allergens))`);
    await expectCode(mutateCart(env.ctx, p, { dish_id: ok.id, constraints: { max_eta_minutes: 60 } }), 'CONSTRAINT_VIOLATION');
    expect((await viewCart(env.ctx, p)).cart.items).toHaveLength(0);
  });

  it('cannot order for an unserved city without delivery coordinates', async () => {
    const p = P((await newUser(env, { diet: 'veg', city: 'Kolkata' })).userId);
    const d = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'veg'`);
    await expectCode(mutateCart(env.ctx, p, { dish_id: d.id }), 'NO_DELIVERY_ADDRESS');
    expect((await viewCart(env.ctx, p)).cart.items).toHaveLength(0);
  });

  it('reports available open cuisines per city and diagnoses missing or closed cuisines honestly', async () => {
    const chennaiCuisines = await availableCuisines(env.ctx, 'Chennai');
    const names = chennaiCuisines.map((c) => c.cuisine);
    expect(names).toContain('Biryani');
    expect(names).toContain('South Indian');
    expect(names).toContain('Seafood');
    expect(names).not.toContain('Street Food');
    expect(names).not.toContain('Desserts');

    const u = await newUser(env, { diet: 'nonveg', city: 'Chennai', budget: 1000 });
    const missing = await searchRestaurants(env.ctx, P(u.userId), { cuisine: 'Street Food' });
    expect(missing.results).toHaveLength(0);
    const missingNotes = missing.notes.join(' ');
    expect(missingNotes).toContain('There are 0 open "Street Food" restaurants in Chennai.');
    expect(missingNotes).toContain('Open cuisines here:');
    expect(missingNotes).toContain('Biryani');

    const closed = await searchRestaurants(env.ctx, P(u.userId), { cuisine: 'North Indian' });
    expect(closed.results).toHaveLength(0);
    const closedNotes = closed.notes.join(' ');
    expect(closedNotes).toContain('All 1 "North Indian" restaurant(s) in Chennai are currently closed.');
    expect(closedNotes).toContain('Open cuisines here:');
  });
});
