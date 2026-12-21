import { and, eq } from 'drizzle-orm';
import { carts, participants, profiles, sharedCarts, type DbOrTx, type Tx } from '@twiggy/db';
import type { UserContext } from './identity.js';
import { stricterDiet } from './policy.js';
import { CommerceError } from './errors.js';

export function deny(message: string): never {
  throw new CommerceError('CONSTRAINT_VIOLATION', message);
}
export async function membership(db: DbOrTx, userId: string) {
  return (
    await db
      .select({ cartId: participants.cartId, host: carts.userId })
      .from(participants)
      .innerJoin(carts, eq(carts.id, participants.cartId))
      .where(eq(participants.userId, userId))
  )[0];
}
export async function sharedPolicy(db: DbOrTx, user: UserContext, cartId?: string) {
  const members = await db
    .select({ diet: profiles.diet, allergens: profiles.allergens })
    .from(participants)
    .innerJoin(carts, eq(carts.id, participants.cartId))
    .innerJoin(profiles, eq(profiles.userId, participants.userId))
    .where(and(eq(carts.status, 'active'), eq(carts.userId, user.userId), cartId ? eq(carts.id, cartId) : undefined));
  const profile = { ...user.profile };
  for (const m of members) {
    profile.diet = stricterDiet(profile.diet, m.diet);
    profile.allergens = [...new Set([...profile.allergens, ...m.allergens])];
  }
  return { ...user, profile };
}
export async function requireLocked(tx: Tx, id: string) {
  const [group] = await tx.select().from(sharedCarts).where(eq(sharedCarts.cartId, id));
  if (group && !group.locked) deny('Lock the group cart before review.');
}
export async function invalidateGroup(tx: Tx, userId: string) {
  const m = await membership(tx, userId);
  if (!m) return;
  const [cart] = await tx.select().from(carts).where(eq(carts.id, m.cartId)).for('update');
  if (cart.status !== 'active' || (await membership(tx, userId))?.cartId !== m.cartId) return;
  await tx
    .update(carts)
    .set({ version: cart.version + 1 })
    .where(eq(carts.id, cart.id));
  await tx.update(sharedCarts).set({ locked: false }).where(eq(sharedCarts.cartId, cart.id));
}
