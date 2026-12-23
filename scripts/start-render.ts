// Keep the database gates sequential. Share one Node/tsx process on Render wake-up.
await import('../packages/db/scripts/migrate.js');
await import('../packages/db/scripts/seed.js');
await import('../packages/db/scripts/verify.js');
await import('../apps/server/src/main.js');
export {};
