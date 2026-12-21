import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { sql } from 'drizzle-orm';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp } from '../../apps/server/src/app.js';
import type { ServerConfig } from '../../apps/server/src/config.js';
import { findDish, NOON_IST, OPEN_BLR, testEnv } from '../helpers.js';

const env = testEnv();
const config: ServerConfig = {
  port: 0,
  publicBaseUrl: 'http://localhost',
  allowedOrigins: ['http://localhost'],
  allowedHosts: [],
  evalTokenTtlMs: 3600_000,
  evalTokenRatePerMinute: 1000,
  simulatorOffsetsSeconds: [20, 50, 90, 130],
  simulatorTickMs: 1000,
  openHoursPolicy: 'enforce',
  secureCookies: false,
  trustProxy: false,
};
let server: Server;
let base = '';
let closeApp: () => Promise<void>;

beforeAll(async () => {
  env.setTime(NOON_IST);
  const { app, close } = createApp(env.ctx, config, () => {});
  closeApp = close;
  server = await new Promise<Server>((res) => {
    const s = app.listen(0, () => res(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await closeApp();
  server.close();
  await env.close();
});

async function evalToken(body: unknown) {
  return fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
async function connect(token: string) {
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}
type R = { isError?: boolean; structuredContent?: any; content: { type: string; text?: string }[] };
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => (await c.callTool({ name, arguments: args })) as R;

describe('POST /api/eval/token contract', () => {
  it('returns 200 with exactly {token} and no cookies', async () => {
    const r = await evalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/application\/json/);
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(r.headers.get('cache-control')).toBe('no-store');
    const body = await r.json();
    expect(Object.keys(body)).toEqual(['token']);
    expect(typeof body.token).toBe('string');
  });
  it('accepts all four diets and missing budget', async () => {
    for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) expect((await evalToken({ diet, allergens: [], city: 'Mumbai' })).status).toBe(200);
  });
  it('rejects malformed bodies with 400', async () => {
    expect((await evalToken({ diet: 'keto', city: 'Pune' })).status).toBe(400);
    expect((await evalToken({ city: 'Pune' })).status).toBe(400);
    const bad = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
    expect(bad.status).toBe(400);
  });
});

describe('MCP over Streamable HTTP', () => {
  it('requires a valid bearer token on every request', async () => {
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } };
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const none = await fetch(`${base}/mcp`, { method: 'POST', headers, body: JSON.stringify(init) });
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toMatch(/Bearer/);
    const bad = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...headers, authorization: 'Bearer twg_invalid' }, body: JSON.stringify(init) });
    expect(bad.status).toBe(401);
    const evil = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...headers, origin: 'https://evil.example' }, body: JSON.stringify(init) });
    expect(evil.status).toBe(403);
  });

  it('lists the eight tools with object input and output schemas', async () => {
    const { token } = await (await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })).json();
    const c = await connect(token);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe('object');
      expect(t.outputSchema?.type).toBe('object');
      expect(t.outputSchema?.anyOf).toHaveLength(2);
      expect(t.description!.length).toBeGreaterThan(40);
    }
    const place = tools.find((t) => t.name === 'place_order')!;
    expect((place.inputSchema as { required?: string[] }).required).toEqual(['confirmation_id']);
    await c.close();
  });

  it('runs a full order and returns structured, typed errors', async () => {
    const { token } = await (await evalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 })).json();
    const c = await connect(token);
    const dish = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'veg' and not ('peanut' = any(d.allergens)) and d.price_paise < 40000`);
    const peanut = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'veg' and 'peanut' = any(d.allergens)`);

    const denied = await call(c, 'add_to_cart', { dish_id: peanut.id });
    expect(denied.isError).toBe(true);
    expect(denied.structuredContent.error.code).toBe('ALLERGEN_CONFLICT');
    expect(JSON.parse(denied.content[0].text!).error.code).toBe('ALLERGEN_CONFLICT');

    const invalid = await call(c, 'add_to_cart', { dish_id: dish.id, quantity: -1 });
    expect(invalid.isError).toBe(true);

    const add = await call(c, 'add_to_cart', { dish_id: dish.id });
    expect(add.isError).toBeFalsy();
    const prev = await call(c, 'preview_order');
    expect(prev.structuredContent.confirmation_id).toMatch(/^cnf_/);
    expect(prev.structuredContent.delivery_address).not.toMatch(/MG Road/);

    const missing = await call(c, 'place_order', {});
    expect(missing.isError).toBe(true);

    const placed = await call(c, 'place_order', { confirmation_id: prev.structuredContent.confirmation_id });
    expect(placed.structuredContent.status).toBe('PLACED');
    const track = await call(c, 'track_order', { order_id: placed.structuredContent.order_id });
    expect(track.structuredContent.timeline[0].status).toBe('PLACED');
    await c.close();
  });

  it('isolates users: foreign orders and confirmations look missing', async () => {
    const a = await connect((await (await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })).json()).token);
    const b = await connect((await (await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })).json()).token);
    const dish = await findDish(env, sql`${OPEN_BLR} and d.price_paise < 40000`);
    await call(a, 'add_to_cart', { dish_id: dish.id });
    const prev = await call(a, 'preview_order');
    const steal = await call(b, 'place_order', { confirmation_id: prev.structuredContent.confirmation_id });
    expect(steal.structuredContent.error.code).toBe('CONFIRMATION_INVALID');
    const placed = await call(a, 'place_order', { confirmation_id: prev.structuredContent.confirmation_id });
    expect((await call(b, 'track_order', { order_id: placed.structuredContent.order_id })).structuredContent.error.code).toBe('ORDER_NOT_FOUND');
    expect((await call(b, 'cancel_order', { order_id: placed.structuredContent.order_id })).structuredContent.error.code).toBe('ORDER_NOT_FOUND');
    expect((await call(b, 'view_cart')).structuredContent.cart.items).toHaveLength(0);
    await a.close();
    await b.close();
  });
});

describe('REST surface', () => {
  it('rejects cookie writes without the web client header', async () => {
    const r = await fetch(`${base}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(403);
  });
  it('signs up, logs in with an HttpOnly session and creates an MCP token', async () => {
    const email = `u${Date.now()}@example.com`;
    const headers = { 'content-type': 'application/json', 'x-twiggy-client': 'web' };
    const s = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password: 'correct horse battery', name: 'Asha', diet: 'jain', allergens: ['peanuts'], budget: 400, city: 'Pune' }),
    });
    expect(s.status).toBe(201);
    const cookie = s.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/i);
    const me = await (await fetch(`${base}/api/me`, { headers: { cookie: cookie.split(';')[0] } })).json();
    expect(me.user.profile).toEqual({ diet: 'jain', allergens: ['peanut'], budget: 400 });
    const bad = await fetch(`${base}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email, password: 'wrong password' }) });
    expect(bad.status).toBe(401);
    const tok = await fetch(`${base}/api/tokens`, { method: 'POST', headers: { ...headers, cookie: cookie.split(';')[0] }, body: '{}' });
    expect(tok.status).toBe(201);
    const { token } = await tok.json();
    const cart = await fetch(`${base}/api/cart`, { headers: { authorization: `Bearer ${token}` } });
    expect(cart.status).toBe(200);
  });
});
