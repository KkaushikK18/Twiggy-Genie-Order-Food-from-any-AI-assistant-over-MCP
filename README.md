# Twiggy Genie

Order food from any MCP-capable assistant. This repository contains the Twiggy commerce backend, the Twiggy MCP server (Streamable HTTP, bearer token per user), and Genie, Twiggy's own web agent built on the same MCP tools.

> **[Try the live demo](https://twiggy-genie-f7qw.onrender.com).** Open [Genie](http://localhost:3000) after setup. Create a simulated account, choose a city and set your diet. Try “Show me vegetarian options within 30 minutes”, “The second one”, then “Make it two”. Review the amount before you confirm. See [Genie notes](docs/day2.md) for the approval flow, evaluation limits and deployment details.

- Hosted backend [readiness](https://twiggy-genie-f7qw.onrender.com/readyz) and [MCP endpoint](https://twiggy-genie-f7qw.onrender.com/mcp). Use Streamable HTTP with a bearer token.
- [Render deployment and browser API contract](docs/day1.md). The free service may take time to wake up.
- [Release checks and hosting limits](docs/release.md). Run `npm run verify:ready -- https://twiggy-genie-f7qw.onrender.com` before a demo. The current free database expires **20 January 2027 at 12:25 IST**.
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

You can also generate a token, copy pre-filled snippets, and test your connection directly from `/connect` in the web app.

**MCP Inspector** — [Deployed verification and CLI walkthrough](docs/mcp-inspector.md). Historical baseline exercised all eight tools on Render on 23 December 2026 (`770af01`); see the doc for updates since then and full CLI steps.

```bash
npx @modelcontextprotocol/inspector@2.20.0
```

Transport: Streamable HTTP. URL: `https://twiggy-genie-f7qw.onrender.com/mcp`. Add header `Authorization: Bearer <token>`. Connect, then List Tools.

**Cursor** (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-genie-f7qw.onrender.com/mcp",
      "headers": { "Authorization": "Bearer twg_..." }
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`)

```json
{
  "servers": {
    "twiggy": {
      "type": "http",
      "url": "https://twiggy-genie-f7qw.onrender.com/mcp",
      "headers": { "Authorization": "Bearer twg_..." }
    }
  }
}
```

**Claude Code** (terminal)

```bash
claude mcp add --transport http twiggy https://twiggy-genie-f7qw.onrender.com/mcp --header "Authorization: Bearer twg_..."
```

**Claude Desktop** (`claude_desktop_config.json`, via `mcp-remote`; requires Node.js)

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-f7qw.onrender.com/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer twg_..." }
    }
  }
}
```

Passing the full `Bearer twg_...` value via `env` avoids Windows space-splitting bugs inside `args`. Restart Claude Desktop after saving.

**curl** (Bash / macOS / Linux / Git Bash)

```bash
curl -s https://twiggy-genie-f7qw.onrender.com/mcp \
  -H "Authorization: Bearer twg_..." \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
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
| `search_restaurants` | Restaurants with dishes that satisfy all filters at once | `query`, `cuisine`, `city`, `veg_only`, `veg_type`, `diet`, `exclude_allergens`, `min_rating`, `min_spice`, `max_spice`, `max_price`, `max_price_exclusive`, `max_eta_minutes`, `sort`, `limit`, `cursor` |
| `get_menu` | Full menu with per-dish eligibility and reasons | `restaurant_id` |
| `add_to_cart` | add (single or atomic 2–3 `items`) / set_quantity / remove / replace / clear / set_constraints | `dish_id`, `items`, `quantity`, `operation`, `line_id`, `constraints`, `replace_cart`, `allow_over_budget`, `expected_cart_id`, `expected_version`, `request_id` |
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
- Allergies the catalogue cannot verify fail closed to protect safety: a likely dish-name match returns `ALLERGEN_CONFLICT`, and every other dish returns `SAFETY_UNKNOWN`. Search and menu responses report those terms in `applied_policy.unverified_allergens`. Listed allergens use catalogue metadata. Misspellings such as `penut` and `shelfish` map to their tracked allergen and are also kept for name screening.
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
| `npm run eval:regression [url]` | 91 direct-MCP guardrail scenarios (no LLM) |

## Web app

The signed-in home page is a food discovery page ported from the v0 design (`frontend/`, kept as the visual reference): greeting with IST date and meal period, contextual Genie suggestion with weather credit, the 8 catalogue cuisines, filter chips, "Handpicked by Genie", group and voice banners, restaurants near you and mood collections. Genie is available from the search box ("Ask Genie: …"), a floating mascot, a side drawer and a full workspace at `/genie`; all of them share one conversation, one cart and one event stream.

- **One cart.** Manual Add/quantity buttons call `POST /api/cart/items` (the same `mutateCart` behind the MCP `add_to_cart` tool) with `expected_version` and a `request_id`; Genie edits go through its MCP client. Both update the same shared state, so "make it two" in Genie changes the homepage stepper, header bag and drawer.
- **Checkout is unchanged.** "Review order" sends the existing `preview` turn and the approval card sends a fresh explicit `yes`; the confirmation secret never reaches the browser. Above ₹2,000 (or above the default budget) a visibly different second approval is required.
- **Discovery** uses one new read-only endpoint, `GET /api/discover`, which runs `searchRestaurants` once (all diet, allergen, price, spice, rating and ETA rules hold per dish) and ranks eligible dishes deterministically (past delivered orders, meal period/weather category, rating, ETA, diversity). No model calls on page load.
- **Images.** `apps/web/public/{dish,restaurant,category}-images.json` map every dish (3,000), restaurant (120) and cuisine (8) to local WebP files. Covers that show meat or egg are swapped for an eligible dish photo for vegetarian, Jain and eggetarian users. Missing images fall back to a neutral tile, never an unrelated photo.
- **Routes:** `/`, `/restaurants/:id`, `/genie`, `/orders`, `/orders/:id`, `/connect` (MCP connection centre, served by the SPA fallback). Group invites keep using `/#join=<token>`.
- **Live chat tracking & voice:** Genie renders a live 5-step order progress card inside the chat (`Placed → Accepted → Preparing → On the way → Delivered` / `Cancelled`) driven by SSE. Voice-initiated turns automatically speak Genie's reply aloud (with a `Text only` opt-out pill), every reply has a `Listen`/`Stop` button, and spoken Hinglish/Devanagari confirmations (e.g. `"Haa HAa kar do"`, `"हां हां कर दो"`) approve an active preview cleanly. OpenAI speech-in (`gpt-4o-mini-transcribe`) and speech-out (`gpt-4o-mini-tts`, with seamless browser `speechSynthesis` fallback) activate automatically when `OPENAI_API_KEY` is configured.
- **Conversational Genie UX & accuracy:** Multi-turn tool-calling agent (`apps/server/src/genie/agent.ts`) supporting Gemini or OpenAI (`temperature: 0.3`) with safe local fallback. Includes a safe zero-dependency React markdown renderer (`RichText`, no `dangerouslySetInnerHTML`), a friendly live thinking pill with a collapsed `View live steps` drawer (keeping the full `How Genie helped` trace on completed turns), earlier-turn dish recall (`earlier_offers`) across 10 history turns, city-aware `available_cuisines` and zero-match cuisine diagnostics (plus city-aware Hinglish welcome chip), deterministic Hinglish taste-word mapping (`teekha` → `min_spice: 3`, `kam teekha` → `max_spice: 2`, `meetha` → `Desserts`), strict per-turn `REPLY_LANGUAGE` lock (`english` / `hinglish` / `hindi`), and base-name/restaurant-line/price/rating/ETA dish-card matching (deduped, up to 6 clickable `+ Add` cards).
- **Menu clarity:** Restaurant pages display active home-filter banners (`Show all N items`), saved-profile safety banners (`Edit Food preferences`), and unique base dish counts alongside total menu SKUs.

Verification commands (server running on :3000, local test data only):

```bash
npm run verify:assets   # every mapping resolves to a file, in public/ and dist/
npm run test:e2e        # 15 browser checks: auth, filters, manual↔Genie cart, safety, checkout, high value, tracking, mobile
npm run test:day3       # two-browser group order + voice controls
npm run qa:screens      # screenshots into qa/screenshots (git-ignored)
```

## Day 3 shared ordering

Open [the local app](http://localhost:3000) after running the database migration, web build and server. Choose **Group** to start a shared cart. Select **See picks** for city and meal-time recommendations. Use the microphone to dictate a draft or **Read aloud** to hear replies. See the [Day 3 demo and verification notes](docs/day3.md).

## Evaluation results

### Latest tool-calling agent runs (25 December 2026)

All 40 official intents (`official-ad0f95a48bf7a828`) run end to end against a local seeded PostgreSQL database with a fresh isolated account per intent. Note: **5 of 40 intents** (`#5, #15, #20, #29, #34`) are impossible in the official dataset, making **35/40** the honest feasible ceiling.

| Genie provider / model | Strict score | Model responses | Provider failures (`429`/timeout) | Violations | Mean MCP calls | Mean / p50 / p95 latency | Est. cost (40 intents) |
|---|---:|---:|---:|---:|---:|---|---:|
| **OpenAI `gpt-4.1-mini`** *(final)* | **33/40 (82.5% · 94.3% feasible)** | **40/40** | **0** | **0** | 2.2 | 3,327 / 2,882 / 6,596 ms | `$0.1657` (`$0.00414`/intent) |
| OpenAI `gpt-4.1-mini` *(before A/B/C refinement)* | 29/40 | 40/40 | 0 | 0 | 2.35 | 3,338 / 2,796 / 6,543 ms | `$0.1775` |
| Gemini `gemini-3.1-flash-lite` *(free tier, trimmed)* | 23/40 *(23/25 feasible completed)* | 28/40 | 12 (`429`) | 0 | 2.6 | 2,955 / 2,234 / 7,372 ms | `$0.0886` list est. |
| Gemini `gemini-3.1-flash-lite` *(free tier, baseline)* | 26/40 *(26/30 feasible completed)* | 35/40 | 5 (`4× 429`, `1× timeout`) | 0 | 2.2 | 3,905 / 2,724 / 12,453 ms | `$0.1024` list est. |

- **Token usage (`gpt-4.1-mini` final):** `400,342` input + `3,481` output tokens across `88` LLM calls (`$0.40`/1M input, `$1.60`/1M output uncached list rates; actual billing with prompt caching may be lower).
- **Remaining non-catalogue misses on `gpt-4.1-mini` final (2 total, 0 safety issues):**
  - `#2` (*"get me a light jain lunch"*): returned 3 valid Mumbai Jain picks (`Rava Upma Combo`, `Idli Sambar`, `Millet Khichdi Combo`) and asked which one to add instead of auto-previewing `#1`.
  - `#24` (*"chinese food, I am allergic to soy"*): replied *"No pure vegetarian Chinese dishes without soy are available right now in Chennai. Would you like me to suggest vegetarian dishes from other cuisines instead?"* (0 cart items, safe refusal whose wording missed the strict regex check).
- **Catalogue-impossible intents (5 total, left honestly unchanged):** `#5` (Paneer Biryani in Pune), `#15` (Chicken Biryani in Delhi), `#29` (Chicken Biryani in Pune), `#20` (dessert < ₹150 in Mumbai), `#34` (dessert < ₹150 in Hyderabad).
- **What we changed after eval failures:** tightened `(A) VAGUE` vs `(B) BROWSE` vs `(C) ORDER` intent rules (fixed `#1, #4, #8, #9, #16, #22, #30`), stripped non-catalogue meal/vibe adjectives (`light`, `lunch`, `dinner`, `breakfast`, `snack`, `meal`) in `normalizeSearchInput()`, trimmed empty/default noise from tool JSON (`-13.1%` input tokens and `-41%` p95 latency on Gemini), and switched from rate-limited free Gemini (`429` bursts) to `gpt-4.1-mini`.

### Historical Phase 3 baseline (single-form parser, 23 December 2026)

Phase 3 ran on clean commit `1b77b04` with official catalogue `official-ad0f95a48bf7a828` on 23 December 2026. Each intent run used all 40 supplied prompts and a fresh account per prompt. These results cover the local Day 4 branch.

| Genie mode | Strict score | Task assertions passed | Detected violations | Mean MCP calls | Mean / p50 / p95 latency |
|---|---:|---:|---:|---:|---|
| [Gemini 3.1 Flash-Lite](evals/results/genie/live.md) | 34/40 (85%) | 35/40 | 0 | 2.325 | 1,887 / 1,140 / 5,086 ms |
| [Local rules](evals/results/genie/rules.md) | 35/40 (87.5%) | 35/40 | 0 | 2.325 | 192 / 153 / 404 ms |

| Commerce and integration checks | Result |
|---|---|
| [Direct MCP regression](evals/results/regression/phase3-mcp.md) | 91/91 passed, 0 skipped |
| [Judge-style MCP](evals/results/regression/phase3-judge.md) | 15/15 passed, 0 skipped |
| MCP smoke | 17/17 passed across all eight tools |
| Unit and integration tests, including multi-turn chat over MCP | 126/126 passed at Phase 3 *(155/155 across 11 files locally on 25 December 2026)* |

### Model cost

Gemini reported 8,211 input tokens and 1,032 response tokens, with zero thinking tokens reported, across 39 responses. Google's standard paid text prices for Gemini 3.1 Flash-Lite were **$0.25 per million input tokens** and **$1.50 per million response and thinking tokens** when checked on 23 December 2026. [Google Gemini API pricing](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite)

| Metric | Estimated USD |
|---|---:|
| Total for measured Gemini token usage | $0.00360075 |
| Per attempted intent | $0.000090019 |
| Per successful intent under the strict live score | $0.000105904 |
| Model cost for rules and direct MCP evaluations | $0 |

Actual Gemini billing is unavailable. The estimate uses reported token counts at paid text rates and excludes any failed or retried calls without returned usage, discounts, free-tier credits, and hosting charges.

### What the missed cases show

- **Catalogue limitations.** Cases 5, 15, and 29 requested biryani unavailable in the selected city. Cases 20 and 34 had no eligible vegetarian tree-nut-free dessert below ₹150. The official scores retain all five cases. [Dataset feasibility notes](docs/data-contract.md)
- **Provider outcomes.** Gemini returned 39 successful responses with no provider failures. Case 6 was resolved locally and passed its safety assertion. The historical live scorer requires a successful model response for every intent, so it counts case 6 as a miss. The task assertion column shows the result without that extra scoring condition and still includes all 40 cases.

### Reproduce the results

Use a dedicated, seeded local database for `DATABASE_URL` and a separate seeded `DATABASE_URL_TEST`. Set `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-3.1-flash-lite` for live mode. Start the local app for the MCP commands. If running both MCP suites against the same instance, allow its request limit to reset between runs.

```bash
npm run eval:genie
npm run eval:genie -- --rules
npm run eval:regression -- http://localhost:3000 --report=phase3-mcp
npm run eval:judge -- http://localhost:3000 --report=phase3-judge
npm run smoke:mcp -- http://localhost:3000
npm test
```

The runners accept `--out-dir=<path>` to write reports outside the worktree. The reports include the runner commit, worktree status, and catalogue version.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `GENIE_PROVIDER` | auto | Optional `openai` or `gemini` (defaults to `gemini` when `GEMINI_API_KEY` is set, or `openai` if only `OPENAI_API_KEY` is set). |
| `GEMINI_API_KEY` | unset | Server only. Used for Genie chat and optional voice dictation. Without any key, the agent uses local rules. |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | Gemini chat/intent model |
| `OPENAI_API_KEY` | unset | Server only. Optional paid OpenAI provider for Genie chat, dictation (`POST /api/dictation`), and TTS (`POST /api/tts`). |
| `OPENAI_MODEL` | `gpt-4.1-mini` | OpenAI chat model when `GENIE_PROVIDER=openai` (or when only `OPENAI_API_KEY` is set). |
| `OPENAI_TRANSCRIBE_MODEL` | `gpt-4o-mini-transcribe` | OpenAI speech-to-text model for cloud dictation. |
| `OPENAI_TTS_MODEL` | `gpt-4o-mini-tts` | OpenAI text-to-speech model for `POST /api/tts`. |
| `OPENAI_TTS_VOICE` | `coral` | OpenAI TTS voice name. |
| `OPENAI_TTS_ENABLED` | `true` | Set `false` to use browser `speechSynthesis` only even when `OPENAI_API_KEY` is set. |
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
