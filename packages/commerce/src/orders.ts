import { and, asc, desc, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import {
  paiseToRupees,
  toPlainLabel,
  type CancelOrderOutput,
  type OrderStatus,
  type TrackOrderOutput,
} from '@twiggy/contracts';
import { orderEvents, orderItems, orders, type Tx } from '@twiggy/db';
import type { CommerceContext, OrderEventMessage, Principal } from './context.js';
import { CommerceError } from './errors.js';

export const LIFECYCLE: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export const CANCELLABLE: ReadonlySet<OrderStatus> = new Set(['PLACED', 'ACCEPTED']);
const TERMINAL: ReadonlySet<OrderStatus> = new Set(['DELIVERED', 'CANCELLED']);

type OrderRow = typeof orders.$inferSelect;

/**
 * Advances a locked order through every transition that is due at `now`.
 * Each event is stamped with its scheduled time, so catch-up after a restart
 * produces the same timeline as a live worker. Idempotent.
 */
async function advanceLocked(ctx: CommerceContext, tx: Tx, order: OrderRow): Promise<{ order: OrderRow; emitted: OrderEventMessage[] }> {
  const now = ctx.now();
  const offsets = ctx.config.simulatorOffsetsSeconds;
  const emitted: OrderEventMessage[] = [];
  let o = order;
  while (!TERMINAL.has(o.status) && o.nextTransitionAt && o.nextTransitionAt <= now) {
    const idx = LIFECYCLE.indexOf(o.status);
    const next = LIFECYCLE[idx + 1];
    const at = o.nextTransitionAt;
    const nextAt = idx + 1 < offsets.length ? new Date(o.placedAt.getTime() + offsets[idx + 1] * 1000) : null;
    const [updated] = await tx
      .update(orders)
      .set({
        status: next,
        statusUpdatedAt: at,
        nextTransitionAt: next === 'DELIVERED' ? null : nextAt,
        deliveredAt: next === 'DELIVERED' ? at : null,
      })
      .where(and(eq(orders.id, o.id), eq(orders.status, o.status)))
      .returning();
    if (!updated) break;
    await tx.insert(orderEvents).values({ orderId: o.id, userId: o.userId, status: next, at }).onConflictDoNothing();
    emitted.push({ userId: o.userId, orderId: o.id, status: next, at: at.toISOString() });
    o = updated;
  }
  return { order: o, emitted };
}

async function lockOwnedOrder(tx: Tx, userId: string, orderId: string): Promise<OrderRow> {
  const rows = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId.trim()), eq(orders.userId, userId)))
    .for('update');
  // Orders of other users are indistinguishable from missing ones.
  if (!rows[0]) throw new CommerceError('ORDER_NOT_FOUND', `No order ${toPlainLabel(orderId, 40)} found for your account`);
  return rows[0];
}

function emitAll(ctx: CommerceContext, events: OrderEventMessage[]) {
  for (const e of events) ctx.events.emit('order', e);
}

async function describe(tx: Tx, o: OrderRow): Promise<TrackOrderOutput> {
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, o.id)).orderBy(asc(orderItems.id));
  const events = await tx.select().from(orderEvents).where(eq(orderEvents.orderId, o.id)).orderBy(asc(orderEvents.at), asc(orderEvents.id));
  const eta = o.etaMinutes;
  return {
    order_id: o.id,
    status: o.status,
    restaurant: { restaurant_id: o.restaurantId, name: toPlainLabel(o.restaurantName, 80) },
    items: items.map((i) => ({ dish_id: i.dishId, name: toPlainLabel(i.dishName, 80), quantity: i.quantity, line_total: paiseToRupees(i.lineTotalPaise) })),
    total: paiseToRupees(o.totalPaise),
    placed_at: o.placedAt.toISOString(),
    eta_minutes: eta,
    estimated_delivery_at: eta === null ? null : new Date(o.placedAt.getTime() + eta * 60_000).toISOString(),
    timeline: events.map((e) => ({ status: e.status as OrderStatus, at: e.at.toISOString() })),
    can_cancel: CANCELLABLE.has(o.status),
    simulated: true,
    note: 'Simulated delivery. Status advances on an accelerated demo clock; eta_minutes is the real-world estimate.',
  };
}

