import { sharedPolicy, deny, membership } from './shared.js';
import { sharedCarts } from '@twiggy/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  normaliseAllergens,
  paiseToRupees,
  rupeesToPaise,
  toPlainLabel,
  toStoredAllergens,
  type AddToCartInput,
  type AddToCartOutput,
  type CartOperation,
  type CartView,
  type Diet,
} from '@twiggy/contracts';
import { cartItems, carts, confirmations, dishes, idempotencyKeys, restaurants, type DbOrTx, type Tx } from '@twiggy/db';
import { crossCityWarning, getRestaurantRow, userCoords, type DishRow, type RestaurantRow } from './catalog.js';
import type { CommerceContext, Principal } from './context.js';
import { shortId } from './crypto.js';
import { CommerceError } from './errors.js';
import { etaMinutes, travelInfo } from './eta.js';
import { restaurantStatus } from './hours.js';
import { loadUserContext, type UserContext } from './identity.js';
import { buildPolicy, checkDishSafety, parseDiet, stricterDiet, type Block, type EffectivePolicy } from './policy.js';

export type CartRow = typeof carts.$inferSelect;

/** Request-scoped constraints persisted on the cart (jsonb). */
export interface StoredConstraints {
  max_total_paise?: number;
  max_total_exclusive?: boolean;
  exclude_allergens?: string[];
  diet?: Diet;
  max_eta_minutes?: number;
  over_budget_acknowledged?: boolean;
}

interface Line {
  actor: string;
  id: string;
  dish: DishRow;
  quantity: number;
  position: number;
}

export interface CartComputation {
  cart: CartRow;
  user: UserContext;
  restaurant: RestaurantRow | null;
  lines: Line[];
  policy: EffectivePolicy;
  subtotalPaise: number;
  totalPaise: number;
  etaMinutes: number | null;
  blocking: { code: string; message: string; line_id: string | null }[];
  warnings: string[];
  overDefaultBudget: boolean;
  view: CartView;
}

function constraintsOf(cart: CartRow): StoredConstraints {
  return (cart.constraints ?? {}) as StoredConstraints;
}

export function policyFor(user: UserContext, c: StoredConstraints): EffectivePolicy {
  return buildPolicy(user.profile.diet, user.profile.allergens, { diet: c.diet ?? null, allergens: c.exclude_allergens ?? [] });
}

function exceeds(total: number, limit: number, exclusive: boolean): boolean {
  return exclusive ? total >= limit : total > limit;
}

export async function getOrCreateActiveCart(tx: Tx, userId: string): Promise<CartRow> {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  const rows = await tx
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, 'active')))
    .for('update');
  if (!rows[0]) throw new CommerceError('INTERNAL_ERROR', 'Could not open cart');
  return rows[0];
}

async function loadLines(db: DbOrTx, cartId: string): Promise<Line[]> {
  const rows = await db
    .select({ item: cartItems, dish: dishes })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cartId))
    .orderBy(asc(cartItems.position));
  return rows.map((r) => ({ actor: r.item.addedByUserId ?? '', id: r.item.id, dish: r.dish, quantity: r.item.quantity, position: r.item.position }));
}

