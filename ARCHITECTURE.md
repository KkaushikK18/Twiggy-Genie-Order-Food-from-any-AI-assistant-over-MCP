# Architecture

## Components

```mermaid
flowchart TD
    EXT[External MCP client<br/>Claude / Cursor / Inspector] -->|Bearer token| MCP[/mcp Streamable HTTP<br/>apps/server/src/mcp.ts/]
    WEB -->|Session and streamed chat| GENIE
    GENIE -->|Tool-calling loop + fallback| MODEL[Gemini / OpenAI]
    GENIE -->|State and revision lock| DB
    GENIE[Genie controller + agent.ts] -->|MCP client, per-user token| MCP
    WEB[Web app] -->|session cookie| REST[/api REST<br/>apps/server/src/app.ts/]
    MCP --> COM[Commerce engine<br/>packages/commerce]
    REST --> COM
    COM --> POL[Policy: diet, allergens, budget, hours]
    COM --> DB[(PostgreSQL<br/>packages/db)]
    SIM[Order simulator worker] --> COM
    DS[Official dataset] --> AD[Adapter + validation<br/>packages/dataset] --> DB
```

| Package | Responsibility |
|---|---|
| `packages/contracts` | Zod schemas for all tool inputs/outputs, domain enums, allergen normalisation, city centres, text safety, money |
| `packages/db` | Drizzle schema, SQL migrations, connection, migrate/seed/verify scripts |
| `packages/dataset` | Official adapter (only place with source field names), canonical schema, validation, seed |
| `packages/commerce` | Identity, catalogue search/menu, cart, checkout, orders, simulator, policy. Pure functions over an injected `CommerceContext` (db, clock, config, events) |
| `apps/server` | Express app: health, eval token, auth, REST, MCP route |
| `evals` | Direct-MCP regression suite (91), judge-style suite (15), official 40-intent Genie evaluation |

REST and MCP call the same commerce functions with an authenticated principal (`{ userId }`). The principal always comes from the verified credential, never from tool input.

## Web frontend (apps/web)

React 19 + Vite, plain CSS ported from the v0 export (no Tailwind), lucide icons, locally bundled DM Sans and Plus Jakarta Sans.

| Folder | Contents |
|---|---|
| `src/state/AppState.tsx` | The single source of client state: session, chat snapshot (which carries the cart and pending review), orders, group, meal context, one `EventSource('/api/events')` with 15 s polling fallback, overlay coordination, serialized cart mutations, the chat stream reader, toasts and confirm dialogs |
| `src/state/discovery.tsx` | Homepage filters and their mapping to `search_restaurants` parameters |
| `src/services/` | Same-origin API client (`x-twiggy-client: web` CSRF header), cached image resolver, tiny history router, formatting |
| `src/components/` | `navigation` (header, search), `discovery` (home sections, filters), `restaurant` (filter/safety banners, base dish counts), `dishes`, `cart`, `checkout`, `connect` (`/connect` MCP connection centre), `genie` (drawer, workspace, conversation with safe `RichText` markdown, live thinking pill, live 5-step order card & per-reply Listen, city-aware welcome chips, composer), `groups`, `orders`, `account`, `shared` (accessible sheet/modal with focus trap and Escape, feedback) |
| `src/hooks/` | `useDiscover` (abortable, stale-safe), `useVoice` (browser recognition + consent-based Gemini or OpenAI dictation; auto-arms voice reply playback with `POST /api/tts` and browser `speechSynthesis` fallback; fills the editable draft only) |

Rules the client keeps: the server cart is authoritative (quantities matched by dish id and line id, never by name); mutations are queued one at a time with the current cart version and an idempotency key; a cart change clears any shown review; Genie and manual checkout share the same server-held approval; restaurant text is rendered as plain text only.

`GET /api/discover` (apps/server/src/discover.ts) is the only backend addition. It is read-only, reuses `searchRestaurants`, `mealContext` and the shared `usualFor` query (extracted from the chat routes), and accepts the same parameters as `GET /api/restaurants`.

## Trust boundaries

| Boundary | Control |
|---|---|
| Internet → `/mcp` | Bearer token verified on every request (SHA-256 digest lookup, expiry, revocation); 401 with `WWW-Authenticate`; Origin allowlist for browsers; rate limit; 64 KB body limit |
| Internet → `/api/eval/token` | Zod validation, per-IP rate limit, `no-store`, creates a fresh `eval` user; no cookies |
| Browser → `/api` | HttpOnly SameSite=Lax session cookie (Argon2id passwords, digest-stored sessions); cookie writes need a trusted Origin and `X-Twiggy-Client: web` |
| Tool arguments → commerce | Zod schemas, then policy checks against the resulting state; identity never from arguments |
| Catalogue text → clients/models | Raw descriptions stay in the DB; instruction-like sentences withheld; names bounded and stripped of control/markup characters |
| Server → user data | Every read and write filtered by owner; other users' orders and confirmations look missing |

## Data model

`users` (kind user/eval) → `profiles` (diet, allergens, budget_paise, policy_version) and `addresses` (default, lat/lng, approximate flag). `sessions` and `api_tokens` store digests only. Catalogue: `restaurants`, `dishes` (source ids preserved, money in paise, `delisted` instead of delete), `dataset_meta` (catalogue version). Commerce: `carts` (one active per user via partial unique index, `version`, persisted request `constraints`), `cart_items`, `confirmations` (token digest, cart version, policy version, address, snapshot, stage, extra challenge digest, expiry), `orders` (unique `confirmation_id`, delivery snapshot), immutable `order_items` snapshots, `order_events` (unique per order+status), `idempotency_keys`.

## Cart mutation

