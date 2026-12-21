import { createDb, loadEnv, migrateDb } from '@twiggy/db';
import { loadConfiguredDataset, seedCatalogue } from '@twiggy/dataset';

/** Migrates and seeds the dedicated test database (DATABASE_URL_TEST) once per run. */
export default async function setup() {
  loadEnv();
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error('DATABASE_URL_TEST must be set for integration tests (see .env.example)');
  if (url === process.env.DATABASE_URL) throw new Error('DATABASE_URL_TEST must differ from DATABASE_URL');
  const h = createDb(url, { max: 2 });
  try {
    await migrateDb(h.db);
    await seedCatalogue(h.db, loadConfiguredDataset());
  } finally {
    await h.close();
  }
}
