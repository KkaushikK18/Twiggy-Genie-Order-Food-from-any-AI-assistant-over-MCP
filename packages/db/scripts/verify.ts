import { sql } from 'drizzle-orm';
import { createDb, databaseUrl } from '../src/index.js';
import { catalogueVersion, loadConfiguredDataset } from '@twiggy/dataset';

/** Verifies the seeded database against the configured dataset. Exit code 1 on any failure. */
const ds = loadConfiguredDataset();
const expectedVersion = catalogueVersion(ds);
const handle = createDb(databaseUrl(), { max: 1 });
const failures: string[] = [];
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures.push(msg);
};

try {
  const q = async <T>(s: ReturnType<typeof sql>) => (await handle.db.execute(s)).rows as T[];
  const [meta] = await q<{ value: { version: string; source: string } }>(sql`select value from dataset_meta where key='catalogue'`);
  check(!!meta, 'catalogue metadata present');
  check(meta?.value.version === expectedVersion, `catalogue version ${meta?.value.version} == ${expectedVersion}`);
  check(meta?.value.source === ds.source, `dataset source ${meta?.value.source} == ${ds.source}`);

  const [counts] = await q<{ r: number; d: number; c: number }>(
    sql`select (select count(*)::int from restaurants where not delisted) r,
               (select count(*)::int from dishes where not delisted) d,
               (select count(distinct city)::int from restaurants where not delisted) c`,
  );
  check(counts.r === ds.restaurants.length, `restaurants ${counts.r} == ${ds.restaurants.length}`);
  check(counts.d === ds.dishes.length, `dishes ${counts.d} == ${ds.dishes.length}`);
  check(counts.c === 6, `cities ${counts.c} == 6`);

  const perCity = await q<{ city: string; n: number }>(sql`select city, count(*)::int n from restaurants where not delisted group by city`);
  check(perCity.length === 6 && perCity.every((r) => r.n === 20), `20 restaurants per city (${perCity.map((r) => `${r.city}=${r.n}`).join(', ')})`);
  const [menu] = await q<{ bad: number }>(
    sql`select count(*)::int bad from (select restaurant_id, count(*) n from dishes where not delisted group by restaurant_id) t where n <> 25`,
  );
  check(menu.bad === 0, 'every restaurant has 25 dishes');

  const [orphans] = await q<{ n: number }>(sql`select count(*)::int n from dishes d left join restaurants r on r.id=d.restaurant_id where r.id is null`);
  check(orphans.n === 0, 'no dishes without a restaurant');
  const [badPrice] = await q<{ n: number }>(sql`select count(*)::int n from dishes where price_paise <= 0`);
  check(badPrice.n === 0, 'all prices positive');
  const [badJain] = await q<{ n: number }>(sql`select count(*)::int n from dishes where jain_friendly and veg_type <> 'veg'`);
  check(badJain.n === 0, 'jain_friendly only on veg dishes');
  const [badEgg] = await q<{ n: number }>(sql`select count(*)::int n from dishes where veg_type = 'egg' and not ('egg' = any(allergens))`);
  check(badEgg.n === 0, 'egg dishes list the egg allergen');
  const [badAllergen] = await q<{ n: number }>(
    sql`select count(*)::int n from dishes, unnest(allergens) a where a not in ('peanut','tree_nut','dairy','egg','gluten','soy','shellfish')`,
  );
  check(badAllergen.n === 0, 'allergens use the canonical vocabulary');
  const [badCoord] = await q<{ n: number }>(sql`select count(*)::int n from restaurants where lat not between 6 and 37.5 or lng not between 68 and 97.5`);
  check(badCoord.n === 0, 'coordinates within India');

  // Spot-check source ids and values used by the organisers' tests.
  const [r001] = await q<{ id: string; name: string }>(sql`select id, name from restaurants where id='R001'`);
  const srcR = ds.restaurants.find((r) => r.id === 'R001');
  check(!!r001 && r001.name === srcR?.name, `R001 preserved (${r001?.name})`);
  const [d0001] = await q<{ id: string; price_paise: number }>(sql`select id, price_paise from dishes where id='D0001'`);
  const srcD = ds.dishes.find((d) => d.id === 'D0001');
  check(!!d0001 && d0001.price_paise === srcD?.pricePaise, `D0001 preserved (price ${d0001 ? d0001.price_paise / 100 : '?'})`);

  const [closed] = await q<{ n: number }>(sql`select count(*)::int n from restaurants where not is_open`);
  check(closed.n === ds.restaurants.filter((r) => !r.isOpen).length, `closed restaurants ${closed.n}`);
  const [flagged] = await q<{ n: number }>(sql`select count(*)::int n from restaurants where description_flagged`);
  console.log(`INFO  ${flagged.n} restaurant descriptions flagged as instruction-like (withheld from tools)`);
} finally {
  await handle.close();
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nDatabase verification passed');
