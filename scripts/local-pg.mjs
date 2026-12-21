// Project-local PostgreSQL cluster for development without Docker.
// Uses an installed PostgreSQL (PG_BIN or the default Windows install path),
// data in ./.pgdata, port 5433, trust auth for the local "twiggy" role only.
//   node scripts/local-pg.mjs init    # once: initdb + create twiggy and twiggy_test databases
//   node scripts/local-pg.mjs start   # foreground server (Ctrl+C to stop)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const bin = process.env.PG_BIN ?? (process.platform === 'win32' ? 'C:\\Program Files\\PostgreSQL\\18\\bin' : '/usr/lib/postgresql/18/bin');
const exe = (n) => join(bin, process.platform === 'win32' ? `${n}.exe` : n);
const data = join(process.cwd(), '.pgdata');
const port = process.env.PG_PORT ?? '5433';
const cmd = process.argv[2];

if (cmd === 'init') {
  if (!existsSync(data)) {
    const r = spawnSync(exe('initdb'), ['-D', data, '-U', 'twiggy', '-A', 'trust', '-E', 'UTF8', '--locale=C'], { stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
  const server = spawn(exe('postgres'), ['-D', data, '-p', port, '-c', 'listen_addresses=127.0.0.1'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 3000));
  for (const db of ['twiggy', 'twiggy_test']) {
    spawnSync(exe('psql'), ['-h', '127.0.0.1', '-p', port, '-U', 'twiggy', '-d', 'postgres', '-w', '-c', `create database ${db}`], { stdio: 'inherit' });
  }
  server.kill();
} else if (cmd === 'start') {
  spawn(exe('postgres'), ['-D', data, '-p', port, '-c', 'listen_addresses=127.0.0.1'], { stdio: 'inherit' });
} else {
  console.log('usage: node scripts/local-pg.mjs init|start');
  process.exit(1);
}
