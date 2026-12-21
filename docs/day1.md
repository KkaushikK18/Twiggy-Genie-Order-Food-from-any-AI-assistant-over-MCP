# Day 1 handoff

## Render deployment

Use the repository Blueprint in [render.yaml](../render.yaml) on the branch containing these changes. Both services use the free plan in Singapore. Check resource availability and pricing before applying. The database accepts internal connections only. The web service uses the assigned Render URL for origin checking and secure cookies. Set PUBLIC_BASE_URL for a custom domain.

Startup applies migrations, seeds the official dataset idempotently, verifies the catalogue and starts the simulator. The readiness probe is GET /readyz. For remote verification replace BASE with the HTTPS origin.

```sh
curl -fsS "$BASE/readyz"
npm run smoke:mcp -- "$BASE"
npm run eval:regression -- "$BASE"
```

These commands create isolated evaluation users and simulated orders. Check skipped cases separately. Free instances can sleep and the free database expires. Check availability before judging.

## Browser contract v1

Use same-origin requests with cookies and send X-Twiggy-Client set to web on mutations. Session cookies stay HttpOnly. Use the Vite proxy for local development. Keep MCP credentials server-side. Genie must use MCP for commerce.

| Route | Request and result |
| --- | --- |
| POST /api/auth/signup | email, password, name, diet, city and optional allergens, budget, address_line, lat, lng. Returns user |
| POST /api/auth/login | email and password. Returns user |
| POST /api/auth/logout | Ends session |
| GET /api/me and PATCH /api/me/profile | Read user or edit profile fields through a session |
| GET /api/restaurants and GET /api/restaurants/:id/menu | SearchRestaurants and GetMenu |
| GET /api/cart and POST /api/cart/items | ViewCart and AddToCart |
| POST /api/cart/preview and POST /api/orders | PreviewOrder and PlaceOrder |
| GET /api/orders/:id and POST /api/orders/:id/cancel | TrackOrder and CancelOrder |

Use the matching Input and Output schemas in [contracts](../packages/contracts/src/tools.ts). Parse failures with ErrorEnvelopeSchema. Keep the returned cart version for expected_version and reuse request_id only on retries of the same mutation. Render totals in INR. A placement result of EXTRA_CONFIRMATION_REQUIRED needs a new user decision. Never display confirmation tokens in chat or logs.

## Hosted verification

The free PostgreSQL instance is scheduled to expire on 2027-01-20 at 06:55 UTC. The Render service automatically deploys application commits on `codex/day1-readiness`. Infrastructure sync is manual. Allow time for startup before the demo. The first deployment took about a minute to migrate, seed, verify and listen.

On 2026-12-21 the hosted service passed 17 smoke checks and [82 direct MCP scenarios](../evals/results/regression/render.md). The Inspector CLI repeated the D0001 test over HTTPS, tracked and cancelled the simulated order, and verified both error responses below.

## Local Inspector evidence

On 2026-12-21 the official MCP Inspector CLI 2.20.0 used Streamable HTTP at localhost port 3000. A Bengaluru evaluation user added D0001, previewed and placed one simulated order. Reusing that confirmation returned CONFIRMATION_USED. A second user declaring kiwi received SAFETY_UNKNOWN on D0001. No credentials or confirmation IDs are recorded here.

The first replay check exposed an Inspector schema validation failure. The MCP output schemas now include the typed error envelope alongside each success schema. The replay and allergy checks returned readable errors after the fix.
