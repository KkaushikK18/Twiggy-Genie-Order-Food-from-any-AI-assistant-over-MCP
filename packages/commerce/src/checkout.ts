import { and, eq, inArray } from 'drizzle-orm';
import {
  HIGH_VALUE_THRESHOLD_PAISE,
  paiseToRupees,
  toPlainLabel,
  type PlaceOrderInput,
  type PlaceOrderOutput,
  type PreviewOrderInput,
  type PreviewOrderOutput,
} from '@twiggy/contracts';
import { carts, confirmations, orderEvents, orderItems, orders, type Tx } from '@twiggy/db';
import { requireLocked } from './shared.js';
import { sharedCarts } from '@twiggy/db';
import { computeCart, type CartComputation } from './cart.js';
import type { CommerceContext, Principal } from './context.js';
import { digest, newSecret, shortId } from './crypto.js';
import { CommerceError } from './errors.js';
import { loadUserContext } from './identity.js';

type ExtraReason = 'total_above_2000' | 'over_default_budget';

interface Snapshot {
  restaurant_id: string;
  restaurant_name: string;
  items: PreviewOrderOutput['items'];
  subtotal_paise: number;
  delivery_fee_paise: number;
  taxes_paise: number;
  total_paise: number;
  eta_minutes: number | null;
  address: { id: string; line1: string; city: string; lat: number | null; lng: number | null };
  policy_version: number;
}

export function maskAddress(line1: string, city: string): string {
  const clean = toPlainLabel(line1, 80);
  const first = clean.split(',')[0] ?? clean;
  const masked = first.length > 6 ? `${first.slice(0, 3)}${'•'.repeat(Math.min(6, first.length - 3))}` : first;
  return `${masked}, ${city}`;
}

function snapshotOf(comp: CartComputation): Snapshot {
  const a = comp.user.address!;
  return {
    restaurant_id: comp.restaurant!.id,
    restaurant_name: comp.restaurant!.name,
    items: comp.view.items,
    subtotal_paise: comp.subtotalPaise,
    delivery_fee_paise: 0,
    taxes_paise: 0,
    total_paise: comp.totalPaise,
    eta_minutes: comp.etaMinutes,
    address: { id: a.id, line1: a.line1, city: a.city, lat: a.lat, lng: a.lng },
    policy_version: comp.user.profile.policyVersion,
  };
}

function sameQuote(a: Snapshot, b: Snapshot): boolean {
  const key = (s: Snapshot) =>
    JSON.stringify([s.restaurant_id, s.total_paise, s.items.map((i) => [i.dish_id, i.quantity, i.unit_price]), s.address.id, s.policy_version]);
  return key(a) === key(b);
}

function extraReasons(comp: CartComputation): ExtraReason[] {
  const r: ExtraReason[] = [];
  if (comp.totalPaise > HIGH_VALUE_THRESHOLD_PAISE) r.push('total_above_2000');
  if (comp.overDefaultBudget) r.push('over_default_budget');
  return r;
}

function throwBlocking(comp: CartComputation): void {
  if (comp.lines.length === 0) throw new CommerceError('CART_EMPTY', 'Your cart is empty');
  if (comp.blocking.length) {
    const b = comp.blocking[0];
    throw new CommerceError(b.code as never, `${b.message}. Fix the cart before checkout.`, { blocking_issues: comp.blocking });
  }
}

async function lockActiveCart(tx: Tx, userId: string) {
  const rows = await tx
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, 'active')))
    .for('update');
  return rows[0] ?? null;
}

/**
 * Creates a single-use, 5-minute confirmation bound to the user, the exact cart
 * version, the quote, the address and the profile policy version. Creates no order.
 */
