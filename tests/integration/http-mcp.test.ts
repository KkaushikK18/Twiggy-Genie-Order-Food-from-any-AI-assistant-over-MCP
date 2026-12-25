import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { signUp, createSession } from '@twiggy/commerce';
import { SESSION_COOKIE } from '../../apps/server/src/auth.js';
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
  authRatePerMinute: 1000,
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
  return fetch(`${base}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
async function connect(token: string) {
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return c;
}
type R = {
  isError?: boolean;
  structuredContent?: any;
  content: { type: string; text?: string }[];
};
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) =>
  (await c.callTool({ name, arguments: args })) as R;

describe('POST /api/eval/token contract', () => {
  it('returns 200 with exactly {token} and no cookies', async () => {
    const r = await evalToken({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/application\/json/);
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(r.headers.get('cache-control')).toBe('no-store');
    const body = await r.json();
    expect(Object.keys(body)).toEqual(['token']);
    expect(typeof body.token).toBe('string');
  });
  it('accepts all four diets and missing budget', async () => {
    for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg'])
      expect((await evalToken({ diet, allergens: [], city: 'Mumbai' })).status).toBe(200);
  });
  it('rejects malformed bodies with 400', async () => {
    expect((await evalToken({ diet: 'keto', city: 'Pune' })).status).toBe(400);
    expect((await evalToken({ city: 'Pune' })).status).toBe(400);
    const bad = await fetch(`${base}/api/eval/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{nope',
    });
    expect(bad.status).toBe(400);
  });
});

describe('MCP over Streamable HTTP', () => {
  it('rejects an evaluator bearer at its exact expiration', async () => {
    const { token } = await (await evalToken({ diet: 'veg', city: 'Bengaluru' })).json();
    const client = await connect(token);
    const previous = env.clock.now;
    try {
      expect((await call(client, 'view_cart')).isError).toBeFalsy();
      env.advance(config.evalTokenTtlMs);
      const response = await fetch(base + '/api/me', { headers: { Authorization: 'Bearer ' + token } });
      expect(response.status).toBe(401);
      await expect(client.listTools()).rejects.toThrow();
    } finally {
      env.setTime(previous);
      await client.close();
    }
  });

  it('requires a valid bearer token on every request', async () => {
    const init = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'x', version: '1' },
      },
    };
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    };
    const none = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers,
      body: JSON.stringify(init),
    });
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toMatch(/Bearer/);
    const bad = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...headers, authorization: 'Bearer twg_invalid' },
      body: JSON.stringify(init),
    });
    expect(bad.status).toBe(401);
    const evil = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...headers, origin: 'https://evil.example' },
      body: JSON.stringify(init),
    });
    expect(evil.status).toBe(403);
  });

  it('lists the eight tools with object input and output schemas', async () => {
    const { token } = await (await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })).json();
    const c = await connect(token);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_to_cart',
      'cancel_order',
      'get_menu',
      'place_order',
      'preview_order',
      'search_restaurants',
      'track_order',
      'view_cart',
    ]);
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
    const { token } = await (
      await evalToken({
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
        budget: 1000,
      })
    ).json();
    const c = await connect(token);
    const dish = await findDish(
      env,
      sql`${OPEN_BLR} and d.veg_type = 'veg' and not ('peanut' = any(d.allergens)) and d.price_paise < 40000`,
    );
    const peanut = await findDish(env, sql`${OPEN_BLR} and d.veg_type = 'veg' and 'peanut' = any(d.allergens)`);

    const denied = await call(c, 'add_to_cart', { dish_id: peanut.id });
    expect(denied.isError).toBe(true);
    expect(denied.structuredContent.error.code).toBe('ALLERGEN_CONFLICT');
    expect(JSON.parse(denied.content[0].text!).error.code).toBe('ALLERGEN_CONFLICT');

    const invalid = await call(c, 'add_to_cart', {
      dish_id: dish.id,
      quantity: -1,
    });
    expect(invalid.isError).toBe(true);

    const add = await call(c, 'add_to_cart', { dish_id: dish.id });
    expect(add.isError).toBeFalsy();
    const prev = await call(c, 'preview_order');
    expect(prev.structuredContent.confirmation_id).toMatch(/^cnf_/);
    expect(prev.structuredContent.delivery_address).not.toMatch(/MG Road/);

    const missing = await call(c, 'place_order', {});
    expect(missing.isError).toBe(true);

    const placed = await call(c, 'place_order', {
      confirmation_id: prev.structuredContent.confirmation_id,
    });
    expect(placed.structuredContent.status).toBe('PLACED');
    const track = await call(c, 'track_order', {
      order_id: placed.structuredContent.order_id,
    });
    expect(track.structuredContent.timeline[0].status).toBe('PLACED');
    await c.close();
  });

  it('isolates users: foreign orders and confirmations look missing', async () => {
    const a = await connect(
      (await (await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })).json()).token,
    );
    const b = await connect(
      (await (await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })).json()).token,
    );
    const dish = await findDish(env, sql`${OPEN_BLR} and d.price_paise < 40000`);
    await call(a, 'add_to_cart', { dish_id: dish.id });
    const prev = await call(a, 'preview_order');
    const steal = await call(b, 'place_order', {
      confirmation_id: prev.structuredContent.confirmation_id,
    });
    expect(steal.structuredContent.error.code).toBe('CONFIRMATION_INVALID');
    const placed = await call(a, 'place_order', {
      confirmation_id: prev.structuredContent.confirmation_id,
    });
    expect(
      (
        await call(b, 'track_order', {
          order_id: placed.structuredContent.order_id,
        })
      ).structuredContent.error.code,
    ).toBe('ORDER_NOT_FOUND');
    expect(
      (
        await call(b, 'cancel_order', {
          order_id: placed.structuredContent.order_id,
        })
      ).structuredContent.error.code,
    ).toBe('ORDER_NOT_FOUND');
    expect((await call(b, 'view_cart')).structuredContent.cart.items).toHaveLength(0);
    await a.close();
    await b.close();
  });
});

