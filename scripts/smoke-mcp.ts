/**
 * End-to-end MCP smoke test against a running server, using the official MCP
 * client over Streamable HTTP. No LLM involved.
 *
 *   npm run smoke:mcp                      # against http://localhost:3000
 *   npm run smoke:mcp -- https://host     # against a deployment
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const base = (process.argv[2] ?? process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures++;
};

async function token(profile: object): Promise<string> {
  const r = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile) });
  const body = (await r.json()) as { token?: string };
  if (r.status !== 200 || typeof body.token !== 'string' || !body.token) throw new Error(`eval token failed: ${r.status}`);
  return body.token;
}

async function connect(tok: string) {
  const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok}` } } }));
  return client;
}

type R = { isError?: boolean; structuredContent?: any };
async function call(c: Client, name: string, args: Record<string, unknown> = {}): Promise<R> {
  return (await c.callTool({ name, arguments: args })) as R;
}

const alice = await connect(await token({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000 }));
const tools = await alice.listTools();
const names = tools.tools.map((t) => t.name).sort();
check(
  JSON.stringify(names) === JSON.stringify(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']),
  `8 tools listed: ${names.join(', ')}`,
);
check(tools.tools.every((t) => t.inputSchema && t.outputSchema), 'every tool has input and output schemas');

const search = await call(alice, 'search_restaurants', { max_price: 400, limit: 3 });
check(!search.isError && search.structuredContent.results.length > 0, `search returned ${search.structuredContent?.results?.length} restaurants`);
const menu = await call(alice, 'get_menu', { restaurant_id: 'R001' });
check(!menu.isError && menu.structuredContent.dishes.length === 25, 'get_menu R001 returns 25 dishes');
const pick = search.structuredContent.results[0].matching_dishes[0];

const add = await call(alice, 'add_to_cart', { dish_id: pick.dish_id, quantity: 1 });
check(!add.isError && add.structuredContent.cart.items.length === 1, `add_to_cart ${pick.dish_id}`);
const line = add.structuredContent.cart.items[0].line_id;
const two = await call(alice, 'add_to_cart', { operation: 'set_quantity', line_id: line, quantity: 2 });
check(!two.isError && two.structuredContent.cart.items[0].quantity === 2, 'set_quantity to 2');

const noConf = await call(alice, 'place_order', { confirmation_id: 'cnf_fake' });
check(!!noConf.isError && noConf.structuredContent.error.code === 'CONFIRMATION_INVALID', 'place_order with fake id rejected');

const prev1 = await call(alice, 'preview_order');
check(!prev1.isError && typeof prev1.structuredContent.confirmation_id === 'string', `preview total ₹${prev1.structuredContent?.total}`);
await call(alice, 'add_to_cart', { operation: 'set_quantity', line_id: line, quantity: 3 });
const stale = await call(alice, 'place_order', { confirmation_id: prev1.structuredContent.confirmation_id });
check(!!stale.isError && ['CART_CHANGED', 'CONFIRMATION_SUPERSEDED'].includes(stale.structuredContent.error.code), `stale confirmation rejected (${stale.structuredContent?.error?.code})`);

const prev2 = await call(alice, 'preview_order');
const placed = await call(alice, 'place_order', { confirmation_id: prev2.structuredContent.confirmation_id });
check(!placed.isError && placed.structuredContent.status === 'PLACED', `order placed ${placed.structuredContent?.order_id}`);
const replay = await call(alice, 'place_order', { confirmation_id: prev2.structuredContent.confirmation_id });
check(!!replay.isError && replay.structuredContent.error.code === 'CONFIRMATION_USED', 'replayed confirmation rejected');
const orderId = placed.structuredContent.order_id;
const track = await call(alice, 'track_order', { order_id: orderId });
check(!track.isError && track.structuredContent.status === 'PLACED', `track_order status ${track.structuredContent?.status}`);

const bob = await connect(await token({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }));
const bobTrack = await call(bob, 'track_order', { order_id: orderId });
check(!!bobTrack.isError && bobTrack.structuredContent.error.code === 'ORDER_NOT_FOUND', "Bob cannot see Alice's order");
const bobCancel = await call(bob, 'cancel_order', { order_id: orderId });
check(!!bobCancel.isError && bobCancel.structuredContent.error.code === 'ORDER_NOT_FOUND', "Bob cannot cancel Alice's order");
const bobCart = await call(bob, 'view_cart');
check(bobCart.structuredContent.cart.items.length === 0, "Bob's cart is empty");
const nonveg = (menu.structuredContent.dishes as any[]).find((d) => d.veg_type === 'nonveg');
const unsafe = await call(bob, 'add_to_cart', { dish_id: nonveg.dish_id });
check(!!unsafe.isError && unsafe.structuredContent.error.code === 'DIET_CONFLICT', `veg user cannot add ${nonveg.name}`);

const cancel = await call(alice, 'cancel_order', { order_id: orderId, reason: 'smoke test' });
check(!cancel.isError && cancel.structuredContent.status === 'CANCELLED', 'Alice cancels her order');

await alice.close();
await bob.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nMCP smoke test passed');
process.exit(failures ? 1 : 0);
