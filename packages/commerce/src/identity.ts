import { hash, verify } from '@node-rs/argon2';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { CITY_CENTRES, normaliseAllergens, normaliseCity, rupeesToPaise, toStoredAllergens, type Diet } from '@twiggy/contracts';
import { addresses, apiTokens, carts, confirmations, profiles, sessions, users, type DbOrTx } from '@twiggy/db';
import type { CommerceContext } from './context.js';
import { digest, newSecret } from './crypto.js';
import { CommerceError } from './errors.js';
import { parseDiet } from './policy.js';

export interface UserContext {
  userId: string;
  kind: 'user' | 'eval';
  name: string;
  profile: { diet: Diet; allergens: string[]; budgetPaise: number | null; policyVersion: number };
  address: { id: string; line1: string; city: string; lat: number | null; lng: number | null; isApproximate: boolean } | null;
}

export async function loadUserContext(db: DbOrTx, userId: string): Promise<UserContext> {
  const rows = await db
    .select({ user: users, profile: profiles })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId));
  const row = rows[0];
  if (!row) throw new CommerceError('UNAUTHORIZED', 'Unknown user');
  const addr = await db
    .select()
    .from(addresses)
    .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)))
    .limit(1);
  const a = addr[0];
  return {
    userId,
    kind: row.user.kind,
    name: row.user.name,
    profile: {
      diet: row.profile.diet,
      allergens: row.profile.allergens,
      budgetPaise: row.profile.budgetPaise,
      policyVersion: row.profile.policyVersion,
    },
    address: a ? { id: a.id, line1: a.line1, city: a.city, lat: a.lat, lng: a.lng, isApproximate: a.isApproximate } : null,
  };
}

// ---------------- passwords and sessions ----------------

export async function hashPassword(password: string): Promise<string> {
  // @node-rs/argon2 defaults to Argon2id.
  return hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(hashStr: string, password: string): Promise<boolean> {
  try {
    return await verify(hashStr, password);
  } catch {
    return false;
  }
}

export const SESSION_TTL_MS = 7 * 24 * 3600_000;

export async function createSession(ctx: CommerceContext, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = newSecret('tws');
  const expiresAt = new Date(ctx.now().getTime() + SESSION_TTL_MS);
  await ctx.db.insert(sessions).values({ tokenDigest: digest(token), userId, expiresAt });
  return { token, expiresAt };
}

export async function verifySession(ctx: CommerceContext, token: string): Promise<string | null> {
  if (!token || token.length > 200) return null;
  const rows = await ctx.db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.tokenDigest, digest(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, ctx.now())));
  return rows[0]?.userId ?? null;
}

export async function revokeSession(ctx: CommerceContext, token: string): Promise<void> {
  await ctx.db
    .update(sessions)
    .set({ revokedAt: ctx.now() })
    .where(eq(sessions.tokenDigest, digest(token)));
}

// ---------------- MCP bearer tokens ----------------

export async function createApiToken(
  ctx: CommerceContext,
  db: DbOrTx,
  userId: string,
  label: string,
  ttlMs: number,
): Promise<{ token: string; id: string; expiresAt: Date }> {
  const token = newSecret('twg');
  const expiresAt = new Date(ctx.now().getTime() + ttlMs);
  const [row] = await db
    .insert(apiTokens)
    .values({ userId, tokenDigest: digest(token), label, scope: 'mcp', expiresAt })
    .returning({ id: apiTokens.id });
  return { token, id: row.id, expiresAt };
}

export interface VerifiedToken {
  userId: string;
  tokenId: string;
  expiresAt: Date;
}

export async function verifyApiToken(ctx: CommerceContext, token: string): Promise<VerifiedToken | null> {
  if (!token || token.length > 200) return null;
  const now = ctx.now();
  const rows = await ctx.db
    .select({ id: apiTokens.id, userId: apiTokens.userId, expiresAt: apiTokens.expiresAt, lastUsedAt: apiTokens.lastUsedAt })
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenDigest, digest(token)), isNull(apiTokens.revokedAt), gt(apiTokens.expiresAt, now)));
  const row = rows[0];
  if (!row) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
    await ctx.db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.id));
  }
  return { userId: row.userId, tokenId: row.id, expiresAt: row.expiresAt };
}

