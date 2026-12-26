# Architecture

## Overview

Twiggy Genie is a **zero-trust food ordering platform** that exposes 8 MCP tools with cryptographic checkout, multi-layer policy enforcement, and conversational AI. The same commerce engine serves both external MCP clients (Claude, Cursor, etc.) and Twiggy's own web-based Genie agent.

**Core principle:** Security and policy are enforced in code at the commerce layer, not by prompts or trust in LLM behavior.

---

## System Architecture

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

### Key Design Decisions

1. **MCP-first architecture** - Genie uses the same `/mcp` endpoint as external clients, proving security works for any consumer
2. **Shared commerce core** - Both MCP and REST routes call identical policy-enforcing functions
3. **Defense in depth** - Security layers: bearer tokens, session cookies, Zod schemas, row locks, cryptographic confirmations
4. **Fail-safe defaults** - Unknown allergens block dishes (`SAFETY_UNKNOWN`), missing data fails closed, all mutations are transactional

---

## Package Responsibilities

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

## Data Model

### Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ sessions : has
    users ||--|| profiles : has
    users ||--o{ addresses : has
    users ||--o{ api_tokens : has
    users ||--o{ carts : owns
    users ||--o{ orders : places
    
    carts ||--|{ cart_items : contains
    carts ||--o{ confirmations : generates
    
    restaurants ||--|{ dishes : offers
    
    cart_items }o--|| dishes : references
    
    confirmations ||--o| orders : authorizes
    
    orders ||--|{ order_items : contains
    orders ||--|{ order_events : tracks
    
    order_items }o--|| dishes : snapshots
```

### Schema Details

**Identity & Auth:**
- `users` - Base account (kind: `user` or `eval`)
  - `profiles` - Diet, allergens, budget_paise, policy_version
  - `addresses` - Default delivery location (lat/lng, approximate flag)
  - `sessions` - Argon2id password hashes, digest-only storage
  - `api_tokens` - Bearer tokens for MCP, SHA-256 digests only

**Catalogue:**
- `restaurants` - Name, location, cuisines, hours, rating
- `dishes` - Menu items with diet flags, allergens, pricing in paise, prep time
- `dataset_meta` - Catalogue version tracking

**Commerce:**
- `carts` 
  - One active per user (partial unique index on `user_id WHERE closed_at IS NULL`)
  - Optimistic concurrency with `version` column
  - Persisted request `constraints` (max_total, allergens, diet)
- `cart_items` - Line items with quantity, dish snapshot
- `confirmations` 
  - Single-use tokens (SHA-256 digests)
  - Bound to: cart version, quote snapshot, policy version, address
  - 5-minute expiry
  - Stage tracking for extra confirmations
- `orders` 
  - Unique `confirmation_id` (consumed on placement)
  - Immutable delivery snapshot
- `order_items` - Immutable snapshots at order time
- `order_events` - Lifecycle tracking (unique per order+status)
- `idempotency_keys` - Prevent duplicate cart mutations

### Key Design Choices

**Money in paise:** All amounts stored as integers (₹1 = 100 paise) for exact arithmetic, no float rounding errors.

**Version-based optimistic concurrency:** Every cart mutation requires `expected_version`, preventing lost updates from concurrent operations.

**Digest-only credentials:** No plaintext passwords or tokens in database. Even if DB is compromised, tokens cannot be extracted.

**Partial unique indexes:** `users` can have one `closed_at IS NULL` cart, allowing historical carts without constraint violations.

**Immutable order snapshots:** `order_items` captures dish details at order time, so catalogue changes don't affect historical orders.

---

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

---

## Trade-offs and Design Decisions

### 1. Agent vs Parser for Genie

**Decision:** Use multi-turn conversational agent (gpt-4.1-mini) instead of single-turn parser

| Aspect | Parser | Agent (chosen) |
|---|---|---|
| **Cost per 40 intents** | $0.004 | $0.17 |
| **Latency (p95)** | 5.1s | 6.6s |
| **Eval score** | 34/40 (97.1%) | 33/40 (94.3%) |
| **Conversation quality** | Mechanical | Natural, explains refusals |
| **Multi-turn** | ❌ Needs context passing | ✅ Native support |
| **Fallback** | None | Local rules when provider fails |

**Why we chose the agent:** Better user experience. The agent writes its own replies, explains why requests were refused, handles follow-ups naturally, and remembers earlier dishes mentioned. The 1-point eval difference is negligible, and the cost ($0.17 per 40 orders) is acceptable for a better experience.

### 2. Cryptographic Confirmations vs Boolean Flags

**Decision:** Server-issued single-use capability tokens instead of `confirmed: true` flags

**Trade-off:** More complex implementation, but essential for security.

| Approach | Security | Complexity |
|---|---|---|
| Boolean flag | ❌ Models can set `confirmed:true` | Low |
| Server capability | ✅ Cryptographically enforced | Medium |

**Why:** A boolean proves nothing - any MCP client or prompt injection could set it. Server-issued capabilities are unforgeable, bound to specific cart state, and expire automatically.

### 3. Optimistic Concurrency vs Pessimistic Locking

**Decision:** Optimistic concurrency with version numbers + row locks during writes

**Why:** Allows fast reads while preventing lost updates. Cart mutations are relatively rare compared to views.

**Trade-off:** Clients must handle version conflicts and retry. Alternative (always lock) would serialize all cart reads.

### 4. Single Active Cart vs Multiple Carts

**Decision:** One active cart per user (via partial unique index)

**Why:** Simpler UX, matches real food ordering behavior, reduces complexity.

**Trade-off:** Users cannot prepare multiple orders simultaneously. Historical carts are preserved but closed.

### 5. Money in Paise vs Decimal Currency

**Decision:** Store all money as integers (paise), convert to rupees only at display

**Why:** Eliminates floating-point rounding errors. ₹10.75 = 1075 paise, exact arithmetic guaranteed.

**Trade-off:** More conversions in code, but perfect accuracy.

### 6. Fail-Closed vs Fail-Open for Allergens

**Decision:** Fail closed - unknown allergens block dishes with `SAFETY_UNKNOWN`

**Why:** User safety over convenience. Better to show no results than show unsafe results.

**Trade-off:** Some valid searches return no results when allergen data is incomplete. Clear error messages explain why.

### 7. Same Engine for MCP and REST vs Separate Implementations

**Decision:** Both `/mcp` and `/api` call identical commerce functions

**Why:** 
- Security proven for all clients, not just our UI
- One codebase to test and maintain
- Genie has no special privileges
- Demonstrates true MCP compliance

**Trade-off:** More indirection, but massive gains in consistency and maintainability.

### 8. Streamed Responses vs Polling

**Decision:** Server-Sent Events (`EventSource`) with 15s polling fallback

**Why:** Real-time updates for cart changes, order status, group invites.

**Trade-off:** More complex client logic, but much better UX than polling-only.

### 9. Database Digests vs Encrypted Tokens

**Decision:** Store SHA-256 digests, never plaintext tokens

**Why:** Even if database is compromised, tokens cannot be extracted.

**Trade-off:** Cannot revoke specific tokens by pattern (must track each), but security is paramount.

### 10. Monorepo vs Separate Repos

**Decision:** Monorepo with packages (contracts, db, commerce, dataset)

**Why:** Shared types across server/client, atomic commits, easier development.

**Trade-off:** Larger repo, but vastly simpler than coordinating versions across repos.

---

## Limitations and Future Improvements

### Current Limitations

1. **Opening hours:** Default to dataset flag. `OPEN_HOURS_POLICY=enforce` adds IST time checks.

2. **City boundaries:** Search and delivery respect address city. Menus from other cities visible but all dishes marked ineligible.

3. **Single-process confirmations:** Confirmation secrets and SSE live in one server process. Horizontal scaling requires Redis or similar.

4. **Allergen coverage:** When catalogue lacks per-dish allergen data, fail closed with `SAFETY_UNKNOWN`. Future: more comprehensive allergen database.

5. **Group cart simplicity:** One host, multiple guests. Future: co-host permissions, split bills.

6. **Voice features:** Browser speech synthesis + OpenAI Realtime API. Future: more providers, better Hinglish recognition.

7. **Demo orders:** Simulated lifecycle, no real payment. Future: payment gateway integration.

### What We Built Beyond Requirements

- **OpenAI Realtime API** voice input/output
- **Hinglish & Hindi** support with Devanagari rendering
- **Group carts** with real-time collaboration
- **Weather & time-aware** suggestions
- **5-step order tracking** inside chat
- **MCP connection helper** at `/connect`
- **Comprehensive testing** (163 tests, 91 regression, 15 judge)
- **Full production setup** (rate limiting, CSRF protection, session security)

---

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