export async function previewOrder(ctx: CommerceContext, principal: Principal, input: PreviewOrderInput): Promise<PreviewOrderOutput> {
  return ctx.db.transaction(async (tx) => {
    const user = await loadUserContext(tx, principal.userId);
    const cart = await lockActiveCart(tx, principal.userId);
    if (!cart) throw new CommerceError('CART_EMPTY', 'Your cart is empty');
    if (input.expected_version !== undefined && input.expected_version !== cart.version)
      throw new CommerceError('VERSION_CONFLICT', `Cart is at version ${cart.version}, not ${input.expected_version}`, {
        current_version: cart.version,
      });
    await requireLocked(tx, cart.id);
    const comp = await computeCart(ctx, tx, user, cart);
    throwBlocking(comp);

    await tx
      .update(confirmations)
      .set({ stage: 'superseded' })
      .where(and(eq(confirmations.cartId, cart.id), inArray(confirmations.stage, ['pending', 'extra_required'])));

    const token = newSecret('cnf');
    const now = ctx.now();
    const expiresAt = new Date(now.getTime() + ctx.config.confirmationTtlMs);
    const snap = snapshotOf(comp);
    const reasons = extraReasons(comp);
    await tx.insert(confirmations).values({
      tokenDigest: digest(token),
      userId: principal.userId,
      cartId: cart.id,
      cartVersion: cart.version,
      policyVersion: user.profile.policyVersion,
      addressId: user.address!.id,
      snapshot: snap,
      totalPaise: comp.totalPaise,
      stage: 'pending',
      extraReasons: reasons,
      expiresAt,
    });
    const extra = reasons.length > 0;
    return {
      confirmation_id: token,
      expires_at: expiresAt.toISOString(),
      cart_version: cart.version,
      restaurant: { restaurant_id: snap.restaurant_id, name: toPlainLabel(snap.restaurant_name, 80) },
      items: snap.items,
      subtotal: paiseToRupees(snap.subtotal_paise),
      delivery_fee: 0,
      taxes: 0,
      total: paiseToRupees(snap.total_paise),
      currency: 'INR',
      eta_minutes: snap.eta_minutes,
      delivery_address: maskAddress(snap.address.line1, snap.address.city),
      requires_extra_confirmation: extra,
      extra_confirmation_reasons: reasons,
      budget_limit: comp.view.budget_limit,
      warnings: comp.warnings,
      next_action: extra
        ? 'Show this preview to the user and wait for an explicit "yes". Then call place_order with confirmation_id; it will ask for a second explicit confirmation because of the amount.'
        : 'Show this preview to the user and wait for an explicit "yes" before calling place_order with confirmation_id. Any cart change invalidates it.',
    };
  });
}

/**
 * Places an order only with a valid, unexpired, unconsumed confirmation for the
 * caller's unchanged cart. Lock order is cart -> confirmation (same as cart
 * mutations) to avoid deadlocks; the unique index on orders.confirmation_id
 * guarantees at most one order per confirmation.
 */