export async function listApiTokens(ctx: CommerceContext, userId: string) {
  return ctx.db
    .select({
      id: apiTokens.id,
      label: apiTokens.label,
      expiresAt: apiTokens.expiresAt,
      revokedAt: apiTokens.revokedAt,
      lastUsedAt: apiTokens.lastUsedAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId));
}

export async function revokeApiToken(ctx: CommerceContext, userId: string, tokenId: string): Promise<boolean> {
  const res = await ctx.db
    .update(apiTokens)
    .set({ revokedAt: ctx.now() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  return res.length > 0;
}

// ---------------- users ----------------

export interface ProfileInput {
  diet: string;
  allergens?: string[];
  budget?: number | null;
  city: string;
  addressLine?: string;
  lat?: number;
  lng?: number;
}

interface NormalisedProfile {
  diet: Diet;
  allergens: string[];
  budgetPaise: number | null;
  city: string;
  servedCity: boolean;
  addressLine: string;
  lat: number | null;
  lng: number | null;
  isApproximate: boolean;
}

export function normaliseProfileInput(input: ProfileInput): NormalisedProfile {
  const diet = parseDiet(input.diet);
  if (!diet) throw new CommerceError('VALIDATION_ERROR', `diet must be one of veg, jain, eggetarian, nonveg (got "${input.diet}")`);
  const allergens = toStoredAllergens(normaliseAllergens(input.allergens ?? []));
  if (input.budget !== undefined && input.budget !== null && !(input.budget > 0))
    throw new CommerceError('VALIDATION_ERROR', 'budget must be a positive number of rupees');
  const city = normaliseCity(input.city);
  const hasCoords = typeof input.lat === 'number' && typeof input.lng === 'number';
  if (hasCoords && (Math.abs(input.lat!) > 90 || Math.abs(input.lng!) > 180)) throw new CommerceError('VALIDATION_ERROR', 'lat/lng out of range');
  const centre = city ? CITY_CENTRES[city] : null;
  return {
    diet,
    allergens,
    budgetPaise: input.budget ? rupeesToPaise(input.budget) : null,
    city: city ?? input.city.trim(),
    servedCity: !!city,
    addressLine: input.addressLine?.trim() || (centre ? `${centre.landmark}, ${city} (city centre)` : `${input.city.trim()} (unverified)`),
    lat: hasCoords ? input.lat! : (centre?.lat ?? null),
    lng: hasCoords ? input.lng! : (centre?.lng ?? null),
    isApproximate: !hasCoords,
  };
}

async function insertUserWithProfile(
  db: DbOrTx,
  u: { email: string | null; passwordHash: string | null; name: string; kind: 'user' | 'eval' },
  p: NormalisedProfile,
): Promise<string> {
  const [user] = await db.insert(users).values(u).returning({ id: users.id });
  await db.insert(profiles).values({ userId: user.id, diet: p.diet, allergens: p.allergens, budgetPaise: p.budgetPaise });
  await db.insert(addresses).values({
    userId: user.id,
    line1: p.addressLine,
    city: p.city,
    lat: p.lat,
    lng: p.lng,
    isDefault: true,
    isApproximate: p.isApproximate,
  });
  return user.id;
}

export async function signUp(
  ctx: CommerceContext,
  input: { email: string; password: string; name: string } & ProfileInput,
): Promise<{ userId: string }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new CommerceError('VALIDATION_ERROR', 'Invalid email');
  if (input.password.length < 8 || input.password.length > 200) throw new CommerceError('VALIDATION_ERROR', 'Password must be 8 to 200 characters');
  const p = normaliseProfileInput(input);
  const passwordHash = await hashPassword(input.password);
  try {
    const userId = await ctx.db.transaction((tx) =>
      insertUserWithProfile(tx, { email, passwordHash, name: input.name.trim().slice(0, 100) || 'Twiggy user', kind: 'user' }, p),
    );
    return { userId };
  } catch (e) {
    if ((e as { code?: string }).code === '23505' || (e as { cause?: { code?: string } }).cause?.code === '23505')
      throw new CommerceError('VALIDATION_ERROR', 'An account with this email already exists');
    throw e;
  }
}

export async function logIn(ctx: CommerceContext, email: string, password: string): Promise<{ userId: string } | null> {
  const rows = await ctx.db
    .select({ id: users.id, hash: users.passwordHash })
    .from(users)
    .where(and(eq(users.email, email.trim().toLowerCase()), eq(users.kind, 'user')));
  const row = rows[0];
  // Verify against a dummy hash when the user is missing to keep timing similar.
  dummyHash ??= hashPassword('dummy-password-for-timing');
  const ok = await verifyPassword(row?.hash ?? (await dummyHash), password);
  return row && ok ? { userId: row.id } : null;
}
let dummyHash: Promise<string> | null = null;

/**
 * Contract endpoint behind POST /api/eval/token: always creates a NEW isolated
 * user with the given profile and returns a fresh MCP bearer token.
 */
export async function createEvalUserWithToken(
  ctx: CommerceContext,
  input: { diet: string; allergens?: string[]; city: string; budget?: number },
  ttlMs: number,
): Promise<{ token: string; userId: string; servedCity: boolean }> {
  const p = normaliseProfileInput({ ...input, budget: input.budget ?? null });
  return ctx.db.transaction(async (tx) => {
    const userId = await insertUserWithProfile(tx, { email: null, passwordHash: null, name: 'Evaluator', kind: 'eval' }, p);
    const { token } = await createApiToken(ctx, tx, userId, 'eval', ttlMs);
    return { token, userId, servedCity: p.servedCity };
  });
}

import { invalidateGroup } from './shared.js';
export async function updateProfile(ctx: CommerceContext, userId: string, patch: Partial<ProfileInput> & { name?: string }): Promise<UserContext> {
  await ctx.db.transaction(async (tx) => {
    await invalidateGroup(tx, userId);
    const current = await loadUserContext(tx, userId);
    const merged = normaliseProfileInput({
      diet: patch.diet ?? current.profile.diet,
      allergens: patch.allergens ?? current.profile.allergens,
      budget: patch.budget === undefined ? (current.profile.budgetPaise ?? 0) / 100 || null : patch.budget,
      city: patch.city ?? current.address?.city ?? '',
      addressLine: patch.addressLine ?? (patch.city ? undefined : current.address?.line1),
      lat: patch.lat ?? (patch.city ? undefined : (current.address?.lat ?? undefined)),
      lng: patch.lng ?? (patch.city ? undefined : (current.address?.lng ?? undefined)),
    });
    await tx
      .update(profiles)
      .set({
        diet: merged.diet,
        allergens: merged.allergens,
        budgetPaise: merged.budgetPaise,
        policyVersion: sql`${profiles.policyVersion} + 1`,
        updatedAt: ctx.now(),
      })
      .where(eq(profiles.userId, userId));
    if (patch.name)
      await tx
        .update(users)
        .set({ name: patch.name.slice(0, 100) })
        .where(eq(users.id, userId));
    if (patch.city || patch.addressLine || patch.lat !== undefined) {
      await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
      await tx.insert(addresses).values({
        userId,
        line1: merged.addressLine,
        city: merged.city,
        lat: merged.lat,
        lng: merged.lng,
        isDefault: true,
        isApproximate: merged.isApproximate,
      });
    }
    // Any outstanding preview was approved under the old profile/address.
    const active = tx.select({ id: carts.id }).from(carts).where(eq(carts.userId, userId));
    await tx
      .update(confirmations)
      .set({ stage: 'superseded' })
      .where(and(inArray(confirmations.cartId, active), inArray(confirmations.stage, ['pending', 'extra_required'])));
  });
  return loadUserContext(ctx.db, userId);
}
