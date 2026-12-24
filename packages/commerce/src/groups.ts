import { and, eq, inArray } from 'drizzle-orm';
import { cartItems, carts, participants, sharedCarts, users, orders, type Tx } from '@twiggy/db';
import { z } from 'zod';
import { computeCart, getOrCreateActiveCart, mutateCart } from './cart.js';
import { digest, newSecret } from './crypto.js';
import { loadUserContext } from './identity.js';
import { membership, deny } from './shared.js';
import { searchRestaurants } from './catalog.js';
import type { CommerceContext } from './context.js';

export const GroupAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create') }),
  z.object({ action: z.literal('join'), token: z.string().min(32).max(100) }),
  z.object({
    action: z.enum(['lock', 'unlock', 'leave', 'end', 'revoke', 'invite', 'remove_member']),
    id: z.uuid(),
    alias: z.uuid().optional(),
    version: z.number().int(),
  }),
  z.object({
    action: z.literal('item'),
    id: z.uuid(),
    version: z.number().int(),
    item: z.union([
      z.object({ dish_id: z.string().max(30), quantity: z.number().int().min(1).max(50) }).strict(),
      z.object({ line_id: z.string().max(50), quantity: z.number().int().min(0).max(50) }).strict(),
    ]),
  }),
]);
type Action = z.infer<typeof GroupAction>;
async function lock(tx: Tx, id: string) {
  const [cart] = await tx.select().from(carts).where(eq(carts.id, id)).for('update');
  if (!cart) deny('Group unavailable.');
  return cart;
}
export async function groupAction(ctx: CommerceContext, userId: string, a: Action) {
  if (a.action === 'item') {
    const item = a.item;
    await mutateCart(
      ctx,
      { userId },
      {
        expected_version: a.version,
        ...('dish_id' in item
          ? item
          : item.quantity
            ? { operation: 'set_quantity', ...item }
            : { operation: 'remove', line_id: item.line_id }),
      },
      a.id,
    );
    return {};
  }
  const result = await ctx.db.transaction(async (tx) => {
    const invite = ['create', 'invite'].includes(a.action) ? newSecret('join') : undefined;
    const credentials = {
      inviteDigest: invite ? digest(invite) : null,
      expires: new Date(ctx.now().getTime() + 3600000),
    };
    const existing = await membership(tx, userId);
    if (a.action === 'create') {
      if (existing) deny('Leave your current group first.');
      const c = await getOrCreateActiveCart(tx, userId);
      if ((await tx.select().from(cartItems).where(eq(cartItems.cartId, c.id))).length)
        deny('Finish or clear your personal cart before starting a group.');
      await tx.insert(sharedCarts).values({ cartId: c.id, ...credentials });
      await tx.insert(participants).values({ cartId: c.id, userId });
      await tx
        .update(carts)
        .set({ version: c.version + 1, constraints: {} })
        .where(eq(carts.id, c.id));
      return { invite, ids: [userId] };
    }
    const hash = a.action === 'join' ? digest(a.token) : null;
    const id = hash
      ? (await tx.select().from(sharedCarts).where(eq(sharedCarts.inviteDigest, hash)))[0]?.cartId
      : existing?.cartId;
    if (!id || ('id' in a && a.id !== id)) deny('Group or invite unavailable.');
    const cart = await lock(tx, id);
    const [g] = await tx.select().from(sharedCarts).where(eq(sharedCarts.cartId, id));
    const members = await tx.select().from(participants).where(eq(participants.cartId, id));
    const ids = members.map((m) => m.userId);
    const host = cart.userId === userId;
    const where = eq(sharedCarts.cartId, id);
    if (!g) deny('Group unavailable.');
    if (a.action === 'join') {
      if (existing || g.locked || g.orderId || g.inviteDigest !== hash || g.expires <= ctx.now() || ids.length >= 12)
        deny('Invite expired, locked or unavailable. Leave any existing group first.');
      await tx.insert(participants).values({ cartId: id, userId });
      ids.push(userId);
      const quote = await computeCart(ctx, tx, await loadUserContext(tx, cart.userId), cart);
      if (quote.blocking.length) deny('This cart is incompatible with your preferences. Ask the host to review it.');
    } else {
      if (!ids.includes(userId) || (!host && a.action !== 'leave')) deny('Only the host can manage this group.');
      if (a.version !== cart.version) deny('Cart changed. Check the latest items.');
      if (g.orderId && !['leave', 'end'].includes(a.action)) deny('Order already submitted.');
      if (a.action === 'end' || a.action === 'leave' || a.action === 'remove_member') {
        if (host && a.action === 'leave') deny('Hosts must end the group.');
        const departing =
          a.action === 'end'
            ? ids.filter((x) => x !== userId)
            : a.action === 'leave'
              ? [userId]
              : members.filter((m) => m.alias === a.alias && m.userId !== userId).map((m) => m.userId);
        if (!departing.length && a.action !== 'end') deny('Member unavailable.');
        if (!g.orderId && departing.length)
          await tx.delete(cartItems).where(and(eq(cartItems.cartId, id), inArray(cartItems.addedByUserId, departing)));
        if (a.action === 'end') await tx.delete(sharedCarts).where(where);
        else {
          await tx
            .delete(participants)
            .where(and(eq(participants.cartId, id), inArray(participants.userId, departing)));
          await tx
            .update(sharedCarts)
            .set({ locked: !!g.orderId, ...(a.action === 'remove_member' ? { inviteDigest: null } : {}) })
            .where(where);
        }
      } else if (a.action === 'lock' || a.action === 'unlock') {
        if (a.action === 'lock') {
          const quote = await computeCart(ctx, tx, await loadUserContext(tx, userId), cart);
          if (!quote.view.checkout_eligible) deny('Resolve blocked items or add a dish first.');
        }
        await tx
          .update(sharedCarts)
          .set({ locked: a.action === 'lock' })
          .where(where);
      } else await tx.update(sharedCarts).set(credentials).where(where);
    }
    const [first] = await tx.select().from(cartItems).where(eq(cartItems.cartId, id));
    await tx
      .update(carts)
      .set({ version: cart.version + 1, ...(!first ? { restaurantId: null, constraints: {} } : {}) })
      .where(eq(carts.id, id));
    return { ids, invite };
  });
  for (const id of result.ids) ctx.events.emit('thread', { userId: id });
  return { invite: result.invite };
}