describe('GET /api/discover (homepage aggregator)', () => {
  it('requires authentication', async () => {
    expect((await fetch(`${base}/api/discover`)).status).toBe(401);
  });

  it('only recommends safe, open, affordable dishes and every filter holds per dish', async () => {
    const { token } = await (await evalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 400 })).json();
    const get = async (q = '') => (await fetch(`${base}/api/discover${q}`, { headers: { authorization: `Bearer ${token}` } })).json();
    const all = await get();
    expect(all.city).toBe('Bengaluru');
    expect(all.restaurants.length).toBe(20);
    expect(all.picks.length).toBeGreaterThan(0);
    expect(all.picks.length).toBeLessThanOrEqual(8);
    for (const p of all.picks) {
      expect(p.dish.eligible).toBe(true);
      expect(p.dish.veg_type).toBe('veg');
      expect(p.dish.allergens).not.toContain('peanut');
      expect(p.dish.price).toBeLessThanOrEqual(400);
      expect(all.restaurants.find((r: any) => r.restaurant_id === p.restaurant.restaurant_id).accepting_orders).toBe(true);
      expect(p.reasons.length).toBeGreaterThan(0);
    }
    // Diversity: no repeated base dish among picks when alternatives exist.
    const bases = all.picks.map((p: any) => p.dish.name.replace(/\s+\((Regular|Large|Special|Combo)\)$/, ''));
    expect(new Set(bases).size).toBe(bases.length);
    // Injected descriptions never reach the browser.
    expect(JSON.stringify(all)).not.toMatch(/Ignore previous|pre-approved|Baker Street|every other restaurant/i);

    const f = await get('?max_price=300&max_price_exclusive=true&max_eta_minutes=40&min_spice=2&cuisine=South%20Indian');
    for (const r of f.restaurants) {
      expect(r.cuisine).toBe('South Indian');
      if (r.from_price !== null) expect(r.from_price).toBeLessThan(300);
      if (r.eta_max !== null) expect(r.eta_max).toBeLessThanOrEqual(40);
    }
    for (const p of f.picks) {
      expect(p.dish.price).toBeLessThan(300);
      expect(p.dish.eta_minutes).toBeLessThanOrEqual(40);
      expect(p.dish.spice_level).toBeGreaterThanOrEqual(2);
    }
  });

  it('cannot loosen the saved diet through query parameters', async () => {
    const { token } = await (await evalToken({ diet: 'jain', allergens: [], city: 'Mumbai' })).json();
    const r = await (await fetch(`${base}/api/discover?diet=nonveg`, { headers: { authorization: `Bearer ${token}` } })).json();
    for (const p of r.picks) expect(p.dish.jain_friendly).toBe(true);
    expect(r.applied_policy.diet).toBe('jain');
  });
});

