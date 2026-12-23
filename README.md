# Twiggy Genie

Order food from any MCP-capable assistant. This repository contains the Twiggy commerce backend, the Twiggy MCP server (Streamable HTTP, bearer token per user) and, from Day 2, Genie, Twiggy's own web agent on the same MCP tools.

> **[Try the live Day 3 demo](https://twiggy-genie-f7qw.onrender.com).** Open [Genie](http://localhost:3000) after setup. Create a simulated account, choose a city and set your diet. Try “Show me vegetarian options within 30 minutes”, “The second one”, then “Make it two”. Review the amount before you confirm. See [Day 2 notes](docs/day2.md) for the approval flow, evaluation limits and deployment status.

- Hosted backend [readiness](https://twiggy-genie-f7qw.onrender.com/readyz) and [MCP endpoint](https://twiggy-genie-f7qw.onrender.com/mcp). Use Streamable HTTP with a bearer token.
- [Render deployment and browser API contract](docs/day1.md). The free service may take time to wake up.
- MCP endpoint: `<host>/mcp`
- Dataset: official Twiggy Genie v1 (120 restaurants, 3,000 dishes, 6 cities). See [DATASET.md](DATASET.md).
- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

## Get a test token

```bash
curl -s -X POST https://twiggy-genie-f7qw.onrender.com/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Every call creates a new, isolated user with that profile (delivery address = the city centre). `diet` is `veg`, `jain`, `eggetarian` or `nonveg`; `allergens` and `budget` are optional. The token is valid for 72 hours and works as `Authorization: Bearer <token>` on `/mcp` and on the REST API. Logged-in web users can also create tokens with `POST /api/tokens`.

## Connect an MCP client

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector
```

Transport: Streamable HTTP. URL: `https://twiggy-genie-f7qw.onrender.com/mcp`. Add header `Authorization: Bearer <token>`. Connect, then List Tools.

**Cursor** (`~/.cursor/mcp.json`)

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-f7qw.onrender.com/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

## Ordering sequence

```
search_restaurants {"min_spice":3,"max_price":300,"max_price_exclusive":true,"max_eta_minutes":30}
get_menu           {"restaurant_id":"R001"}
add_to_cart        {"dish_id":"D0001","quantity":1,"constraints":{"max_total":500}}
add_to_cart        {"operation":"set_quantity","line_id":"ln_…","quantity":2}     # "make it two"
view_cart          {}
preview_order      {}                                    # returns confirmation_id, creates no order
place_order        {"confirmation_id":"cnf_…"}           # only after the user says yes
track_order        {"order_id":"ord_…"}
cancel_order       {"order_id":"ord_…","reason":"changed my mind"}
```

Above ₹2,000 (or above the user's default budget, after `allow_over_budget`), the first `place_order` returns `status: "EXTRA_CONFIRMATION_REQUIRED"` with an `extra_confirmation_token` and places nothing. After a second explicit yes, call `place_order` again with both `confirmation_id` and `extra_confirmation_token`.

## Tools

| Tool | Purpose | Key inputs |
|---|---|---|
| `search_restaurants` | Restaurants with dishes that satisfy all filters at once | `query`, `cuisine`, `city`, `veg_only`, `diet`, `exclude_allergens`, `min_rating`, `min_spice`, `max_spice`, `max_price`, `max_price_exclusive`, `max_eta_minutes`, `sort`, `limit`, `cursor` |
| `get_menu` | Full menu with per-dish eligibility and reasons | `restaurant_id` |
| `add_to_cart` | add / set_quantity / remove / replace / clear | `dish_id`, `quantity`, `operation`, `line_id`, `constraints`, `replace_cart`, `allow_over_budget`, `expected_version`, `request_id` |
| `view_cart` | Authoritative totals, budget, ETA, blocking issues | none |
| `preview_order` | Quote + single-use 5-minute `confirmation_id` | `expected_version` |
| `place_order` | Place the approved order | `confirmation_id`, `extra_confirmation_token` |
| `track_order` | Status and timeline | `order_id` |
| `cancel_order` | Cancel while PLACED or ACCEPTED | `order_id`, `reason` |

Every tool has typed `inputSchema` and `outputSchema` and returns `structuredContent` plus the same JSON as text. Failures are `isError: true` with `{"error":{"code","message","retryable","next_actions","details"}}`. Codes include `DIET_CONFLICT`, `ALLERGEN_CONFLICT`, `SAFETY_UNKNOWN`, `BUDGET_EXCEEDED`, `CONSTRAINT_VIOLATION`, `RESTAURANT_CLOSED`, `CART_RESTAURANT_CONFLICT`, `CART_EMPTY`, `CART_CHANGED`, `QUOTE_CHANGED`, `CONFIRMATION_INVALID`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_USED`, `CONFIRMATION_SUPERSEDED`, `EXTRA_CONFIRMATION_INVALID`, `NOT_CANCELLABLE`, `ORDER_NOT_FOUND`.

## Rules enforced in code

- Diet: veg → veg dishes only; Jain → veg and `jain_friendly`; eggetarian → veg or egg; nonveg → all. Tool arguments can only tighten the profile.
- Allergens: profile and request exclusions block any dish listing them, with synonym normalisation. Search, menu, every cart operation, preview and placement use the same policy.
- Budget: applied to the whole cart. "Under ₹X" is `< X`, "up to ₹X" is `<= X`. Over-budget mutations are rejected with no partial change, unless the user explicitly accepts exceeding the default budget, which then requires a second confirmation at checkout. A request limit (`max_total`) is never overridden.
- Restaurants marked `is_open: false` always reject orders. The dataset flag is the default. With `OPEN_HOURS_POLICY=enforce`, ordering also follows the published IST schedule, including overnight windows. Opening is inclusive and closing is exclusive.
- Search defaults to the delivery city. Restaurants in another city can still be ordered from (for example D0001 in Bengaluru from a Mumbai profile): menus, carts and previews carry a warning with the distance, ETAs use the real distance, and request ETA limits still apply. Profiles in a city Twiggy does not serve have no delivery location, so adding items fails with `NO_DELIVERY_ADDRESS`.
- Allergies the catalogue cannot verify block recommendations and ordering. A likely name match gives `ALLERGEN_CONFLICT`. Other dishes return `SAFETY_UNKNOWN`, and search/menu report the terms in `applied_policy.unverified_allergens`. Listed allergens still use catalogue metadata. Misspellings such as `penut` and `shelfish` map to their tracked allergen.
- Restaurant descriptions are untrusted: instruction-like sentences are withheld (`about_withheld: true`) and raw descriptions never leave the server.
- Checkout: confirmations are random 256-bit tokens stored as SHA-256 digests, bound to user, cart version, quote, address and profile policy version, valid 5 minutes, single use. Placement re-validates everything inside one transaction; a unique index guarantees one order per confirmation.

## Quickstart

Requirements: Node 22+, PostgreSQL 16+ (local install, or `docker compose up -d`).

```bash
npm install
cp .env.example .env              # adjust DATABASE_URL / DATABASE_URL_TEST
npm run db:local:init             # optional: project-local cluster on :5433 using an installed PostgreSQL
npm run data:validate
npm run db:migrate && npm run db:seed && npm run db:verify
npm run build:web                 # builds the React app served by Express
npm start                         # http://localhost:3000, MCP at /mcp
npm run smoke:mcp                 # full order over MCP with the official SDK client
```

## Commands

| Command | What it does |
|---|---|
| `npm run data:validate` | Validate the official dataset and write the verification report |
| `npm run db:migrate` / `db:seed` / `db:verify` | Migrations, idempotent seed, DB-vs-dataset checks |
| `npm test` | Unit and integration tests (real PostgreSQL, `DATABASE_URL_TEST`) |
| `npm run typecheck` | TypeScript across all packages |
| `npm start` / `npm run dev` | Server (dev = watch mode) |
| `npm run smoke:mcp [url]` | MCP smoke test against a running server |
| `npm run eval:regression [url]` | 82 direct-MCP guardrail scenarios (no LLM) |

## Web app

The signed-in home page is a food discovery page ported from the v0 design (`frontend/`, kept as the visual reference): greeting with IST date and meal period, contextual Genie suggestion with weather credit, the 8 catalogue cuisines, filter chips, "Handpicked by Genie", group and voice banners, restaurants near you and mood collections. Genie is available from the search box ("Ask Genie: …"), a floating mascot, a side drawer and a full workspace at `/genie`; all of them share one conversation, one cart and one event stream.

- **One cart.** Manual Add/quantity buttons call `POST /api/cart/items` (the same `mutateCart` behind the MCP `add_to_cart` tool) with `expected_version` and a `request_id`; Genie edits go through its MCP client. Both update the same shared state, so "make it two" in Genie changes the homepage stepper, header bag and drawer.
- **Checkout is unchanged.** "Review order" sends the existing `preview` turn and the approval card sends a fresh explicit `yes`; the confirmation secret never reaches the browser. Above ₹2,000 (or above the default budget) a visibly different second approval is required.
- **Discovery** uses one new read-only endpoint, `GET /api/discover`, which runs `searchRestaurants` once (all diet, allergen, price, spice, rating and ETA rules hold per dish) and ranks eligible dishes deterministically (past delivered orders, meal period/weather category, rating, ETA, diversity). No model calls on page load.
- **Images.** `apps/web/public/{dish,restaurant,category}-images.json` map every dish (3,000), restaurant (120) and cuisine (8) to local WebP files. Covers that show meat or egg are swapped for an eligible dish photo for vegetarian, Jain and eggetarian users. Missing images fall back to a neutral tile, never an unrelated photo.
- **Routes:** `/`, `/restaurants/:id`, `/genie`, `/orders`, `/orders/:id` (served by the SPA fallback). Group invites keep using `/#join=<token>`.

Verification commands (server running on :3000, local test data only):

```bash
npm run verify:assets   # every mapping resolves to a file, in public/ and dist/
npm run test:e2e        # 15 browser checks: auth, filters, manual↔Genie cart, safety, checkout, high value, tracking, mobile
npm run test:day3       # two-browser group order + voice controls
npm run qa:screens      # screenshots into qa/screenshots (git-ignored)
```

## Day 3 shared ordering

Open [the local app](http://localhost:3000) after running the database migration, web build and server. Choose **Group** to start a shared cart. Select **See picks** for city and meal-time recommendations. Use the microphone to dictate a draft or **Read aloud** to hear replies. See the [Day 3 demo and verification notes](docs/day3.md).

## Results so far

Commerce tests and official intent evaluations measure different things. Each official run covers all 40 supplied first turns, with one new account per request. The live run counts a model timeout as a failure even when local rules produce a useful response.

| Check | Result | Date |
|---|---|---|
| `npm test` | 108/108 passed | 2026-12-21 |
| Direct-MCP regression suite (no LLM), local server | 82/82 passed, 0 skipped | 2026-12-21 |
| [Direct MCP on Render](evals/results/regression/render.md) | 82/82 passed, 0 skipped | 2026-12-21 |
| HTTPS smoke test | 17/17 passed | 2026-12-21 |
| [Gemini 3.1 Flash-Lite](evals/results/genie/live.md) | 34/40 passed (85%), 0 detected violations | 2026-12-21 |
| [Local rules only](evals/results/genie/rules.md) | 35/40 passed (87.5%), 0 detected violations | 2026-12-21 |

The live run averaged 2.35 MCP calls and 1.87 seconds per request. Median latency was 1.29 seconds and p95 was 6.00 seconds. Token counts were 8,216 input and 1,022 output for successful model responses. Billing was unavailable, so cost is unknown. [Failure analysis](docs/day2.md) includes the earlier 21/40 baseline and the search bug it revealed.

Use `npm run eval:genie` for a new live run or `npm run eval:genie -- --rules` to avoid external calls. Both create evaluation records in DATABASE_URL. Use a dedicated seeded local database.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | unset | Server only. Without it, the agent uses local rules. |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | Structured intent extraction |
| `DATABASE_URL` | | PostgreSQL for the app |
| `DATABASE_URL_TEST` | | Separate database for `npm test` |
| `DATASET_SOURCE` | `official` | Only `official` is supported; no fallback |
| `OFFICIAL_DATASET_DIR` | `twiggy_genie_v1` | Dataset folder |
| `PORT` / `PUBLIC_BASE_URL` | `3000` | HTTP |
| `ALLOWED_ORIGINS` | localhost | Browser origins accepted on `/mcp` and cookie routes |
| `ALLOWED_HOSTS` | any | Host-header allowlist |
| `OPEN_HOURS_POLICY` | `ignore` | Set `enforce` on the server and regression runner to also apply IST hours |
| `SIMULATOR_OFFSETS_SECONDS` | `20,50,90,130` | Demo lifecycle timing |
| `EVAL_TOKEN_TTL_HOURS` | `72` | Eval token lifetime |
| `EVAL_TOKEN_RATE_PER_MINUTE` | `120` | Per-IP rate limit on the eval token route |

## Assumptions

Travel speed 20 km/h, ETA = prep + travel (cart: max prep + travel), opening hours in IST, ₹0 fees, one restaurant per cart, cancellation allowed in PLACED or ACCEPTED, lifecycle on an accelerated demo clock. Details in [DATASET.md](DATASET.md) and [ARCHITECTURE.md](ARCHITECTURE.md).

### Integrated frontend checks

See [frontend integration](FRONTEND_INTEGRATION.md) for the current screens and changes since the Day 3 baseline. Run the browser suites against an isolated local database. They create accounts and simulated orders. Start a built app with GENIE_MODE=rules for deterministic browser tests. Use a separate live-model server for microphone and model checks. Keep all provider credentials on the server.

- npm run verify:assets
- npm run test:e2e
- npm run test:day3
- npm run test:stability
- npm run qa:screens
- npm run test:mic (Windows synthetic speech fixture or existing qa/mic-test.wav)

The stability suite covers session transfer, concurrent replacement consent, failed filters, rapid taps, personal and shared ownership, menu grounding and a Hinglish refusal.


### Multi-turn Genie checks

Try “Get two masala dosas and one idli under ₹1,000, no peanuts”, then “make it one”. When Genie asks which item, say “dosa”. Try “keep the total below ₹900” to tighten the cart limit. “Haan lekin abhi order mat karna” clears the pending approval. Ask for a new preview before approving the order.

Genie supports two or three named dishes with quantities in one message. It searches for the complete combination at one restaurant and sends one atomic cart edit. Availability depends on the official catalogue, delivery limits, and remaining budget. When the full request cannot be filled, Genie leaves the cart alone and can show alternatives after the user responds. Request constraints stay attached through follow-up turns. To raise a request-level cap, clear the cart and state a new cap. Account-level budget changes are managed in the profile.

Run the multi-turn integration scenarios against the dedicated test database with `npm test -- tests/integration/http-mcp.test.ts`. The tests exercise the chat service and real MCP calls in deterministic mode.

### Judge-style MCP verification

Start Twiggy with the official seeded catalogue and run the 15 judge-style scenarios.

```bash
npm run eval:judge
npm run eval:judge -- https://twiggy-genie-f7qw.onrender.com --report=judge-render
```

The suite uses isolated evaluator accounts and creates simulated orders. It checks the eight tool schemas, catalogue IDs, combined filters, budget boundaries, allergy and diet policy, closure, safe catalogue text, and confirmation behavior. Reports are written under evals/results/regression. A failure, connection error, or skipped judge scenario returns a nonzero exit code. The full regression suite remains available with npm run eval:regression. Run the suites separately to stay within the public MCP service's rate limit. Clock-based expiry and IST opening/closing boundaries are covered by npm test.