/** Computes the authoritative cart quote and every blocking issue from current data. */
export async function computeCart(
  ctx: CommerceContext,
  db: DbOrTx,
  user: UserContext,
  cart: CartRow,
  linesOverride?: Line[],
): Promise<CartComputation> {
  const lines = linesOverride ?? (await loadLines(db, cart.id));
  const c = constraintsOf(cart);
  const policy = policyFor(await sharedPolicy(db, user, cart.id), c);
  const restaurantId = lines[0]?.dish.restaurantId ?? null;
  const restaurant = restaurantId ? ((await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)))[0] ?? null) : null;
  const now = ctx.now();
  const status = restaurant ? restaurantStatus(restaurant, now, ctx.config.openHoursPolicy) : null;
  const travel = restaurant ? travelInfo(restaurant, userCoords(user), ctx.config.riderSpeedKmh) : null;

  const blocking: CartComputation['blocking'] = [];
  const warnings = new Set<string>();
  for (const l of lines) {
    const s = checkDishSafety(l.dish, policy);
    for (const b of s.blocks) blocking.push({ code: b.code, message: b.message, line_id: l.id });
    s.warnings.forEach((w) => warnings.add(w));
    if (!l.dish.isAvailable || l.dish.delisted)
      blocking.push({ code: 'DISH_UNAVAILABLE', message: `${l.dish.name} is no longer available`, line_id: l.id });
    if (l.dish.restaurantId !== restaurantId) blocking.push({ code: 'CART_RESTAURANT_CONFLICT', message: 'Cart mixes restaurants', line_id: l.id });
  }
  if (status && !status.acceptingOrders) blocking.push({ code: 'RESTAURANT_CLOSED', message: status.reason ?? 'Restaurant closed', line_id: null });

  const subtotalPaise = lines.reduce((s, l) => s + l.dish.pricePaise * l.quantity, 0);
  const deliveryFeePaise = 0; // The dataset defines no fee rules; no invented charges.
  const taxesPaise = 0;
  const totalPaise = subtotalPaise + deliveryFeePaise + taxesPaise;
  const eta = etaMinutes(
    lines.map((l) => l.dish.prepMinutes),
    travel,
  );

  const reqLimit = c.max_total_paise ?? null;
  const reqExclusive = c.max_total_exclusive ?? false;
  if (reqLimit !== null && lines.length && exceeds(totalPaise, reqLimit, reqExclusive))
    blocking.push({
      code: 'BUDGET_EXCEEDED',
      message: `Total ₹${paiseToRupees(totalPaise)} is ${reqExclusive ? 'not under' : 'above'} the requested ₹${paiseToRupees(reqLimit)}`,
      line_id: null,
    });
  const profileBudget = user.profile.budgetPaise;
  const overDefaultBudget = profileBudget !== null && totalPaise > profileBudget;
  if (overDefaultBudget && lines.length) {
    if (c.over_budget_acknowledged) warnings.add(`Total is above your default budget of ₹${paiseToRupees(profileBudget!)} (acknowledged)`);
    else
      blocking.push({
        code: 'BUDGET_EXCEEDED',
        message: `Total ₹${paiseToRupees(totalPaise)} is above your default budget of ₹${paiseToRupees(profileBudget!)}`,
        line_id: null,
      });
  }
  if (c.max_eta_minutes !== undefined && lines.length && (eta === null || eta > c.max_eta_minutes))
    blocking.push({
      code: 'CONSTRAINT_VIOLATION',
      message: eta === null ? 'Delivery ETA cannot be computed' : `ETA ${eta} min is above the requested ${c.max_eta_minutes} min`,
      line_id: null,
    });
  if (!userCoords(user)) blocking.push({ code: 'NO_DELIVERY_ADDRESS', message: 'No delivery address with coordinates on file', line_id: null });
  if (user.address?.isApproximate) warnings.add('Delivery location is the city centre; ETA is approximate');
  const crossCity = restaurant ? crossCityWarning(user, restaurant, travel) : null;
  if (crossCity) warnings.add(crossCity);

  const effLimit =
    reqLimit !== null && (profileBudget === null || reqLimit <= profileBudget || c.over_budget_acknowledged) ? reqLimit : profileBudget;
  const view: CartView = {
    cart_id: cart.id,
    version: cart.version,
    restaurant: restaurant
      ? {
          restaurant_id: restaurant.id,
          name: toPlainLabel(restaurant.name, 80),
          open_now: status!.openNow,
          accepting_orders: status!.acceptingOrders,
        }
      : null,
    items: lines.map((l) => ({
      line_id: l.id,
      dish_id: l.dish.id,
      name: toPlainLabel(l.dish.name, 80),
      quantity: l.quantity,
      unit_price: paiseToRupees(l.dish.pricePaise),
      line_total: paiseToRupees(l.dish.pricePaise * l.quantity),
      veg_type: l.dish.vegType,
      jain_friendly: l.dish.jainFriendly,
      spice_level: l.dish.spiceLevel,
      allergens: l.dish.allergens,
      prep_minutes: l.dish.prepMinutes,
    })),
    item_count: lines.reduce((s, l) => s + l.quantity, 0),
    subtotal: paiseToRupees(subtotalPaise),
    delivery_fee: paiseToRupees(deliveryFeePaise),
    taxes: paiseToRupees(taxesPaise),
    total: paiseToRupees(totalPaise),
    currency: 'INR',
    budget_limit: effLimit === null ? null : paiseToRupees(effLimit),
    budget_remaining: effLimit === null ? null : paiseToRupees(effLimit - totalPaise),
    eta_minutes: eta,
    constraints: {
      max_total: reqLimit === null ? null : paiseToRupees(reqLimit),
      max_total_exclusive: reqExclusive,
      exclude_allergens: c.exclude_allergens ?? [],
      diet: c.diet ?? null,
      max_eta_minutes: c.max_eta_minutes ?? null,
      over_budget_acknowledged: !!c.over_budget_acknowledged,
    },
    warnings: [...warnings],
    blocking_issues: lines.length ? blocking : [],
    checkout_eligible: lines.length > 0 && blocking.length === 0,
  };
  return {
    cart,
    user,
    restaurant,
    lines,
    policy,
    subtotalPaise,
    totalPaise,
    etaMinutes: eta,
    blocking: lines.length ? blocking : [],
    warnings: [...warnings],
    overDefaultBudget,
    view,
  };
}