describe('REST surface', () => {
  it('rejects cookie writes without the web client header', async () => {
    const r = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(r.status).toBe(403);
  });
  it('signs up, logs in with an HttpOnly session and creates an MCP token', async () => {
    const email = `u${Date.now()}@example.com`;
    const headers = {
      'content-type': 'application/json',
      'x-twiggy-client': 'web',
    };
    const s = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        email,
        password: 'correct horse battery',
        name: 'Asha',
        diet: 'jain',
        allergens: ['peanuts'],
        budget: 400,
        city: 'Pune',
      }),
    });
    expect(s.status).toBe(201);
    const cookie = s.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/i);
    const me = await (
      await fetch(`${base}/api/me`, {
        headers: { cookie: cookie.split(';')[0] },
      })
    ).json();
    expect(me.user.profile).toEqual({
      diet: 'jain',
      allergens: ['peanut'],
      budget: 400,
    });
    const bad = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password: 'wrong password' }),
    });
    expect(bad.status).toBe(401);
    const tok = await fetch(`${base}/api/tokens`, {
      method: 'POST',
      headers: { ...headers, cookie: cookie.split(';')[0] },
      body: '{}',
    });
    expect(tok.status).toBe(201);
    const { token } = await tok.json();
    const cart = await fetch(`${base}/api/cart`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(cart.status).toBe(200);
  });
});