Every operation (`add`, `set_quantity`, `remove`, `replace`, `clear`) runs in one transaction: lock the active cart row, check idempotency key and `expected_version`, compute the resulting lines in memory, validate the touched dish (diet, allergens, availability, restaurant open, restaurant match), validate the resulting cart (quantity limits, request max_total, default budget, ETA constraint; reductions are always allowed), then replace lines, bump `version` and supersede outstanding confirmations. Any failure rolls back with no change.

## Checkout and confirmation

```mermaid
sequenceDiagram
    participant C as Client (Genie or external)
    participant S as MCP server
    participant D as PostgreSQL
    C->>S: preview_order
    S->>D: lock cart, recompute quote, check blocking issues
    S->>D: supersede old confirmations, insert digest(cnf), bound to cart version, quote, address, policy version, 5 min
    S-->>C: snapshot + confirmation_id (no order)
    Note over C: user explicitly approves
    C->>S: place_order(confirmation_id)
    S->>D: lock cart, then confirmation (same order as mutations)
    S->>D: check owner, stage, expiry, cart version, profile/address, recompute quote == snapshot, restaurant open
    alt total > ₹2,000 or over default budget
        S->>D: store digest(xcf), stage extra_required
        S-->>C: EXTRA_CONFIRMATION_REQUIRED + token (no order)
        Note over C: second explicit approval
        C->>S: place_order(confirmation_id, extra_confirmation_token)
    end
    S->>D: insert order + items + PLACED event, consume confirmation, close cart (one transaction)
    S-->>C: order_id
```

**Why the confirmation lives in code.** The model can emit any tool call. The server only places an order for a confirmation it issued, for this user, for this exact cart version and quote, within 5 minutes, once. A boolean like `confirmed: true` proves nothing; a server-issued capability does. The server can prove protocol order, not that a third-party client actually showed the preview to a human; Genie handles that part for its own UI.

Concurrency: placement and mutations both lock the cart row first, so an edit and a placement serialise. Concurrent placements with one confirmation produce one order (row lock + `orders.confirmation_id` unique). Tested in `tests/integration/commerce.test.ts`.

## Order lifecycle

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, or `CANCELLED` from PLACED/ACCEPTED. Demo offsets 20/50/90/130 s after placement (configurable). Transitions are persisted with their scheduled time by a background worker (`SKIP LOCKED`) and by catch-up on every `track_order` / `cancel_order`, so restarts lose nothing and duplicate ticks are harmless. `eta_minutes` remains the real-world estimate.

## ETA

Haversine distance between restaurant and the user's default address, travel = ceil(km × 60 / 20), dish ETA = prep + travel, cart ETA = max prep + travel. One calculator is used everywhere. "Within N minutes" is inclusive.

## Threat model (current)

| Threat | Mitigation |
|---|---|
| Model or client places an unapproved order | Confirmation capability + re-validation; second confirmation above ₹2,000 |
| Prompt injection in restaurant data | Raw text never returned; instruction-like sentences withheld; no tool argument comes from catalogue text in server logic |
| Allergen/diet violation via direct tool call | Policy checked on every write and again at preview and placement |
| Cross-user access | Owner predicates on every query; foreign resources look missing |
| Replay or race | Single-use digest, row locks, unique constraint, idempotency keys |
| Token theft from DB | Only digests stored |
| CSRF on cookie routes | SameSite cookie, Origin allowlist, custom header |

## Known limitations

- The HTTP server defaults to the dataset flag. Optional `OPEN_HOURS_POLICY=enforce` also checks IST hours.
- Search and delivery use the address city. Other menus are visible with every dish marked ineligible.
- Genie runs a real multi-turn tool-calling agent (`apps/server/src/genie/agent.ts`) supporting Gemini or OpenAI (`GENIE_PROVIDER=openai|gemini`, `temperature: 0.3`) with `place_order` excluded from model tools, `confirmation_id` stripped server-side, `cancel_order` gated on explicit user intent, `allow_over_budget`/`replace_cart` stripped, browse→add constraint persistence, earlier-turn dish recall (`earlier_offers`) across 10 history turns, live city `available_cuisines` with search-first and anti-loop rules, deterministic Hinglish taste-word normalization (`normalizeSearchInput`), strict per-turn `REPLY_LANGUAGE` lock (`english` / `hinglish` / `hindi`), base-name/restaurant-line/price/rating/ETA dish-card matching (`pickOffers`, deduped up to 6 cards), and zero-double-mutation recovery/fallback to the local rule-based controller (`controller.ts`) if the provider fails or times out.
- `search_restaurants` returns explicit zero-match city cuisine diagnostics (`0 open "<cuisine>" restaurants in <city>` or `All N ... currently closed`, plus open cuisines) so neither Genie nor external MCP clients falsely blame diet/allergens for missing cuisines.
- When the catalogue lacks per-dish data for a requested allergen, the shared commerce policy fails closed: likely dish-name matches return `ALLERGEN_CONFLICT` and every other dish returns `SAFETY_UNKNOWN`. Search and menu responses identify the unverifiable allergens.
- [Genie](docs/day2.md) uses one active thread per user. The confirmation secrets and push notifications live in one server process. Restarting safely requires a new preview.
- [Day 3](docs/day3.md) uses the host’s active cart and per-user attributed lines. Group writes and checkout serialize on the cart row. Current participant profiles constrain search, menu, edits and checkout. A host lock is required for preview and placement. Guest personal carts remain independent.
- Group invitations use a single expiring digest per cart. Cookie-authenticated requests exchange the fragment token for membership. Account-scoped events signal clients to refetch a membership-checked snapshot. Guests receive order status without the host’s address or checkout credentials.
- Browser speech is optional. Context suggestions use the server’s IST clock and a cached city-centre forecast. The controller ranks eligible results from MCP after filtering.
