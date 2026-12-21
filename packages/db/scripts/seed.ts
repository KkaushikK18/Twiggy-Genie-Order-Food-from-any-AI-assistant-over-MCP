import { createDb, databaseUrl } from '../src/index.js';
import { loadConfiguredDataset, seedCatalogue } from '@twiggy/dataset';

const ds = loadConfiguredDataset();
const handle = createDb(databaseUrl(), { max: 2 });
try {
  const res = await seedCatalogue(handle.db, ds);
  console.log(`Seeded ${res.restaurants} restaurants and ${res.dishes} dishes from "${ds.source}"`);
  console.log(`Catalogue version ${res.catalogueVersion}${res.unchanged ? ' (unchanged, idempotent re-run)' : ''}`);
  console.log(`Delisted: ${res.delistedRestaurants} restaurants, ${res.delistedDishes} dishes`);
} finally {
  await handle.close();
}
