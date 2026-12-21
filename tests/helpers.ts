import { sql } from 'drizzle-orm';
import { createCommerceContext, createEvalUserWithToken, type CommerceContext, type CommerceConfig } from '@twiggy/commerce';
import { createDb, loadEnv, type DbHandle } from '@twiggy/db';

loadEnv();

/** 12:30 IST on a Monday: every 10:00-23:00 restaurant is open. */
export const NOON_IST = new Date('2026-12-21T07:00:00Z');

export interface TestEnv {
  handle: DbHandle;
  ctx: CommerceContext;
  clock: { now: Date };
  setTime(d: Date | string): void;
  advance(ms: number): void;
  close(): Promise<void>;
}

export function testEnv(config: Partial<CommerceConfig> = {}): TestEnv {
  const handle = createDb(process.env.DATABASE_URL_TEST!, { max: 8 });
  const clock = { now: NOON_IST };
  const ctx = createCommerceContext(handle.db, config, () => clock.now);
  return {
    handle,
    ctx,
    clock,
    setTime: (d) => (clock.now = new Date(d)),
    advance: (ms) => (clock.now = new Date(clock.now.getTime() + ms)),
    close: () => handle.close(),
  };
}

export async function newUser(
  env: TestEnv,
  profile: { diet: string; allergens?: string[]; city?: string; budget?: number } = { diet: 'nonveg' },
): Promise<{ userId: string; token: string }> {
  const r = await createEvalUserWithToken(env.ctx, { city: 'Bengaluru', allergens: [], ...profile }, 3600_000);
  return { userId: r.userId, token: r.token };
}

export interface DishFact {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  price_paise: number;
  prep_minutes: number;
  spice_level: number;
  city: string;
  is_open: boolean;
  open_hours: string;
}

/** Test-only catalogue lookup (never used by production code). */
export async function findDishes(env: TestEnv, where: ReturnType<typeof sql>, limit = 5): Promise<DishFact[]> {
  const res = await env.handle.db.execute(sql`
    select d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.allergens, d.price_paise, d.prep_minutes, d.spice_level,
           r.city, r.is_open, r.open_hours
    from dishes d join restaurants r on r.id = d.restaurant_id
    where ${where}
    order by d.id limit ${limit}`);
  return res.rows as unknown as DishFact[];
}

export async function findDish(env: TestEnv, where: ReturnType<typeof sql>): Promise<DishFact> {
  const [d] = await findDishes(env, where, 1);
  if (!d) throw new Error('test fixture dish not found');
  return d;
}

/** Dish in an open, daytime (10:00-23:00) Bengaluru restaurant. */
export const OPEN_BLR = sql`r.city = 'Bengaluru' and r.is_open and r.open_hours = '10:00-23:00'`;