export async function groupView(ctx: CommerceContext, userId: string, menu = false) {
  return ctx.db.transaction(async (tx) => {
    const m = await membership(tx, userId);
    if (!m) return null;
    const cart = await lock(tx, m.cartId);
    const [g] = await tx.select().from(sharedCarts).where(eq(sharedCarts.cartId, cart.id));
    const people = await tx
      .select({ id: participants.userId, name: users.name, alias: participants.alias })
      .from(participants)
      .innerJoin(users, eq(users.id, participants.userId))
      .where(eq(participants.cartId, cart.id));
    if (!g || !people.some((p) => p.id === userId)) return null;
    const host = m.host === userId;
    const { view, lines } = await computeCart(ctx, tx, await loadUserContext(tx, m.host), cart);
    const items = view.items.map((l, i) => ({ ...l, alias: people.find((p) => p.id === lines[i].actor)?.alias }));
    const status = g.orderId ? (await tx.select().from(orders).where(eq(orders.id, g.orderId)))[0]?.status : null;
    const options =
      menu && !g.locked && !status
        ? (
            await searchRestaurants(
              ctx,
              { userId: m.host },
              {
                limit: 20,
                dishes_per_restaurant: 25,
                diet: view.constraints.diet ?? undefined,
                exclude_allergens: view.constraints.exclude_allergens,
                max_eta_minutes: view.constraints.max_eta_minutes ?? undefined,
              },
              tx,
            )
          ).results
            .filter((r) => !cart.restaurantId || cart.restaurantId === r.restaurant_id)
            .flatMap((r) =>
              r.matching_dishes.map((d) => ({
                name: d.name,
                id: d.dish_id,
                price: d.price,
                restaurant: r.name,
                allergens: d.allergens,
                eta: d.eta_minutes,
                spice: d.spice_level,
                diet: d.jain_friendly ? 'Jain' : d.veg_type,
              })),
            )
            .filter(
              (d) =>
                (view.budget_remaining === null || d.price <= view.budget_remaining) &&
                (!view.constraints.max_total_exclusive ||
                  view.constraints.max_total === null ||
                  view.total + d.price < view.constraints.max_total),
            )
        : [];
    return {
      id: cart.id,
      version: cart.version,
      host,
      locked: g.locked,
      status,
      /** Only the host placed the order and can open its tracker. */
      order_id: host ? (g.orderId ?? null) : null,
      expires: g.inviteDigest ? g.expires : null,
      items,
      options,
      blocked: view.blocking_issues.length > 0,
      total: view.total,
      budget: view.budget_limit,
      restaurant: view.restaurant?.name,
      people: people.map((p) => ({
        alias: p.alias,
        name: p.name,
        self: p.id === userId,
        host: p.id === m.host,
        subtotal: items.filter((l) => l.alias === p.alias).reduce((s, l) => s + l.line_total, 0),
      })),
    };
  });
}
export async function broadcastGroup(ctx: CommerceContext, userId: string) {
  const m = await membership(ctx.db, userId);
  if (!m) return;
  const people = await ctx.db.select().from(participants).where(eq(participants.cartId, m.cartId));
  for (const p of people) ctx.events.emit('thread', { userId: p.userId });
}
