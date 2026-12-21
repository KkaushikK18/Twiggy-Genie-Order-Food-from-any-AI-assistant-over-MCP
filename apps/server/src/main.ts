import { createCommerceContext, startSimulator } from '@twiggy/commerce';
import { createDb, databaseUrl } from '@twiggy/db';
import { createApp } from './app.js';
import { loadServerConfig } from './config.js';

const config = loadServerConfig();
const db = createDb(databaseUrl(), { max: 15 });
const ctx = createCommerceContext(db.db, {
  simulatorOffsetsSeconds: config.simulatorOffsetsSeconds,
  openHoursPolicy: config.openHoursPolicy,
});

const log = (msg: string, e?: unknown) => {
  const detail = e instanceof Error ? `: ${e.message}` : '';
  console.log(`[${new Date().toISOString()}] ${msg}${detail}`);
  if (e instanceof Error && process.env.LOG_STACKS === 'true') console.log(e.stack);
};

const { app, close } = createApp(ctx, config, log);
const stopSimulator = startSimulator(ctx, config.simulatorTickMs, (m) => log(m));
const server = app.listen(config.port, () => {
  log(`Twiggy listening on :${config.port} (public ${config.publicBaseUrl}, MCP ${config.publicBaseUrl}/mcp, open hours ${config.openHoursPolicy})`);
});

async function shutdown() {
  log('shutting down');
  stopSimulator();
  server.close();
  await close();
  await db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