export async function trackOrder(ctx: CommerceContext, principal: Principal, orderId: string): Promise<TrackOrderOutput> {
  const res = await ctx.db.transaction(async (tx) => {
    const locked = await lockOwnedOrder(tx, principal.userId, orderId);
    const { order, emitted } = await advanceLocked(ctx, tx, locked);
    return { out: await describe(tx, order), emitted };
  });
  emitAll(ctx, res.emitted);
  return res.out;
}

export async function cancelOrder(ctx: CommerceContext, principal: Principal, orderId: string, reason?: string): Promise<CancelOrderOutput> {
  const res = await ctx.db.transaction(async (tx) => {
    const locked = await lockOwnedOrder(tx, principal.userId, orderId);
    const { order, emitted } = await advanceLocked(ctx, tx, locked);
    if (!CANCELLABLE.has(order.status))
      return {
        error: new CommerceError('NOT_CANCELLABLE', `Order ${order.id} is ${order.status} and can no longer be cancelled. Orders can be cancelled while PLACED or ACCEPTED.`, {
          status: order.status,
        }),
        emitted,
      };
    const now = ctx.now();
    const cleanReason = reason ? toPlainLabel(reason, 200) : null;
    await tx
      .update(orders)
      .set({ status: 'CANCELLED', statusUpdatedAt: now, cancelledAt: now, cancelReason: cleanReason, nextTransitionAt: null })
      .where(eq(orders.id, order.id));
    await tx.insert(orderEvents).values({ orderId: order.id, userId: order.userId, status: 'CANCELLED', at: now, note: cleanReason }).onConflictDoNothing();
    emitted.push({ userId: order.userId, orderId: order.id, status: 'CANCELLED', at: now.toISOString() });
    return { out: { order_id: order.id, status: 'CANCELLED' as const, cancelled_at: now.toISOString(), reason: cleanReason }, emitted };
  });
  emitAll(ctx, res.emitted);
  if ('error' in res && res.error) throw res.error;
  return res.out!;
}

export async function listOrders(ctx: CommerceContext, principal: Principal, limit = 20) {
  const rows = await ctx.db
    .select()
    .from(orders)
    .where(eq(orders.userId, principal.userId))
    .orderBy(desc(orders.placedAt))
    .limit(Math.min(limit, 100));
  return rows.map((o) => ({
    order_id: o.id,
    status: o.status,
    restaurant: { restaurant_id: o.restaurantId, name: toPlainLabel(o.restaurantName, 80) },
    total: paiseToRupees(o.totalPaise),
    placed_at: o.placedAt.toISOString(),
    can_cancel: CANCELLABLE.has(o.status),
  }));
}

/** One simulator pass: advances every due order. Safe to run concurrently (SKIP LOCKED). */
export async function advanceDueOrders(ctx: CommerceContext, batch = 100): Promise<number> {
  const now = ctx.now();
  const due = await ctx.db
    .select({ id: orders.id })
    .from(orders)
    .where(and(isNotNull(orders.nextTransitionAt), lte(orders.nextTransitionAt, now), inArray(orders.status, ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'])))
    .limit(batch);
  let advanced = 0;
  for (const { id } of due) {
    const emitted = await ctx.db.transaction(async (tx) => {
      const rows = await tx.select().from(orders).where(eq(orders.id, id)).for('update', { skipLocked: true });
      if (!rows[0]) return [];
      return (await advanceLocked(ctx, tx, rows[0])).emitted;
    });
    advanced += emitted.length;
    emitAll(ctx, emitted);
  }
  return advanced;
}

export function startSimulator(ctx: CommerceContext, tickMs: number, log: (msg: string) => void = () => {}): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const n = await advanceDueOrders(ctx);
      if (n) log(`simulator advanced ${n} order transition(s)`);
    } catch (e) {
      log(`simulator error: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  }, tickMs);
  timer.unref();
  return () => clearInterval(timer);
}

export { sql };