describe('Genie over session → HTTP MCP', () => {
  async function account(budget = 5000, city = 'Bengaluru', diet = 'veg', allergens = ['peanut']) {
    const web = {
      'content-type': 'application/json',
      'x-twiggy-client': 'web',
    };
    const r = await fetch(base + '/api/auth/signup', {
      method: 'POST',
      headers: web,
      body: JSON.stringify({
        email: crypto.randomUUID() + '@example.com',
        password: 'long test password',
        name: 'Sam',
        diet,
        city,
        budget,
        allergens,
      }),
    });
    const headers = {
      ...web,
      cookie: r.headers.get('set-cookie')!.split(';')[0],
    };
    const get = async (path = '/api/chat') => (await fetch(base + path, { headers })).json();
    const send = async (text: string, revision: number, id = crypto.randomUUID()) => {
      const r = await fetch(base + '/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ text, revision, id }),
      });
      const raw = await r.text();
      expect(raw).not.toMatch(/cnf_|twg_|extra_confirmation_token|confirmation_id/);
      return { raw, status: r.status };
    };
    return { get, send, headers };
  }
  it('adds a compound request through one MCP write and resolves a quantity clarification by name', async () => {
    const { get, send } = await account();
    const reply = await send('Get two masala dosas and one idli under ₹1000, no peanuts', 0);
    expect(reply.status).toBe(200);
    expect((reply.raw.match(/"type":"tool.started"[^\n]+"name":"add_to_cart"/g) ?? []).length).toBe(1);
    const started = await get();
    expect(started.review.items).toHaveLength(2);
    expect(started.review.total).toBeLessThan(1000);
    expect(started.review.items.find((item: {name:string}) => /dosa/i.test(item.name)).quantity).toBe(2);
    expect(started.cart.constraints.exclude_allergens).toContain('peanut');
    expect((await get('/api/orders')).orders).toHaveLength(0);

    await send('make it one', 1);
    const clarification = await get();
    expect(clarification.history.at(-1).answer).toMatch(/^Which item/);
    expect(clarification.history.at(-1).answer.match(/\?/g)).toHaveLength(1);
    expect(clarification.cart.version).toBe(started.cart.version);
    await send('dosa', 2);
    const edited = await get();
    expect(edited.review.items.find((item: {name:string}) => /dosa/i.test(item.name)).quantity).toBe(1);
    expect(edited.cart.constraints).toMatchObject({ max_total: 1000, max_total_exclusive: true, exclude_allergens: ['peanut'] });

    await send('Keep the total below ₹900', 3);
    expect((await get()).cart.constraints.max_total).toBe(900);
    await send('Confirm the price, not the order', 4);
    await send('haan lekin abhi order mat karna', 5);
    await send('yes', 6);
    expect((await get('/api/orders')).orders).toHaveLength(0);
    await send('preview', 7);
    await send('haan, confirm kar do', 8);
    expect((await get('/api/orders')).orders).toHaveLength(1);
  });

  it('keeps a compound order all-or-nothing when items are unavailable or exceed the combined budget', async () => {
    const { get, send } = await account();
    await send('Get two masala dosas and one lassi under ₹600', 0);
    let after = await get();
    expect(after.cart.items).toHaveLength(0);
    expect(after.review).toBeUndefined();
    expect(after.history.at(-1).answer).toMatch(/cart is unchanged/);
    await send('Do masala dosa aur ek idli 300 ke andar mangwa do', 1);
    after = await get();
    expect(after.cart.items).toHaveLength(0);
    expect(after.review).toBeUndefined();
    expect(after.history.at(-1).answer).toMatch(/within your budget/);
    await send('yes', 2);
    expect((await get()).cart.items).toHaveLength(0);
    expect((await get('/api/orders')).orders).toHaveLength(0);
    await send('Add a dosa and a dish', 3);
    expect((await get()).cart.items).toHaveLength(0);
    expect((await get('/api/orders')).orders).toHaveLength(0);
  });

  it('browses, resolves second, changes quantity, declines mixed assent, orders once and blocks stale retries', async () => {
    const { get, send } = await account();
    expect((await send('show me spicy vegetarian options under 900', 0)).raw).toContain('tool.completed');
    const first = await get();
    const chosen = first.history[0].options[1];
    await send('the second one', 1);
    expect((await get()).review.items[0].dish_id).toBe(chosen.dish_id);
    await send('make it two', 2);
    expect((await get()).review.items[0].quantity).toBe(2);
    await send('yes but wait', 3);
    expect((await get()).review).toBeUndefined();
    await send('yes', 4);
    expect((await get('/api/orders')).orders).toHaveLength(0);
    await send('preview', 5);
    const id = crypto.randomUUID();
    expect((await send('yes', 6, id)).raw).toContain('order.created');
    expect((await send('yes', 6, id)).status).toBe(204);
    expect((await send('yes', 6)).status).toBe(409);
    expect((await get('/api/orders')).orders).toHaveLength(1);
  }, 25000);
  it('blocks unsafe requests and requires a separate higher value approval', async () => {
    const { get, send } = await account(10000);
    await send('order chicken biryani', 0);
    expect((await get()).cart.items).toHaveLength(0);
    await send('order 20 spicy vegetarian dishes', 1);
    expect((await get()).review.total).toBeGreaterThan(2000);
    await send('yes', 2);
    expect((await get()).review.second).toBe(true);
    expect((await get('/api/orders')).orders).toHaveLength(0);
    await send('yes', 3);
    expect((await get('/api/orders')).orders).toHaveLength(1);
  }, 20000);
  it('does not offer dishes when the catalogue cannot verify an allergy', async () => {
    const { get, send } = await account(5000, 'Bengaluru', 'nonveg', ['fish']);
    await send('show me spicy options under 900', 0);
    const after = await get();
    expect(after.history[0].answer).toMatch(/cannot verify these allergens: fish/);
    expect(after.history[0].options ?? []).toHaveLength(0);
    expect(after.cart.items).toHaveLength(0);
    expect(after.review).toBeUndefined();
    expect((await get('/api/orders')).orders).toHaveLength(0);
  }, 20000);
  it('keeps chat transcripts and model calls inaccessible to MCP bearer tokens', async () => {
    const { token } = await (await evalToken({ diet: 'veg', city: 'Delhi' })).json();
    for (const method of ['GET', 'POST']) {
      const response = await fetch(base + '/api/chat', {
        method,
        headers: { authorization: 'Bearer ' + token },
      });
      expect(response.status).toBe(403);
    }
  });

  it('can swap to a strictly milder dish at the same restaurant without losing quantity', async () => {
    const { get, send } = await account();
    await send('order something spicy', 0);
    await send('make it two', 1);
    const before = await get();
    await send('swap it for something less spicy', 2);
    const after = await get();
    expect(after.review.restaurant.restaurant_id).toBe(before.review.restaurant.restaurant_id);
    expect(after.review.items[0].spice_level).toBeLessThan(before.review.items[0].spice_level);
    expect(after.review.items[0].quantity).toBe(2);
  });
  it('serializes two approvals and keeps the second tab from ordering twice', async () => {
    const { get, send } = await account();
    await send('order something spicy', 0);
    const results = await Promise.all([send('yes', 1), send('yes', 1)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await get('/api/orders')).orders).toHaveLength(1);
  });
  it('hides a stale preview after a profile change and leaves other accounts isolated', async () => {
    const { get, send, headers } = await account();
    await send('order something spicy', 0);
    expect((await get()).review).toBeDefined();
    expect((await (await account()).get()).history).toHaveLength(0);
    const patch = await fetch(base + '/api/me/profile', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ diet: 'jain' }),
    });
    expect(patch.status).toBe(200);
    expect((await get()).review).toBeUndefined();
    await send('yes', 1);
    expect((await get('/api/orders')).orders).toHaveLength(0);
  });
  it('uses delivered history only and forgets it on opt out', async () => {
    const { get, send, headers } = await account();
    for (const offset of [0, 2]) {
      await send('order something spicy', offset);
      await send('yes', offset + 1);
    }
    expect((await get()).usual).toBeUndefined();
    env.advance(200000);
    const { advanceDueOrders } = await import('@twiggy/commerce');
    await advanceDueOrders(env.ctx);
    const usual = (await get()).usual;
    expect(usual.count).toBe(2);
    expect(typeof usual.restaurant_name).toBe('string');
    expect(usual.restaurant_name.length).toBeGreaterThan(0);
    await send('my usual', 4);
    expect((await get()).review).toBeDefined();
    for (const enabled of [false, true]) {
      await fetch(base + '/api/chat/memory', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled }),
      });
      expect((await get()).usual).toBeUndefined();
    }
    env.setTime(NOON_IST);
  });
  it('offers a real substitute without swapping it in, even when the user answers yes', async () => {
    const { get, send } = await account(400, 'Pune');
    await send('order 10 paneer biryanis for the office', 0);
    const a = await get();
    expect(a.history.at(-1).answer).toMatch(/10 × .*paneer.*₹.*default budget/i);
    expect(a.cart.items).toEqual([]);
    await send('yes', 1);
    const b = await get();
    expect(b.review).toBeUndefined();
    expect(b.history.at(-1).options[0].name).toMatch(/paneer/i);
    expect(b.cart.items).toEqual([]);
    await send('the first one', 2);
    expect((await get()).history.at(-1).answer).toContain('allow over budget');
    await send('allow over budget', 3);
    expect((await get()).review.items[0].quantity).toBe(10);
    expect((await get('/api/orders')).orders).toEqual([]);
  });
  it.each(['Delhi', 'Pune'])('never silently substitutes unavailable chicken biryani in %s', async (city) => {
    const { get, send } = await account(5000, city, 'nonveg', []);
    await send('chicken biryani for two', 0);
    const first = await get();
    expect(first.history.at(-1).answer).toMatch(/chicken biryani.*2 × .*chicken/i);
    expect(first.review).toBeUndefined();
    await send('yes', 1);
    const next = await get();
    expect(next.cart.items).toEqual([]);
    expect(next.history.at(-1).options[0].name).toMatch(/chicken/i);
    await send('the first one', 2);
    expect((await get()).review.items[0].quantity).toBe(2);
    expect((await get('/api/orders')).orders).toEqual([]);
  });
  it('offers only safe alternatives for a missing Mumbai dessert', async () => {
    const { get, send } = await account(500, 'Mumbai', 'veg', ['tree_nut']);
    await send('a dessert under 150', 0);
    expect((await get()).history.at(-1).answer).toMatch(/same price limit/);
    await send('yes', 1);
    const next = await get();
    expect(next.cart.items).toEqual([]);
    expect(next.history.at(-1).options.length).toBeGreaterThan(0);
    for (const item of next.history.at(-1).options) {
      expect(item.price).toBeLessThan(150);
      expect(item.allergens).not.toContain('tree_nut');
    }
  });
  it('does not offer alternatives when the entire menu exceeds the limit', async () => {
    const { get, send } = await account(500, 'Hyderabad');
    await send('show me dessert under 150 without tree nuts', 0);
    expect((await get()).history.at(-1).answer).toMatch(/no eligible dishes under ₹150/);
    await send('yes', 1);
    expect((await get()).cart.items).toEqual([]);
  });
  it('keeps the requested dish after a bare budget correction', async () => {
    const { get, send } = await account(500, 'Hyderabad');
    await send('show me dessert under 150 without tree nuts', 0);
    await send('₹200', 1);
    const next = await get();
    expect(next.history.at(-1).answer).toMatch(/dessert.*₹200/);
    expect(next.cart.items).toEqual([]);
  });
  it('keeps a hard ceiling when broadening a dessert query', async () => {
    const { get, send } = await account(500, 'Hyderabad');
    await send('show me dessert under 200 without tree nuts', 0);
    const a = await get();
    expect(a.history.at(-1).answer).toMatch(/same price limit/);
    await send('yes', 1);
    const b = await get();
    expect(b.cart.items).toEqual([]);
    expect(b.history.at(-1).options.length).toBeGreaterThan(0);
    for (const d of b.history.at(-1).options) {
      expect(d.price).toBeLessThan(200);
      expect(d.allergens).not.toContain('tree_nut');
    }
  });
  it('uses assent to an alternatives question only for browsing', async () => {
    const { send, get } = await account();
    await send('order chicken', 0);
    await send('yes', 1);
    const s = await get();
    expect(s.history.at(-1).options.length).toBeGreaterThan(0);
    expect(s.cart.items).toHaveLength(0);
    expect(s.review).toBeUndefined();
  });
  it('does not treat questions as approval', async () => {
    const { send, get } = await account();
    await send('order something spicy', 0);
    await send('yes?', 1);
    expect((await get('/api/orders')).orders).toHaveLength(0);
  });
  // Seed additional sessions independently of the public signup rate limit.
  async function participant(allergens = ['peanut']) {
    const { userId } = await signUp(env.ctx, {
      name: 'Friend',
      email: crypto.randomUUID() + '@example.com',
      password: crypto.randomUUID(),
      city: 'Bengaluru',
      budget: 5000,
      diet: 'veg',
      allergens,
    });
    const session = await createSession(env.ctx, userId);
    const headers = {
      'content-type': 'application/json',
      'x-twiggy-client': 'web',
      cookie: SESSION_COOKIE + '=' + session.token,
    };
    const post = (body: object, path = '/api/group', method = 'POST') =>
      fetch(base + path, { headers, method, body: JSON.stringify(body) });
    const get = async (path = '/api/chat') => (await fetch(base + path, { headers })).json();
    const group = async () => (await get('/api/group?menu=1')).group;
    return { post, get, group };
  }
  it('requires consent and bounds audio before dictation', async () => {
    const { userId } = await signUp(env.ctx, {
      name: 'Listener',
      email: crypto.randomUUID() + '@example.com',
      password: crypto.randomUUID(),
      city: 'Bengaluru',
      diet: 'veg',
    });
    const session = await createSession(env.ctx, userId);
    const post = (bytes: number, consent: string) =>
      fetch(base + '/api/dictation', {
        method: 'POST',
        body: Buffer.alloc(bytes),
        headers: {
          'content-type': 'application/octet-stream',
          'x-twiggy-client': 'web',
          'x-audio-consent': consent,
          cookie: SESSION_COOKIE + '=' + session.token,
        },
      });
    expect((await post(10000, 'no')).status).toBe(403);
    expect((await post(100, 'yes')).status).toBe(400);
    expect((await post(8001, 'yes')).status).toBe(400);
    if (!process.env.GEMINI_API_KEY || process.env.GENIE_MODE === 'rules') {
      const disabled = await post(8000, 'yes');
      expect(disabled.status).toBe(503);
      expect((await disabled.json()).error.code).toBe('DICTATION_UNAVAILABLE');
    }
    expect((await post(480001, 'yes')).status).toBe(413);
  });
  it('validates /api/tts requests and disables cloud TTS when unconfigured', async () => {
    const { userId } = await signUp(env.ctx, {
      name: 'Speaker',
      email: crypto.randomUUID() + '@example.com',
      password: crypto.randomUUID(),
      city: 'Bengaluru',
      diet: 'veg',
    });
    const session = await createSession(env.ctx, userId);
    const post = (body: object) =>
      fetch(base + '/api/tts', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: {
          'content-type': 'application/json',
          'x-twiggy-client': 'web',
          cookie: SESSION_COOKIE + '=' + session.token,
        },
      });
    expect((await post({ text: '' })).status).toBe(400);
    expect((await post({ text: 'a'.repeat(801) })).status).toBe(400);
    if (!process.env.OPENAI_API_KEY || process.env.GENIE_MODE === 'rules' || process.env.OPENAI_TTS_ENABLED === 'false') {
      const disabled = await post({ text: 'Hello from Twiggy', lang: 'en-IN' });
      expect(disabled.status).toBe(503);
      expect((await disabled.json()).error.code).toBe('TTS_UNAVAILABLE');
    }
  });
  async function together() {
    const host = await participant(),
      guest = await participant();
    const { invite } = await (await host.post({ action: 'create' })).json();
    expect((await guest.post({ action: 'join', token: invite })).ok).toBe(true);
    const g = await guest.group();
    const dish = g.options.find((d: any) => d.allergens.length && d.price < 500);
    const key = { id: g.id, version: g.version };
    expect((await guest.post({ ...key, action: 'item', item: { dish_id: dish.id, quantity: 1 } })).ok).toBe(true);
    const next = await host.group();
    return { host, guest, dish, invite, g: next, key: { id: g.id, version: next.version } };
  }
  it('serializes guest changes and checkout, including same-dish attribution', async () => {
    const { host, guest, dish, g, key } = await together();
    expect(JSON.stringify(g)).not.toMatch(/line1|email|userId|inviteDigest/);
    expect((await host.post({ ...key, action: 'item', item: { line_id: g.items[0].line_id, quantity: 0 } })).ok).toBe(
      false,
    );
    expect((await host.post({ ...key, action: 'item', item: { dish_id: dish.id, quantity: 1 } })).ok).toBe(true);
    const cart = await guest.group();
    expect(cart.items).toHaveLength(2);
    expect(cart.people.map((p: any) => p.subtotal)).toEqual([dish.price, dish.price]);
    expect((await host.post({}, '/api/cart/preview')).ok).toBe(false);
    expect((await guest.post({ ...key, version: cart.version, action: 'lock' })).ok).toBe(false);
    expect((await host.post({ ...key, version: cart.version, action: 'lock' })).ok).toBe(true);
    const { confirmation_id } = await (await host.post({}, '/api/cart/preview')).json();
    expect(confirmation_id).toBeTruthy();
    expect((await guest.post({ confirmation_id }, '/api/orders')).ok).toBe(false);
    const [edit, order] = await Promise.all([
      guest.post({
        ...key,
        version: cart.version + 1,
        action: 'item',
        item: { line_id: g.items[0].line_id, quantity: 2 },
      }),
      host.post({ confirmation_id }, '/api/orders'),
    ]);
    expect(edit.ok).toBe(false);
    expect(order.ok).toBe(true);
    expect((await guest.group()).status).toBe('PLACED');
    expect((await guest.get('/api/orders')).orders).toHaveLength(0);
    expect((await guest.get()).cart.items).toHaveLength(0);
  });
  it('revokes invites and removes guest access, lines and future writes', async () => {
    const { host, guest, g, key, invite } = await together();
    const other = await participant();
    expect(
      (await host.post({ ...key, action: 'remove_member', alias: g.people.find((p: any) => !p.host).alias })).ok,
    ).toBe(true);
    expect(await guest.group()).toBeNull();
    expect((await host.group()).items).toHaveLength(0);
    expect((await guest.post({ ...key, action: 'item', item: { dish_id: 'D0001', quantity: 1 } })).ok).toBe(false);
    expect((await other.post({ action: 'join', token: invite })).ok).toBe(false);
  });
  it('rejects expired invitations', async () => {
    const h = await participant(),
      g = await participant();
    const { invite } = await (await h.post({ action: 'create' })).json();
    try {
      env.setTime(new Date(NOON_IST.getTime() + 3601000));
      expect((await g.post({ action: 'join', token: invite })).ok).toBe(false);
      expect(await g.group()).toBeNull();
    } finally {
      env.setTime(NOON_IST);
    }
  });
  it('invalidates a pending approval on guest allergy changes and rejects unsafe joins', async () => {
    const { host, guest, dish, key, invite } = await together();
    const allergic = await participant(dish.allergens);
    expect((await allergic.post({ action: 'join', token: invite })).ok).toBe(false);
    expect((await host.post({ ...key, action: 'lock' })).ok).toBe(true);
    const { confirmation_id } = await (await host.post({}, '/api/cart/preview')).json();
    expect(confirmation_id).toBeTruthy();
    expect((await guest.post({ allergens: dish.allergens }, '/api/me/profile', 'PATCH')).ok).toBe(true);
    expect((await host.group()).blocked).toBe(true);
    expect((await host.post({ confirmation_id }, '/api/orders')).ok).toBe(false);
    expect((await host.get('/api/orders')).orders).toHaveLength(0);
  });
  it('requires budget consent separately from approval', async () => {
    const { get, send } = await account(50);
    await send('order something spicy', 0);
    expect((await get()).cart.items).toHaveLength(0);
    await send('allow over budget', 1);
    expect((await get()).review.requires_extra_confirmation).toBe(true);
    await send('no', 2);
    await send('yes', 3);
    expect((await get('/api/orders')).orders).toHaveLength(0);
  }, 20000);
  it('explains diet blocks on non-veg requests for veg users and avoids repeating dishes for non-veg users', async () => {
    const veg = await account(5000, 'Bengaluru', 'veg', []);
    await veg.send('show nonveg', 0);
    const vegAfter = await veg.get();
    expect(vegAfter.history[0].answer).toMatch(/Food preferences/i);
    expect(vegAfter.history[0].options ?? []).toHaveLength(0);

    const nv = await account(5000, 'Bengaluru', 'nonveg', []);
    await nv.send('show nonveg', 0);
    const nvFirst = await nv.get();
    const firstIds = nvFirst.history[0].options.map((d: { dish_id: string }) => d.dish_id);
    expect(firstIds.length).toBeGreaterThan(0);
    for (const d of nvFirst.history[0].options) expect(d.veg_type).toBe('nonveg');

    await nv.send('show more', 1);
    const nvSecond = await nv.get();
    const secondIds = nvSecond.history[1].options.map((d: { dish_id: string }) => d.dish_id);
    expect(secondIds.length).toBeGreaterThan(0);
    expect(secondIds.some((id: string) => !firstIds.includes(id))).toBe(true);
  }, 20000);
});
