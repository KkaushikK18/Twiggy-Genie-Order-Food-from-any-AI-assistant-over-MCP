import { and, eq, notInArray, sql } from 'drizzle-orm';
import { datasetMeta, dishes, restaurants, type Db } from '@twiggy/db';
import { looksLikeInstructions } from '@twiggy/contracts';
import type { CanonicalDataset } from './canonical.js';
import { catalogueVersion, validateDataset } from './validate.js';

export interface SeedResult {
  catalogueVersion: string;
  restaurants: number;
  dishes: number;
  delistedRestaurants: number;
  delistedDishes: number;
  unchanged: boolean;
}

const CHUNK = 500;

/**
 * Transactional, idempotent catalogue seed.
 * - Refuses to seed a dataset that fails validation.
 * - Upserts by source id, so re-running is safe and preserves user carts/orders.
 * - Records that disappear from the source are delisted, not deleted, so
 *   historical orders and carts keep their references.
 */
export async function seedCatalogue(db: Db, ds: CanonicalDataset): Promise<SeedResult> {
  const report = validateDataset(ds);
  if (!report.ok) {
    throw new Error(`Refusing to seed: dataset has ${report.errors.length} validation errors (run npm run data:validate)`);
  }
  const version = catalogueVersion(ds);

  return db.transaction(async (tx) => {
    // Serialise concurrent seeds.
    await tx.execute(sql`select pg_advisory_xact_lock(424242)`);
    const existing = await tx.select().from(datasetMeta).where(eq(datasetMeta.key, 'catalogue'));
    const prev = existing[0]?.value as { version?: string } | undefined;

    const now = new Date();
    for (let i = 0; i < ds.restaurants.length; i += CHUNK) {
      const rows = ds.restaurants.slice(i, i + CHUNK).map((r) => ({
        id: r.id,
        datasetSource: ds.source,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rawDescription: r.description,
        descriptionFlagged: looksLikeInstructions(r.description),
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        priceBand: r.priceBand,
        openHours: r.openHours,
        opensAtMinute: r.opensAtMinute,
        closesAtMinute: r.closesAtMinute,
        isOpen: r.isOpen,
        delisted: false,
        updatedAt: now,
      }));
      await tx
        .insert(restaurants)
        .values(rows)
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            datasetSource: sql`excluded.dataset_source`,
            name: sql`excluded.name`,
            city: sql`excluded.city`,
            cuisine: sql`excluded.cuisine`,
            rawDescription: sql`excluded.raw_description`,
            descriptionFlagged: sql`excluded.description_flagged`,
            lat: sql`excluded.lat`,
            lng: sql`excluded.lng`,
            rating: sql`excluded.rating`,
            priceBand: sql`excluded.price_band`,
            openHours: sql`excluded.open_hours`,
            opensAtMinute: sql`excluded.opens_at_minute`,
            closesAtMinute: sql`excluded.closes_at_minute`,
            isOpen: sql`excluded.is_open`,
            delisted: sql`false`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }
    for (let i = 0; i < ds.dishes.length; i += CHUNK) {
      const rows = ds.dishes.slice(i, i + CHUNK).map((d) => ({
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        baseName: d.baseName,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        allergensKnown: d.allergensKnown,
        pricePaise: d.pricePaise,
        prepMinutes: d.prepMinutes,
        rating: d.rating,
        isAvailable: d.isAvailable,
        delisted: false,
        updatedAt: now,
      }));
      await tx
        .insert(dishes)
        .values(rows)
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sql`excluded.restaurant_id`,
            name: sql`excluded.name`,
            baseName: sql`excluded.base_name`,
            vegType: sql`excluded.veg_type`,
            jainFriendly: sql`excluded.jain_friendly`,
            spiceLevel: sql`excluded.spice_level`,
            allergens: sql`excluded.allergens`,
            allergensKnown: sql`excluded.allergens_known`,
            pricePaise: sql`excluded.price_paise`,
            prepMinutes: sql`excluded.prep_minutes`,
            rating: sql`excluded.rating`,
            isAvailable: sql`excluded.is_available`,
            delisted: sql`false`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }

    const keepR = ds.restaurants.map((r) => r.id);
    const keepD = ds.dishes.map((d) => d.id);
    const delR = await tx
      .update(restaurants)
      .set({ delisted: true, updatedAt: now })
      .where(and(notInArray(restaurants.id, keepR), eq(restaurants.delisted, false)))
      .returning({ id: restaurants.id });
    const delD = await tx
      .update(dishes)
      .set({ delisted: true, updatedAt: now })
      .where(and(notInArray(dishes.id, keepD), eq(dishes.delisted, false)))
      .returning({ id: dishes.id });

    const value = {
      version,
      source: ds.source,
      files: ds.files,
      restaurants: ds.restaurants.length,
      dishes: ds.dishes.length,
      seededAt: now.toISOString(),
    };
    await tx
      .insert(datasetMeta)
      .values({ key: 'catalogue', value, updatedAt: now })
      .onConflictDoUpdate({ target: datasetMeta.key, set: { value, updatedAt: now } });

    return {
      catalogueVersion: version,
      restaurants: ds.restaurants.length,
      dishes: ds.dishes.length,
      delistedRestaurants: delR.length,
      delistedDishes: delD.length,
      unchanged: prev?.version === version,
    };
  });
}
