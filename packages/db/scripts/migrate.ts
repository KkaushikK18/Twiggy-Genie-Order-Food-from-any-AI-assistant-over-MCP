import { createDb, databaseUrl, migrateDb } from '../src/index.js';

const url = process.argv[2] === '--test' ? (process.env.DATABASE_URL_TEST ?? '') : databaseUrl();
if (!url) throw new Error('DATABASE_URL_TEST is not set');
const handle = createDb(url, { max: 1 });
try {
  await migrateDb(handle.db);
  console.log(`Migrations applied to ${new URL(url).pathname.slice(1)}`);
} finally {
  await handle.close();
}
