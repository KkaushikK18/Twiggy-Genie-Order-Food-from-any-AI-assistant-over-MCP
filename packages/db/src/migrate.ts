import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import { REPO_ROOT } from './env.js';
import type { Db } from './client.js';

export const MIGRATIONS_DIR = resolve(REPO_ROOT, 'packages/db/migrations');

export async function migrateDb(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}