export async function viewCart(ctx: CommerceContext, principal: Principal): Promise<{ cart: CartView }> {
  return ctx.db.transaction(async (tx) => {
    const user = await loadUserContext(tx, principal.userId);
    const cart = await getOrCreateActiveCart(tx, principal.userId);
    return { cart: (await computeCart(ctx, tx, user, cart)).view };
  });
}

function mergeConstraints(existing: StoredConstraints, input: AddToCartInput['constraints']): StoredConstraints {
  const next = { ...existing };
  if (!input) return next;
  if (input.max_total !== undefined) {
    next.max_total_paise = rupeesToPaise(input.max_total);
    next.max_total_exclusive = input.max_total_exclusive ?? false;
  }
  if (input.exclude_allergens?.length) {
    next.exclude_allergens = toStoredAllergens(normaliseAllergens([...(existing.exclude_allergens ?? []), ...input.exclude_allergens]));
  }
  if (input.diet) {
    const d = parseDiet(input.diet);
    if (d) next.diet = d;
  }
  if (input.max_eta_minutes !== undefined) next.max_eta_minutes = input.max_eta_minutes;
  return next;
}

async function loadDish(db: DbOrTx, dishId: string): Promise<DishRow> {
  const rows = await db.select().from(dishes).where(eq(dishes.id, dishId.trim().toUpperCase()));
  if (!rows[0] || rows[0].delisted) throw new CommerceError('DISH_NOT_FOUND', `No dish with id ${toPlainLabel(dishId, 20)}`);
  return rows[0];
}

function firstBlock(blocks: Block[], dish: DishRow): never {
  const b = blocks[0];
  throw new CommerceError(b.code, `${b.message}. Nothing was added to your cart.`, { dish_id: dish.id, reasons: blocks.map((x) => x.message) });
}

/**
 * The single entry point for every cart mutation (add, set_quantity, remove,
 * replace, clear). Validation happens against the resulting cart; on any
 * failure nothing changes. Successful changes bump the cart version and
 * supersede any outstanding preview.
 */