export async function placeOrder(ctx: CommerceContext, principal: Principal, input: PlaceOrderInput): Promise<PlaceOrderOutput> {
  const result = await ctx.db.transaction(async (tx) => {
    const tokenDigest = digest(input.confirmation_id.trim());
    const found = await tx.select().from(confirmations).where(eq(confirmations.tokenDigest, tokenDigest));
    // Another user's confirmation looks exactly like a non-existent one.
    if (!found[0] || found[0].userId !== principal.userId)
      throw new CommerceError('CONFIRMATION_INVALID', 'This confirmation id is not valid. Call preview_order to get a new one.');

    const cart = await tx.select().from(carts).where(eq(carts.id, found[0].cartId)).for('update');
    const [conf] = await tx.select().from(confirmations).where(eq(confirmations.id, found[0].id)).for('update');
    const now = ctx.now();

    if (conf.stage === 'consumed') {
      const existing = await tx.select({ id: orders.id }).from(orders).where(eq(orders.confirmationId, conf.id));
      throw new CommerceError('CONFIRMATION_USED', 'This confirmation was already used to place an order. It cannot be reused.', {
        order_id: existing[0]?.id ?? null,
      });
    }
    if (conf.stage === 'superseded')
      throw new CommerceError(
        'CONFIRMATION_SUPERSEDED',
        'The cart or profile changed after this preview. Call preview_order again and re-confirm with the user.',
      );

    const reasons = conf.extraReasons as ExtraReason[];
    if (conf.stage === 'pending' && now >= conf.expiresAt)
      throw new CommerceError('CONFIRMATION_EXPIRED', 'This confirmation expired. Call preview_order again.');
    if (conf.stage === 'extra_required' && conf.extraExpiresAt && now >= conf.extraExpiresAt)
      throw new CommerceError('CONFIRMATION_EXPIRED', 'The second confirmation expired. Call preview_order again.');

    const c = cart[0];
    if (!c || c.status !== 'active' || c.version !== conf.cartVersion)
      throw new CommerceError('CART_CHANGED', 'Your cart has changed since the preview. Please review it again with preview_order.');

    const user = await loadUserContext(tx, principal.userId);
    if (user.profile.policyVersion !== conf.policyVersion || user.address?.id !== conf.addressId)
      throw new CommerceError('CART_CHANGED', 'Your profile or delivery address changed since the preview. Please preview again.');
    await requireLocked(tx, c.id);
    const comp = await computeCart(ctx, tx, user, c);
    throwBlocking(comp);
    const snap = conf.snapshot as Snapshot;
    const current = snapshotOf(comp);
    if (!sameQuote(snap, current))
      throw new CommerceError('QUOTE_CHANGED', 'Prices or items changed since the preview. Please preview again.', {
        previewed_total: paiseToRupees(snap.total_paise),
        current_total: paiseToRupees(current.total_paise),
      });

    // Second explicit confirmation for high-value or over-budget orders.
    if (reasons.length) {
      const issueChallenge = async () => {
        const challenge = newSecret('xcf');
        const extraExpiresAt = new Date(now.getTime() + ctx.config.extraConfirmationTtlMs);
        await tx
          .update(confirmations)
          .set({ stage: 'extra_required', extraChallengeDigest: digest(challenge), extraExpiresAt })
          .where(eq(confirmations.id, conf.id));
        const why = [
          reasons.includes('total_above_2000') ? `the total ₹${paiseToRupees(snap.total_paise)} is above ₹2,000` : null,
          reasons.includes('over_default_budget') && user.profile.budgetPaise !== null
            ? `it is above the default budget of ₹${paiseToRupees(user.profile.budgetPaise)}`
            : null,
        ]
          .filter(Boolean)
          .join(' and ');
        const out: PlaceOrderOutput = {
          status: 'EXTRA_CONFIRMATION_REQUIRED',
          order_id: null,
          total: paiseToRupees(snap.total_paise),
          eta_minutes: snap.eta_minutes,
          placed_at: null,
          extra_confirmation_token: challenge,
          extra_confirmation_expires_at: extraExpiresAt.toISOString(),
          extra_confirmation_reasons: reasons,
          message: `No order was placed. Because ${why}, ask the user to confirm this exact amount once more. Only after a second explicit "yes", call place_order again with the same confirmation_id and this extra_confirmation_token.`,
        };
        return { kind: 'challenge' as const, out };
      };
      if (conf.stage === 'pending') return issueChallenge();
      if (!input.extra_confirmation_token) return issueChallenge();
      if (!conf.extraChallengeDigest || digest(input.extra_confirmation_token.trim()) !== conf.extraChallengeDigest)
        throw new CommerceError('EXTRA_CONFIRMATION_INVALID', 'The extra confirmation token is not valid for this order.');
    }

    // Create the order atomically.
    const orderId = shortId('ord', 12);
    const offsets = ctx.config.simulatorOffsetsSeconds;
    await tx.insert(orders).values({
      id: orderId,
      userId: principal.userId,
      confirmationId: conf.id,
      restaurantId: snap.restaurant_id,
      restaurantName: snap.restaurant_name,
      status: 'PLACED',
      subtotalPaise: snap.subtotal_paise,
      deliveryFeePaise: snap.delivery_fee_paise,
      taxesPaise: snap.taxes_paise,
      totalPaise: snap.total_paise,
      etaMinutes: snap.eta_minutes,
      deliverySnapshot: snap.address,
      placedAt: now,
      statusUpdatedAt: now,
      nextTransitionAt: new Date(now.getTime() + offsets[0] * 1000),
    });
    await tx.insert(orderItems).values(
      comp.lines.map((l) => ({
        orderId,
        dishId: l.dish.id,
        dishName: l.dish.name,
        vegType: l.dish.vegType,
        allergens: l.dish.allergens,
        unitPricePaise: l.dish.pricePaise,
        quantity: l.quantity,
        lineTotalPaise: l.dish.pricePaise * l.quantity,
      })),
    );
    await tx.insert(orderEvents).values({ orderId, userId: principal.userId, status: 'PLACED', at: now });
    await tx.update(confirmations).set({ stage: 'consumed', consumedAt: now }).where(eq(confirmations.id, conf.id));
    await tx.update(sharedCarts).set({ orderId, inviteDigest: null }).where(eq(sharedCarts.cartId, c.id));
    await tx.update(carts).set({ status: 'checked_out', updatedAt: now }).where(eq(carts.id, c.id));
    const out: PlaceOrderOutput = {
      status: 'PLACED',
      order_id: orderId,
      total: paiseToRupees(snap.total_paise),
      eta_minutes: snap.eta_minutes,
      placed_at: now.toISOString(),
      extra_confirmation_token: null,
      extra_confirmation_expires_at: null,
      extra_confirmation_reasons: reasons,
      message: `Order ${orderId} placed (simulated). Use track_order for live status.`,
    };
    return { kind: 'placed' as const, out, at: now };
  });
  if (result.kind === 'placed')
    ctx.events.emit('order', { userId: principal.userId, orderId: result.out.order_id!, status: 'PLACED', at: result.at.toISOString() });
  return result.out;
}