export async function mutateCart(ctx: CommerceContext, principal: Principal, input: AddToCartInput, sharedId?: string): Promise<AddToCartOutput> {
  const op: CartOperation = input.operation ?? 'add';
  if (input.items && (op !== 'add' || input.dish_id !== undefined || input.quantity !== undefined || input.line_id !== undefined)) {
    throw new CommerceError('VALIDATION_ERROR', 'Use items on its own with the add operation.');
  }
  if (op === 'set_constraints' && (!input.constraints || input.items || input.dish_id || input.line_id ||
      input.quantity !== undefined || input.replace_cart || input.allow_over_budget)) {
    throw new CommerceError('VALIDATION_ERROR', 'Use set_constraints with cart limits only.');
  }
  const result = await ctx.db.transaction(async (tx) => {
    const actor = principal.userId;
    const member = sharedId ? await membership(tx, actor) : undefined;
    if (sharedId && member?.cartId !== sharedId) deny('Group unavailable.');
    const owner = member?.host ?? actor;
    const cart = await getOrCreateActiveCart(tx, owner);
    if (sharedId && (cart.id !== sharedId || (await membership(tx, actor))?.cartId !== sharedId)) deny('Group unavailable.');
    const [group] = await tx.select().from(sharedCarts).where(eq(sharedCarts.cartId, cart.id));
    if (group?.locked) deny('The host has locked this cart for review.');
    if (group && (input.replace_cart || op === 'clear')) deny('Remove your own items individually in a group.');
    if (sharedId && (input.allow_over_budget || input.request_id || input.constraints)) deny('Only the host can change group limits.');
    const user = await sharedPolicy(tx, await loadUserContext(tx, owner), cart.id);
    if (input.request_id) {
      const prior = await tx
        .select()
        .from(idempotencyKeys)
        .where(
          and(eq(idempotencyKeys.userId, principal.userId), eq(idempotencyKeys.scope, 'add_to_cart'), eq(idempotencyKeys.key, input.request_id)),
        );
      if (prior[0]) return { output: prior[0].response as AddToCartOutput, changed: false, cartId: cart.id };
    }
    if (input.expected_cart_id && input.expected_cart_id !== cart.id)
      throw new CommerceError('VERSION_CONFLICT', 'This bag was replaced. Review your current bag.');
    if (input.expected_version !== undefined && input.expected_version !== cart.version)
      throw new CommerceError('VERSION_CONFLICT', `Cart is at version ${cart.version}, not ${input.expected_version}. Review the cart again.`, {
        current_version: cart.version,
      });

    const before = await computeCart(ctx, tx, user, cart);
    let lines: Line[] = before.lines.map((l) => ({ ...l }));
    const constraints = mergeConstraints(constraintsOf(cart), input.constraints);
    if (input.allow_over_budget) constraints.over_budget_acknowledged = true;
    const policy = policyFor(user, constraints);
    const nextPos = () => (lines.length ? Math.max(...lines.map((l) => l.position)) + 1 : 0);
    const findLine = (id: string | undefined) => {
      if (!id) throw new CommerceError('VALIDATION_ERROR', `line_id is required for ${op}`);
      const l = lines.find((x) => x.id === id);
      if (!l || (group && l.actor !== actor))
        throw new CommerceError('LINE_NOT_FOUND', `No line ${toPlainLabel(id, 40)} in your cart`, { line_ids: lines.map((x) => x.id) });
      return l;
    };
    const validateDish = async (dish: DishRow) => {
      const s = checkDishSafety(dish, policy);
      if (!s.ok) firstBlock(s.blocks, dish);
      if (!dish.isAvailable) throw new CommerceError('DISH_UNAVAILABLE', `${dish.name} is currently unavailable`, { dish_id: dish.id });
      const r = await getRestaurantRow(tx, dish.restaurantId);
      const st = restaurantStatus(r, ctx.now(), ctx.config.openHoursPolicy);
      if (!st.acceptingOrders)
        throw new CommerceError('RESTAURANT_CLOSED', `${r.name} cannot take orders right now: ${st.reason}`, { restaurant_id: r.id });
      if (!userCoords(user))
        throw new CommerceError(
          'NO_DELIVERY_ADDRESS',
          'There is no delivery location for your address. Set a delivery city Twiggy serves (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune).',
        );

      if (input.restaurant_id && input.restaurant_id.trim().toUpperCase() !== dish.restaurantId)
        throw new CommerceError('VALIDATION_ERROR', `Dish ${dish.id} belongs to ${dish.restaurantId}, not ${input.restaurant_id}`);
    };

    let changedLineId: string | null = null;
    let summary = '';
    switch (op) {
      case 'add': {
        const additions = input.items ?? (input.dish_id ? [{ dish_id: input.dish_id, quantity: input.quantity ?? 1 }] : []);
        if (!additions.length) throw new CommerceError('VALIDATION_ERROR', 'dish_id or items is required for add');
        const requested = await Promise.all(additions.map(async ({ dish_id, quantity }) => ({
          dish: await loadDish(tx, dish_id), quantity,
        })));
        const restaurantId = requested[0].dish.restaurantId;
        if (requested.some(({ dish }) => dish.restaurantId !== restaurantId)) {
          throw new CommerceError('CART_RESTAURANT_CONFLICT', 'All items in one add must come from the same restaurant.');
        }
        for (const { dish } of requested) await validateDish(dish);
        if (lines.length && lines[0].dish.restaurantId !== restaurantId) {
          if (!input.replace_cart)
            throw new CommerceError(
              'CART_RESTAURANT_CONFLICT',
              `Your cart has items from ${before.restaurant?.name ?? 'another restaurant'}. A cart holds one restaurant. Ask the user before replacing it (replace_cart: true).`,
              { current_restaurant_id: lines[0].dish.restaurantId, requested_restaurant_id: restaurantId },
            );
          lines = [];
        }
        const descriptions: string[] = [];
        for (const { dish, quantity } of requested) {
          const existing = lines.find((l) => l.dish.id === dish.id && l.actor === actor);
          if (existing) {
            existing.quantity += quantity;
            changedLineId = existing.id;
          } else {
            const id = shortId('ln', 10);
            lines.push({ actor, id, dish, quantity, position: nextPos() });
            changedLineId = id;
          }
          descriptions.push(`${quantity} × ${dish.name}`);
        }
        if (requested.length > 1) changedLineId = null;
        summary = 'Added ' + descriptions.join(', ');
        break;
      }
      case 'set_quantity': {
        const l = findLine(input.line_id);
        if (input.quantity === undefined) throw new CommerceError('VALIDATION_ERROR', 'quantity is required for set_quantity');
        if (input.quantity > l.quantity) await validateDish(l.dish);
        summary = `Set ${l.dish.name} quantity from ${l.quantity} to ${input.quantity}`;
        l.quantity = input.quantity;
        changedLineId = l.id;
        break;
      }
      case 'remove': {
        const l = findLine(input.line_id);
        lines = lines.filter((x) => x.id !== l.id);
        changedLineId = l.id;
        summary = `Removed ${l.dish.name}`;
        break;
      }
      case 'replace': {
        const l = findLine(input.line_id);
        if (!input.dish_id) throw new CommerceError('VALIDATION_ERROR', 'dish_id is required for replace');
        const dish = await loadDish(tx, input.dish_id);
        await validateDish(dish);
        const others = lines.filter((x) => x.id !== l.id);
        if (others.length && others[0].dish.restaurantId !== dish.restaurantId)
          throw new CommerceError('CART_RESTAURANT_CONFLICT', 'A replacement must come from the same restaurant as the rest of the cart', {
            current_restaurant_id: others[0].dish.restaurantId,
          });
        const qty = input.quantity ?? l.quantity;
        const dup = others.find((x) => x.dish.id === dish.id && x.actor === actor);
        if (dup) {
          dup.quantity += qty;
          lines = others;
          changedLineId = dup.id;
        } else {
          l.dish = dish;
          l.quantity = qty;
          changedLineId = l.id;
        }
        summary = `Replaced ${before.lines.find((x) => x.id === l.id)!.dish.name} with ${qty} x ${dish.name}`;
        break;
      }
      case 'set_constraints': {
        summary = 'Updated the cart limits';
        break;
      }
      case 'clear': {
        lines = [];
        summary = 'Cleared the cart';
        break;
      }
    }

    for (const l of lines) {
      if (l.quantity > ctx.config.maxLineQuantity)
        throw new CommerceError('QUANTITY_LIMIT', `At most ${ctx.config.maxLineQuantity} of one dish per order`);
    }
    if (lines.reduce((s, l) => s + l.quantity, 0) > ctx.config.maxCartItems)
      throw new CommerceError('QUANTITY_LIMIT', `At most ${ctx.config.maxCartItems} items per order`);

    // Evaluate the resulting cart. Changes that move toward compliance (lower
    // totals, removals) are always allowed; increases must stay within limits.
    if (lines.length === 0) {
      delete constraints.over_budget_acknowledged;
    }
    const nextCart: CartRow = { ...cart, constraints };
    const after = await computeCart(ctx, tx, user, nextCart, lines);
    const increased = after.totalPaise > before.totalPaise;
    const checkLimits = increased || op === 'replace' || op === 'add';
    if (checkLimits) {
      const budget = after.blocking.find((b) => b.code === 'BUDGET_EXCEEDED');
      if (budget)
        throw new CommerceError('BUDGET_EXCEEDED', `${budget.message}. Nothing was changed.`, {
          resulting_total: paiseToRupees(after.totalPaise),
          current_total: paiseToRupees(before.totalPaise),
          default_budget: user.profile.budgetPaise === null ? null : paiseToRupees(user.profile.budgetPaise),
          requested_max_total: constraints.max_total_paise === undefined ? null : paiseToRupees(constraints.max_total_paise),
          can_override_default_budget: !constraints.max_total_paise || after.totalPaise < (constraints.max_total_paise ?? 0),
        });
      const etaIssue = after.blocking.find((b) => b.code === 'CONSTRAINT_VIOLATION');
      if (etaIssue) throw new CommerceError('CONSTRAINT_VIOLATION', `${etaIssue.message}. Nothing was changed.`);
    }

    // Persist
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    if (lines.length)
      await tx
        .insert(cartItems)
        .values(
          lines.map((l, i) => ({ id: l.id, cartId: cart.id, dishId: l.dish.id, quantity: l.quantity, position: i, addedByUserId: l.actor || owner })),
        );
    const [updated] = await tx
      .update(carts)
      .set({
        version: cart.version + 1,
        restaurantId: lines[0]?.dish.restaurantId ?? null,
        constraints: lines.length || input.constraints ? constraints : {},
        updatedAt: ctx.now(),
      })
      .where(eq(carts.id, cart.id))
      .returning();
    await tx
      .update(confirmations)
      .set({ stage: 'superseded' })
      .where(and(eq(confirmations.cartId, cart.id), inArray(confirmations.stage, ['pending', 'extra_required'])));
    const final = await computeCart(ctx, tx, user, updated);
    const output: AddToCartOutput = { cart: final.view, change: { operation: op, line_id: changedLineId, summary } };
    if (input.request_id)
      await tx.insert(idempotencyKeys).values({ userId: principal.userId, scope: 'add_to_cart', key: input.request_id, response: output });
    return { output, changed: true, cartId: cart.id, owner };
  });
  if (result.changed) ctx.events.emit('cart', { userId: result.owner!, cartId: result.cartId, version: result.output.cart.version });
  return result.output;
}

export { stricterDiet };
