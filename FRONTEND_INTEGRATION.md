# Twiggy Genie • frontend integration audit

## Integrated frontend release

The live application source is [apps/web/src](apps/web/src). This section supersedes the historical Day 3 planning snapshot below wherever the two differ. See [the application shell](apps/web/src/App.tsx), [routes](apps/web/src/services/router.ts), [state](apps/web/src/state/AppState.tsx) and [browser checks](scripts/frontend-stability.mjs).

- The integrated React/Vite app adds /genie, /restaurants/:id, /orders and /orders/:id. Home, restaurant, account, token controls, orders, bag, checkout, group and voice surfaces share the existing same-origin API. The UI uses DM Sans and Plus Jakarta Sans. Assets under apps/web/public are the deployable source.
- There are now 29 HTTP handlers plus MCP. Authenticated GET /api/discover uses the search parameters below. [Response](packages/contracts/src/discover.ts) includes city, restaurants, picks, applied_policy, notes and usual. The ranking in [discover.ts](apps/server/src/discover.ts) reads up to 20 restaurants × 25 dishes and returns at most eight picks. Unavailable weather has a 650 ms discovery deadline. The usual card requires an eligible result in this search.
- CartEdit also accepts expected_cart_id (UUID). Web edits include this and expected_version. Resolve lines by owner and line ID. If consent is stale, reload and ask again. Reviews are session-bound. Login restores drafts without sending. Never retry approval after an interrupted response.
- Turn optionally includes visible (1–25 ordered objects containing dish_id and restaurant_id). The client sends displayed menu or pick IDs. “Compare these dishes” rechecks the first four through MCP. “Add the second dish shown here” refers to screen order. “The second one” selects from conversation offers. Exchange.actions can contain ALLOW_OVER_BUDGET or SHOW_ALTERNATIVES. Render those buttons only on the latest turn. The server validates both intents.
- MealContext includes dictation:boolean. Cloud recording requires positive availability and consent. HTTP 503 distinguishes DICTATION_UNAVAILABLE from PROVIDER_UNAVAILABLE. HTTP 422 NO_SPEECH means there was no usable transcript. Check allergies, quantities and negation before pressing Send.
- Run npm run verify:assets after the build, then npm run test:e2e, npm run test:day3 and npm run test:stability against a local rules server. The separate test:mic command uses a simulated audio source and live provider quota.

## Historical design baseline

**Baseline**  `main` at `96304fea67f099e98415bb145be24ed1c2bb2052` (Day 3 release fixes). Scope covers source code only. All examples are synthetic. Identifiers and dates are illustrative. Angle brackets mark nonfunctional placeholders, including all credential fields. Never paste a production trace, cookie, invite or .env into a design service.

**Recommended integration**  Keep React/Vite in [apps/web](apps/web), the existing same-origin transport and the server’s approval controller. Generate presentational components from [FRONTEND_COMPONENT_REQUIREMENTS.md](FRONTEND_COMPONENT_REQUIREMENTS.md). Connect them through typed props and callbacks. Keep the current running UI as the reference until parity checks pass. No backend changes are necessary for this path.

## 1. Evidence and system boundaries

| Area | Controlling source |
|---|---|
| Routes, status codes, validation, static serving | [Express app](apps/server/src/app.ts), [browser and bearer guards](apps/server/src/auth.ts), [configuration](apps/server/src/config.ts) |
| Chat and SSE | [Genie routes](apps/server/src/genie/routes.ts), [turn and snapshot types](packages/contracts/src/chat.ts), [controller](apps/server/src/genie/controller.ts), [language](apps/server/src/genie/language.ts) |
| Discovery and commerce | [Zod schemas](packages/contracts/src/tools.ts), [domain](packages/contracts/src/domain.ts), [catalogue](packages/commerce/src/catalog.ts), [policy](packages/commerce/src/policy.ts), [cart](packages/commerce/src/cart.ts), [checkout](packages/commerce/src/checkout.ts), [orders](packages/commerce/src/orders.ts) |
| Identities, errors and persistence | [identity](packages/commerce/src/identity.ts), [errors](packages/commerce/src/errors.ts), [database tables](packages/db/src/schema.ts), [defaults](packages/commerce/src/context.ts) |
| Group ownership | [actions and projection](packages/commerce/src/groups.ts), [shared policy and lock](packages/commerce/src/shared.ts) |
| External MCP and internal client | [registrations](apps/server/src/mcp.ts), [per-turn client](apps/server/src/genie/tools.ts) |
| Personalization, voice and web | [weather](apps/server/src/genie/context.ts), [transcription](apps/server/src/genie/dictation.ts), [web shell](apps/web/src/main.tsx), [group dialog](apps/web/src/Group.tsx), [audio capture](apps/web/src/dictation.ts), [styles](apps/web/src/style.css) |

The React app calls relative `/api/…` paths. The server uses the authenticated principal to call commerce functions. For a chat turn it creates a short-lived internal credential and a new MCP client connected to the server’s loopback port. The model interprets text. Application code checks approval, calls tools and builds replies. External MCP clients authenticate independently. PostgreSQL owns persisted state. Approval secrets for chat and live notification delivery depend on the running server process.

## 2. Wire conventions and authentication

- Local origin `http://localhost:3000`. Hosted origin [Twiggy Genie](https://twiggy-genie-f7qw.onrender.com). Use relative paths in the real app. The root and non-API/non-MCP SPA fallback serve the Vite build when `apps/web/dist` exists. There is no client-side route registry.
- JSON requests use `Content-Type: application/json`, maximum 64 KiB. Use `x-twiggy-client: web` on browser writes, including login, signup and logout. Send same-origin cookies. Browser-supplied Origin, when present, must be allowed. Do not try to set Origin manually. Dictation uses binary instead. No cross-origin CORS middleware is installed. Responses under /api and /mcp carry no-store. The app sets no-referrer and denies framing.
- **Web session**. Signup/login sets the HTTP-only `twg_session` cookie for path / with SameSite=Lax, Secure when the configured public URL uses HTTPS. Lifetime is seven days. The server validates the session digest, revocation and expiry. Logout revokes the presented session and clears the cookie. Restore via GET /api/me. A 401 requires login. A network outage is not proof of logout. There is no refresh-token endpoint.
- **Bearer**. Supply `Authorization: Bearer <opaque>` only from an authorized API/MCP client. A parsed bearer takes priority over the cookie, even if invalid. Do not add one to the browser wrapper. A bearer cannot establish a chat session. Token issuance returns the secret once. The list returns metadata. Never put credentials in client configuration, analytics, persisted state, URLs or screenshots.
- **Types below** use `?` for omittable properties and `| null` for explicit nulls. Dates are ISO strings. Prices are numeric INR rupees, internally integer paise. Keep snake_case and camelCase exactly as supplied. Render user, catalogue and model text as text. Respect withheld descriptions and warnings.

## 3. Complete HTTP inventory

**Access** — P public, W public browser guard, S session only, A session or bearer. Cookie-authenticated mutations need the browser header. All successful responses below are JSON unless indicated. Type names expand in sections 4–10. No request body means omit it. Path parameters are URL-encoded IDs. These are the 28 explicit method/path handlers outside the MCP transport, including health and both streams. Static files, Express implicit methods and catch-alls are excluded.

| Method | Path | Access | Request or example | Success |
|---|---|---|---|---|
| GET | /healthz | P | — | 200 `{"ok":true}` |
| GET | /readyz | P | — | 200 `{"ok":true,"catalogue_version":"official-ad0f95a48bf7a828"}` or 503 `{"ok":false,"reason":"catalogue not seeded"}` if metadata absent |
| POST | /api/eval/token | P | EvalProfile | 200 `{"token":"<opaque>"}`, isolated evaluator account |
| POST | /api/auth/signup | W | Signup | 201 `{user:User}` and cookie |
| POST | /api/auth/login | W | `{"email":"demo@example.test","password":"<user input>"}` | 200 `{user:User}` and cookie |
| POST | /api/auth/logout | W | `{}` | 200 `{"ok":true}` |
| GET | /api/me | A | — | 200 `{user:User}` |
| PATCH | /api/me/profile | S | ProfilePatch, e.g. `{"budget":800,"allergens":["peanut"]}` | 200 `{user:User}` |
| GET | /api/tokens | A | — | 200 `{tokens:TokenInfo[]}` |
| POST | /api/tokens | S | `{"label":"Desktop assistant"}` or `{}` | 201 `{"token":"<opaque>","id":"<uuid>","expires_at":"2027-01-20T12:00:00Z"}` |
| DELETE | /api/tokens/:id | A | owned token UUID | 200 `{"ok":true}`, missing token 404 |
| GET | /api/restaurants | A | Search query | 200 SearchResult |
| GET | /api/restaurants/:id/menu | A | restaurant ID, Menu query | 200 MenuResult |
| GET | /api/cart | A | — | 200 `{cart:Cart}` |
| POST | /api/cart/items | A | CartEdit | 200 `{cart:Cart,change:Change}` |
| POST | /api/cart/preview | A | `{"expected_version":3}` or `{}` | 200 Preview |
| POST | /api/orders | A | Place | **201 for both outcomes**. Inspect Placement.status |
| GET | /api/orders | A | — | 200 `{orders:OrderRow[]}`, newest 20 |
| GET | /api/orders/:id | A | e.g. `ord_example` | 200 Tracking |
| POST | /api/orders/:id/cancel | A | `{"reason":"Plans changed"}` or `{}` | 200 Cancellation |
| GET | /api/chat | S | — | 200 Snapshot |
| POST | /api/chat | S | Turn | 200 SSE via fetch, duplicate 204, conflict 409 |
| PATCH | /api/chat/memory | S | `{"enabled":false}` | 200 `{"ok":true}` |
| GET | /api/events | S | EventSource, optional Last-Event-ID | 200 SSE refresh notifications |
| GET | /api/group | S | optional `?menu=1` | 200 `{group:Group \| null}` |
| POST | /api/group | S | GroupAction | 200 `{"invite":"<one-time display>"}` for create/rotate, otherwise `{}` |
| GET | /api/context | S | — | 200 MealContext |
| POST | /api/dictation | S + W + consent | raw PCM, optional `?lang=hi-IN` | 200 `{"transcript":"Show me vegetarian food"}` |

**Additional transport** — `app.all('/mcp')` delegates to the SDK’s Streamable HTTP handler after rate, Origin and bearer checks. It is not another REST resource. Unmatched /api paths receive a JSON 404.

### Failures and throttling

```json
{"error":{"code":"VERSION_CONFLICT","message":"Cart changed. Review the latest cart.","retryable":true,"next_actions":["view_cart"],"details":{"current_version":4}}}
```

Illustrative error. `details` is optional. Use the actual code and retryability, not message matching. [Error mapping](packages/commerce/src/errors.ts) gives 400 validation, 401 invalid credentials, 404 missing/foreign resources, 409 version, cart, quote, restaurant conflict or used confirmation, 429 rate limits, 500 internal errors. Other commerce errors default to 422, including dietary/allergen denial, budget, expired/superseded confirmation, closed restaurant and non-cancellable order. Group denials commonly use CONSTRAINT_VIOLATION. Treat 403 as an access/origin/consent failure. Check status and content type before decoding. Some guards, chat, dictation and limiters send plain text. Malformed JSON is 400 and oversized bodies 413. Never assume a failed connection means no mutation occurred.

Per-minute handler limits include signup/login combined 20 per IP, dictation 8 per IP, chat 80 per IP and 30 per user, MCP 600 per IP, evaluator issuance 120 per IP by default. Respect rate-limit responses. Do not loop or automatically resubmit approval.

## 4. Account and catalogue contracts

**Signup** requires email and password (each max 200, signup password 8–200), name up to 100, diet up to 20, city up to 60. Optional allergens up to 20 strings of max 40, budget positive up to 1,000,000 or null, address_line up to 200, lat and lng numeric. Email is normalized. Supply both coordinates together in geographic range. Without a pair, a recognized city uses approximate city-centre coordinates. Unserved cities may have no location. **ProfilePatch** accepts the same fields except email/password, all optional, diet canonical. Send changed fields only. Null budget removes the default. An empty allergen array clears the profile list. City changes can reset the address and coordinates. The profile change invalidates existing approvals and can unlock shared review.

```json
{"email":"demo@example.test","password":"<user input>","name":"Asha","diet":"veg","city":"Bengaluru","allergens":["peanut"],"budget":1000}
```

```json
{"user":{"user_id":"34283d02-deff-47bf-adb9-aea5de4787f2","name":"Asha","kind":"user","profile":{"diet":"veg","allergens":["peanut"],"budget":1000},"address":{"line1":"MG Road, Bengaluru (city centre)","city":"Bengaluru","lat":12.9716,"lng":77.5946,"approximate":true}}}
```

User.kind is user or eval. Address, its coordinates and budget can be null. Email is absent from the response. **EvalProfile** requires diet and city (nonempty), optional allergens and positive non-null budget. Example `{"diet":"veg","city":"Bengaluru","allergens":["peanut"],"budget":500}`. Each call creates a distinct evaluator, normally 72 hours of token access. User token labels default to “MCP client” (1–60 if provided), issued for 30 days. **TokenInfo** is `{id:string,label:string,expiresAt:ISO,revokedAt:ISO|null,lastUsedAt:ISO|null,createdAt:ISO}`. Token listing and revocation accept bearer auth too. They are absent from the current web controls.

Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Diet = veg, jain, eggetarian or nonveg. DishKind = veg, egg or nonveg. Jain eligibility also uses jain_friendly. Tracked allergens are peanut, tree_nut, dairy, egg, gluten, soy and shellfish. Keep peanut distinct from tree nuts. Unknown or unverifiable exclusions may block orders. Do not guarantee safety or silently loosen restrictions. See [normalization](packages/contracts/src/allergens.ts) and [cities](packages/contracts/src/cities.ts).

**Search** — all keys optional. Example `GET /api/restaurants?query=dosa&veg_only=true&exclude_allergens=peanut,egg&max_price=400&limit=5`. Use one comma-separated value for excluded allergens. The parser skips non-string query values, handles literal true/false and coerces numeric values for numeric fields. Repeated keys can disappear.

| Field | Constraint |
|---|---|
| query, cuisine, city | strings max 100, 60, 60 respectively. Delivery defaults to profile city |
| veg_only, include_closed, max_price_exclusive | boolean flags. Closed restaurants excluded by default |
| diet, exclude_allergens | Diet, list of up to 20 strings of length 1–40. Additional restrictions cannot relax the profile |
| min_rating, min_spice, max_spice | rating 0–5, integer spice 0–5 |
| max_price, max_eta_minutes | positive per-dish rupees, positive integer minutes. Inclusive unless price is exclusive |
| sort | relevance (default), rating, eta or price |
| dishes_per_restaurant, limit, cursor | 1–25 (5), 1–20 (10), next_cursor string max 20. Stop at null |

**Menu** — `GET /api/restaurants/R001/menu?eligible_only=true&query=dosa`. Path ID 1–20. Query subset is query, veg_only, exclude_allergens, min_spice, max_spice, max_price, max_price_exclusive, plus eligible_only (default false). All other search filters are unsupported here. The menu may show ineligible items, including out-of-city dishes. Totals describe the restaurant before these display filters. Treat notes, acceptance and eligibility as separate signals.

```ts
type Policy = {diet:Diet, allowed_veg_types:DishKind[], jain_required:boolean,
  excluded_allergens:string[], unverified_allergens:string[], budget_limit:number|null}
type Restaurant = {restaurant_id:string, name:string, city:string, cuisine:string, rating:number,
  price_band:number, open_now:boolean, accepting_orders:boolean, open_hours:string,
  distance_km:number|null, travel_minutes:number|null, about:string|null, about_withheld:boolean}
type Dish = {dish_id:string, restaurant_id:string, name:string, veg_type:DishKind,
  jain_friendly:boolean, spice_level:number, allergens:string[], price:number, prep_minutes:number,
  eta_minutes:number|null, rating:number, eligible:boolean, blocked_reasons:string[], warnings:string[]}
type SearchResult = {results:(Restaurant & {matching_dishes:Dish[],matching_dish_count:number})[],
  total_restaurants:number, next_cursor:string|null, applied_policy:Policy, notes:string[]}
type MenuResult = {restaurant:Restaurant,dishes:Dish[],total_dishes:number,eligible_dishes:number,
  applied_policy:Policy,notes:string[]}
```

Example empty result for an unavailable dish, with illustrative notes.

```json
{"results":[],"total_restaurants":0,"next_cursor":null,"applied_policy":{"diet":"veg","allowed_veg_types":["veg"],"jain_required":false,"excluded_allergens":["peanut"],"unverified_allergens":[],"budget_limit":1000},"notes":["No eligible dishes matched."]}
```

Example dish from a menu or matching_dishes. D0001 and R001 are from [the catalogue](twiggy_genie_v1/dishes.csv). ETAs, notes and availability depend on the request.

```json
{"dish_id":"D0001","restaurant_id":"R001","name":"Mysore Masala Dosa","veg_type":"veg","jain_friendly":false,"spice_level":4,"allergens":[],"price":343,"prep_minutes":10,"eta_minutes":35,"rating":4.1,"eligible":true,"blocked_reasons":[],"warnings":[]}
```

## 5. Cart and mutations

One active cart per owner, one restaurant per cart. Use the latest server projection for money, ETA, permissions and blockers. Amounts are INR rupees. Delivery fee and taxes currently resolve to zero. ETA uses the longest prep time plus travel.

```ts
type CartEdit = {operation?:'add'|'set_quantity'|'remove'|'replace'|'clear',
  restaurant_id?:string,dish_id?:string,line_id?:string,quantity?:number,
  replace_cart?:boolean,allow_over_budget?:boolean,expected_version?:number,request_id?:string,
  constraints?:{max_total?:number,max_total_exclusive?:boolean,exclude_allergens?:string[],
    diet?:Diet,max_eta_minutes?:number}}
type Change = {operation:NonNullable<CartEdit['operation']>,line_id:string|null,summary:string}
type CartLine = {line_id:string,dish_id:string,name:string,quantity:number,unit_price:number,
  line_total:number,veg_type:DishKind,jain_friendly:boolean,spice_level:number,
  allergens:string[],prep_minutes:number}
type Money = {subtotal:number,delivery_fee:number,taxes:number,total:number,currency:'INR'}
type Venue = {restaurant_id:string,name:string}
type Cart = Money & {cart_id:string,version:number,
  restaurant:(Venue & {open_now:boolean,accepting_orders:boolean})|null,
  items:CartLine[],item_count:number,budget_limit:number|null,budget_remaining:number|null,
  eta_minutes:number|null,constraints:{max_total:number|null,max_total_exclusive:boolean,
    exclude_allergens:string[],diet:Diet|null,max_eta_minutes:number|null,
    over_budget_acknowledged:boolean},warnings:string[],
  blocking_issues:{code:string,message:string,line_id:string|null}[],checkout_eligible:boolean}
```

| POST /api/cart/items examples | Effect |
|---|---|
| `{"dish_id":"D0001","quantity":2,"expected_version":2,"request_id":"edit-3","constraints":{"max_total":900,"max_total_exclusive":true}}` | Default add. Increment same actor’s matching line. Default quantity 1 |
| `{"operation":"set_quantity","line_id":"ln_example","quantity":1}` | Absolute quantity |
| `{"operation":"remove","line_id":"ln_example"}` | Delete line |
| `{"operation":"replace","line_id":"ln_example","dish_id":"D0002"}` | Swap, retain quantity unless specified, merge duplicates for this actor. Remaining lines must match restaurant |
| `{"operation":"clear"}` | Empty personal cart |

Send expected_version (nonnegative integer) and a unique request_id (1–100 characters) on each direct edit. Deduplication precedes version checking and is scoped to user and operation family. Reuse only for an identical retry. Refetch after ambiguity. Restaurant and dish IDs max 20, line ID max 64. Supplied restaurant must match. Quantity 1–50 per line, up to 100 items overall. Group ownership and locks also apply. Success increments version and invalidates existing review. Never submit a client price.

Use replace_cart only with separate informed consent to discard a different restaurant. Request caps are positive, exclusive for “under”, inclusive otherwise. ETA cap is positive integer minutes. Exclusions accumulate (up to 20 inputs of 1–40 characters each). Omission generally retains constraints. Emptying without new constraints resets them. Profile safety still applies. allow_over_budget requires explicit permission and cannot override a request cap. Remaining budget can be negative. Show warnings separately from blockers, keep corrective edits accessible.

Example mutation result. GET returns the same wrapper without change.

```json
{"cart":{"cart_id":"d521ae33-1ba1-42ab-906c-33c40b0a4200","version":3,
"restaurant":{"restaurant_id":"R001","name":"Chaat Hub 1","open_now":true,"accepting_orders":true},
"items":[{"line_id":"ln_example","dish_id":"D0001","name":"Mysore Masala Dosa","quantity":2,"unit_price":343,"line_total":686,"veg_type":"veg","jain_friendly":false,"spice_level":4,"allergens":[],"prep_minutes":10}],
"item_count":2,"subtotal":686,"delivery_fee":0,"taxes":0,"total":686,"currency":"INR","budget_limit":1000,"budget_remaining":314,"eta_minutes":35,
"constraints":{"max_total":900,"max_total_exclusive":true,"exclude_allergens":[],"diet":null,"max_eta_minutes":null,"over_budget_acknowledged":false},
"warnings":[],"blocking_issues":[],"checkout_eligible":true},
"change":{"operation":"add","line_id":"ln_example","summary":"Added 2 Mysore Masala Dosa"}}
```

## 6. Checkout, high value and tracking

```ts
type Reason = 'total_above_2000'|'over_default_budget'
type Preview = Money & {confirmation_id:string,expires_at:string,cart_version:number,
  restaurant:Venue,items:CartLine[],eta_minutes:number|null,delivery_address:string,
  requires_extra_confirmation:boolean,extra_confirmation_reasons:Reason[],
  budget_limit:number|null,warnings:string[],next_action:string}
type Review = Omit<Preview,'confirmation_id'|'next_action'> & {second:boolean}
type Place = {confirmation_id:string,extra_confirmation_token?:string}
type Placement = {status:'PLACED'|'EXTRA_CONFIRMATION_REQUIRED',order_id:string|null,
  total:number,eta_minutes:number|null,placed_at:string|null,extra_confirmation_token:string|null,
  extra_confirmation_expires_at:string|null,extra_confirmation_reasons:Reason[],message:string}
type Status = 'PLACED'|'ACCEPTED'|'PREPARING'|'OUT_FOR_DELIVERY'|'DELIVERED'|'CANCELLED'
type OrderRow = {order_id:string,status:Status,restaurant:Venue,total:number,
  placed_at:string,can_cancel:boolean}
type Tracking = OrderRow & {items:{dish_id:string,name:string,quantity:number,line_total:number}[],
  eta_minutes:number|null,estimated_delivery_at:string|null,timeline:{status:Status,at:string}[],
  simulated:true,note:string}
type Cancellation = {order_id:string,status:'CANCELLED',cancelled_at:string,reason:string|null}
```

**Preferred browser path**. Send a chat turn with text `preview`. Render the complete Review including masked delivery address, items, fees, warnings, budget, reasons and expiry. Show a one-second countdown. Use an explicit fresh `yes` or `not yet` turn. When second is true, clearly restate amount and reasons and require another deliberate approval. Never dispatch a second yes automatically. Refresh expired quotes via preview. A new turn can discard pending approval. A restart, policy change or cart mismatch can remove it. Reconcile via GET chat and orders. Consent to alternatives means browse. Consent to `allow over budget` when prompted means permission to exceed the default. Neither places an order. Avoid compound answers or treating questions as approval.

**Direct API path**. Keep this separate from chat. For an eligible cart request a preview with the reviewed version. A new preview supersedes the previous one. Hold its single-use ID in volatile memory only. After approval send `{"confirmation_id":"<from preview>"}`. Both credential fields are at most 200 characters. Ownership, cart version, current policy/address, total, eligibility and group lock are checked by the server. Requote after any conflict. Example direct preview for a different cart with no request cap, following budget consent.

```json
{"confirmation_id":"<from preview>","expires_at":"2027-01-12T12:05:00Z","cart_version":8,"restaurant":{"restaurant_id":"R001","name":"Chaat Hub 1"},
"items":[{"line_id":"ln_example","dish_id":"D0001","name":"Mysore Masala Dosa","quantity":6,"unit_price":343,"line_total":2058,"veg_type":"veg","jain_friendly":false,"spice_level":4,"allergens":[],"prep_minutes":10}],
"subtotal":2058,"delivery_fee":0,"taxes":0,"total":2058,"currency":"INR","eta_minutes":35,"delivery_address":"Bengaluru ••••","requires_extra_confirmation":true,"extra_confirmation_reasons":["total_above_2000","over_default_budget"],"budget_limit":1000,"warnings":[],"next_action":"Ask for approval"}
```

A total **strictly over ₹2,000** or above the default budget triggers the second step. Exactly ₹2,000 alone does not. Preview and challenge each have a five-minute window. A repeated first call can rotate the challenge. HTTP 201 can mean **no order exists yet**.

```json
{"status":"EXTRA_CONFIRMATION_REQUIRED","order_id":null,"total":2058,"eta_minutes":35,"placed_at":null,"extra_confirmation_token":"<challenge>","extra_confirmation_expires_at":"2027-01-12T12:06:00Z","extra_confirmation_reasons":["total_above_2000","over_default_budget"],"message":"Confirm ₹2,058 again."}
```

Only after a second approval send `{"confirmation_id":"<from preview>","extra_confirmation_token":"<challenge>"}`. Normal orders skip the challenge. Only show success on confirmed placement.

```json
{"status":"PLACED","order_id":"ord_example","total":2058,"eta_minutes":35,"placed_at":"2027-01-12T12:02:00Z","extra_confirmation_token":null,"extra_confirmation_expires_at":null,"extra_confirmation_reasons":["total_above_2000","over_default_budget"],"message":"Order placed"}
```

**Tracking**. List latest orders, then fetch owner detail on demand and on invalidation while open. Chat supports `track <id>` and `cancel <id>`. Cancellation uses the path ID and optional reason up to 200 characters. Trust can_cancel, recheck after races. Example detail and alternative cancellation result.

```json
{"order_id":"ord_example","status":"ACCEPTED","restaurant":{"restaurant_id":"R001","name":"Chaat Hub 1"},"total":2058,"placed_at":"2027-01-12T12:02:00Z","can_cancel":true,"items":[{"dish_id":"D0001","name":"Mysore Masala Dosa","quantity":6,"line_total":2058}],"eta_minutes":35,"estimated_delivery_at":"2027-01-12T12:37:00Z","timeline":[{"status":"PLACED","at":"2027-01-12T12:02:00Z"},{"status":"ACCEPTED","at":"2027-01-12T12:02:20Z"}],"simulated":true,"note":"Simulated delivery"}
```

```json
{"order_id":"ord_example","status":"CANCELLED","cancelled_at":"2027-01-12T12:02:30Z","reason":"Plans changed"}
```

Simulated progression from PLACED to ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED uses default offsets 20, 50, 90 and 130 seconds from placement with a two-second tick and catch-up. ETA is a separate estimate. Cancellation is available only in the first two states. DELIVERED and CANCELLED are terminal. Never fabricate GPS, rider or payment data.

## 7. Conversation and the two event streams

```ts
type Turn = {id:string,revision:number,text:string,cartVersion?:number,cartId?:string,line?:string,qty?:number}
type Trace = {name:string,ms:number,count?:number,code?:string}
type Exchange = {id:string,text:string,answer:string,tools:Trace[],
  options?:(Dish & {restaurant:string})[],order?:string,mode?:string}
type Snapshot = {revision:number,history:Exchange[],review?:Review,cart:Cart,
  memory:boolean,usual?:{name:string,count:number},busy:boolean}
```

Use GET /api/chat before sending. Example snapshot by composition using the cart response above as edit.

```ts
const snapshot = {revision:7,history:[{id:"af77ab64-07bb-4053-a180-a337a32187c9",
  text:"Do kar do",answer:"Two dosas in your cart. ₹686 total.",
  tools:[{name:"add_to_cart",ms:42}],mode:"Local fallback"}],
  cart:edit.cart,memory:true,busy:false}
```

POST /api/chat is strict. Generate a fresh UUID via crypto.randomUUID for a new action, send current nonnegative conversation revision and current cart coordinates. Text is trimmed, required, 1–600 characters. For a line edit include line (max 80) and absolute integer qty 0–50. Zero removes through chat. The direct cart API uses remove.

```json
{"id":"33ec624a-b759-4fbb-a69e-2b01803c0c42","revision":7,"text":"Change quantity to 1","cartId":"d521ae33-1ba1-42ab-906c-33c40b0a4200","cartVersion":3,"line":"ln_example","qty":1}
```

One persisted conversation per user. Last 35 exchanges, deduplication window 200 turn IDs. A busy lease lasts up to 95 seconds. Reject malformed turns (400), handle duplicate (204, no body), stale revision (409, e.g. `{"message":"Refresh your conversation"}`) and concurrent lease (409 text) by refreshing. Never infer placement from a disconnect. `new conversation` resets the dialogue while keeping the cart. Profile changes can invalidate prior suggestions. Bind controls only to the current actionable response.

**Turn stream**. Use fetch POST, check status, read response.body through TextDecoderStream. Retain incomplete fragments between reads. Split SSE frames on blank lines, parse data JSON, append deltas to one draft answer. Sequence is local to the response. An illustrative frame ends with a blank line.

```text
data: {"type":"tool.completed","event_id":3,"thread_id":"a933dc91-6bf5-4f90-917e-f209d35eb451","turn_id":"33ec624a-b759-4fbb-a69e-2b01803c0c42","payload":{"name":"view_cart","ms":21}}

```

| type | payload shape or example | UI |
|---|---|---|
| turn.started | {} | Busy |
| tool.started | {"name":"get_menu"} | Activity label |
| tool.completed | {name,ms,count?} | Result or dish count if supplied |
| tool.failed | {name,ms,code} | Business error or UNAVAILABLE |
| model.started | {} | Interpreting |
| model.completed | {model,input?,output?,thoughts?} | Model and optional token counts |
| model.fallback | {status} or {status:0,reason,fields:string[]} | Local handling, keep going |
| cart.updated | Cart directly | Reconcile totals |
| preview.ready | Review | First approval |
| approval.required | Review with second=true | Separate high-value approval |
| order.created | {"order_id":"ord_example","total":686,"status":"PLACED"} | Refresh orders |
| error | {"code":"UNAVAILABLE"} | May still receive a reply and done |
| assistant.delta | {"text":"Your cart "} | Append, render as plain text |
| done | {"revision":8} | Rehydrate snapshot |

Events vary by intent. Assistant chunks are emitted after persistence, so a long tool wait can precede the first text. These chunks do not measure model generation speed. Refresh after EOF, errors and duplicates, replace draft with saved history and prevent duplicate bubbles.

**Live updates**. A separate cookie-authenticated EventSource GET /api/events sends an initial refresh and matching thread, cart and order invalidations including group fan-out. Example consecutive frames follow.

```text
id: 1
data: refresh

: heartbeat

```

Treat refresh as plain text. Read chat, orders and group again, plus selected order detail if implemented. The server checks session and heartbeats every 15 seconds, closes on invalidation and increments from Last-Event-ID without replay. Retain native reconnect, 15-second polling and faster ~1.2-second checks for busy snapshots. Ignore stale responses and avoid overwriting an active send. Close streams, timers and audio on teardown or logout.

## 8. Shared ordering

```ts
type Group = {id:string,version:number,host:boolean,locked:boolean,status:Status|null,
  expires:string|null,items:(CartLine & {alias?:string})[],
  options:{id:string,name:string,price:number,restaurant:string,allergens:string[],
    eta:number|null,spice:number,diet:'Jain'|DishKind}[],
  blocked:boolean,total:number,budget:number|null,restaurant?:string,
  people:{alias:string,name:string,self:boolean,host:boolean,subtotal:number}[]}
type GroupAction = {action:'create'} | {action:'join',token:string} |
  {action:'lock'|'unlock'|'leave'|'end'|'revoke'|'invite'|'remove_member',
    id:string,version:number,alias?:string} |
  {action:'item',id:string,version:number,item:{dish_id:string,quantity:number} |
    {line_id:string,quantity:number}}
```

GET returns `{"group":null}` outside a group. Example open group with menu requested.

```json
{"group":{"id":"d521ae33-1ba1-42ab-906c-33c40b0a4200","version":0,"host":true,"locked":false,"status":null,"expires":"2027-01-12T13:00:00Z","items":[],"options":[{"id":"D0001","name":"Mysore Masala Dosa","price":343,"restaurant":"Chaat Hub 1","allergens":[],"eta":35,"spice":4,"diet":"veg"}],"blocked":false,"total":0,"budget":1000,"people":[{"alias":"04d517cf-2948-4e29-afbe-1a869250ea42","name":"Asha","self":true,"host":true,"subtotal":0}]}}
```

| Actor and phase | Actions and boundaries |
|---|---|
| Solo | Host starts with empty active cart via `{"action":"create"}`. Join via `{"action":"join","token":"<invite fragment>"}` (32–100 characters). One group per user, 12 people including host |
| Open, both roles | Add own line or change own quantity. No edits to another person’s lines. No whole-cart clear or restaurant replacement. Guest personal chat remains separate |
| Host | invite rotates, revoke stops new joins while members stay. remove_member needs guest alias UUID, removes active guest lines and invalidates link. end removes guests and retains host’s own open items |
| Guest | leave removes own active lines and unlocks. No group checkout, cancellation or access to host’s address |
| Locked | Host locks eligible nonempty cart, then requests chat preview. Freeze item controls. Host can unlock to edit. Membership or policy changes may invalidate lock and review |
| Ordered | Read-only order status shared until leave/end. Host manages the actual order |

Example edit and subsequent lock assuming the returned version advanced to 1.

```json
{"action":"item","id":"d521ae33-1ba1-42ab-906c-33c40b0a4200","version":0,"item":{"dish_id":"D0001","quantity":2}}
```

```json
{"action":"lock","id":"d521ae33-1ba1-42ab-906c-33c40b0a4200","version":1}
```

Always read latest group UUID and version. Strict item uses dish ID up to 30 characters with quantity 1–50 or line ID up to 50 with 0–50 (zero removes). Refetch after writes or denials. Only create and invite return a raw link secret. Build `location.origin + '/#join=' + invite`. Treat it as sensitive. The client strips the fragment with replaceState and retains it in memory across same-tab sign-in. Digest stored server-side. Multiple joins during one hour until rotation, revocation or capacity. Distinguish link expiry from membership.

Host delivery profile and budget apply, with shared allergen exclusions and restrictive diet checks. Incompatible joins can fail. GET with menu=1 populates open-group options subject to restaurant, remaining budget and group constraints. Search is bounded (up to 20 restaurants with up to 25 dishes each). The dialog filters by restaurant/dish and shows batches of 40. A missing option may reflect these limits.

## 9. Voice and Hinglish

- Browser SpeechRecognition or webkitSpeechRecognition, en-IN or hi-IN. Stop to finish or cancel. Put results into an editable draft. Never send or approve on transcription. Browser speech services may process audio remotely. Read aloud uses speechSynthesis with mute and stop controls. Cancel playback before dictating or sending. Voice availability varies by device.
- Signed-in fallback after native failure or unavailability uses explicit consent, getUserMedia and MediaRecorder. Auto-stop around 14 seconds. OfflineAudioContext decodes/resamples to first-channel 16 kHz signed 16-bit PCM. POST /api/dictation?lang=hi-IN (default en-IN) with Content-Type application/octet-stream, x-audio-consent: yes and x-twiggy-client: web. Body is raw samples, even byte length 8,000–480,000 (0.25–15 seconds). Server wraps WAV for Gemini. No application audio file persistence. Stop tracks and abort on cancel. Uploaded audio cannot be recalled.
- Client timeout 18s, provider timeout 12s. Handle 400 invalid audio, 403 missing consent, 413 too large, 422 no usable transcript or disabled provider, 503 provider failure. Keep typing available. Transcript limit 600 characters.
- Model interpretation and local rules support mixed Hindi and English, including Romanized phrases. Test “Bhai 900 ke andar kuch teekha veg dikhao, moongfali bilkul nahi”, “Pehle wala hi mangwa do”, “Do kar do” and “Thoda kam teekha wala chahiye” against current offers. Preserve negation in “Haan lekin abhi order mat karna”. “Haan, confirm kar do” requires an active review. Voice locale is independent of UI language. Coverage is partial, with no full Hindi localization.

## 10. Preferences, meal and weather

Memory starts enabled. PATCH /api/chat/memory with boolean enabled, then refresh. Disabling changes the learning cutoff without deleting order or conversation records. A usual requires the same dish and restaurant in at least two distinct delivered orders placed after the cutoff. Frequency wins with recency as tie-breaker. Snapshot exposes only name and count when available. “my usual” rechecks menu eligibility. Always require review before placement.

MealContext is `{meal:string,match:string,weather:null|{temperature:number,rain:boolean,forecast?:true},label:string}`. Example shape with illustrative display copy.

```json
{"meal":"Dinner","match":"hot snacks","weather":{"temperature":24,"rain":true,"forecast":true},"label":"Dinner · Forecast 24°C · Rain"}
```

Signed-in UI fetches on mount and every ten minutes. Use “What should I eat now?”, “Suggest something for now” or “Abhi kya khau” for the contextual path. IST windows are breakfast 06–11, lunch 11–15, snack time 15–18, dinner 18–22 and late night otherwise. Server uses city-centre weather, Open-Meteo (~2.5s timeout), then MET Norway hourly forecast (~3s). Respect forecast labeling. Cache about ten minutes with provider expiry handling and short 30-second negative cache. If unavailable use time only. Rain favors hot snacks, ≥32°C cool treats and <18°C warm meals. Name matching ranks suitable affordable options. Recommendations do not bypass safety or checkout.

## 11. MCP tool inventory

All eight tools registered by the project use the same commerce contracts. Supply typed JSON objects (arrays and booleans stay typed). Successful tool results include structuredContent and serialized JSON text. Handle isError and the error envelope. Genie’s per-turn client limits calls to eight with a seven-second timeout per call. Keep MCP authentication, transport and internal tokens outside the web bundle.

| Tool | Input example | Function and output |
|---|---|---|
| search_restaurants | {"query":"dosa","exclude_allergens":["peanut"]} | Search fields from §4, ranked eligible options and pagination in SearchResult |
| get_menu | {"restaurant_id":"R001"} | Menu filters plus restaurant ID, MenuResult with eligibility |
| add_to_cart | {"operation":"add","dish_id":"D0001"} | All CartEdit operations → {cart,change} |
| view_cart | {} | Current {cart} including policy and blockers |
| preview_order | {"expected_version":3} | Validate and issue Preview |
| place_order | {"confirmation_id":"<from preview>"} | Place → Placement, including optional second round |
| track_order | {"order_id":"ord_example"} | Owner Tracking |
| cancel_order | {"order_id":"ord_example","reason":"Plans changed"} | Owner Cancellation if allowed |

Order IDs are 1–64 characters. Account, group, memory, audio, context, order listing and chat streams are HTTP capabilities outside this tool list.

## 12. Frontend inventory and navigation

There is one SPA at / with conditional views. The following names identify existing source boundaries. The companion proposes finer component boundaries.

| Source | Responsibilities |
|---|---|
| [main.tsx](apps/web/src/main.tsx) | React root, User and Order view types, headers, api relative JSON helper (GET by default, POST with body, explicit method override), cities, diets, prompts, logo |
| Account / submit | Login, signup and food preference edit modes, field collection, validation, busy and form errors |
| Checkout | Quote, countdown, first and second approval, refusal and refresh |
| App / account / refresh | Session boot, account entry, signed-out pending prompt, snapshot/orders/group reads in parallel, account actions, memory, contextual suggestion, activity and reconnect state |
| App / send | UUID, concurrency guard, text or line patch, fetch stream reader, provisional sent message, progress, answer, final refresh. Offer buttons send ordinal text (first/second/third). Rail sends track/cancel plus ID. Cart sends preview, line edits or clear cart |
| App / silence / dictate / cloudDraft | Browser output, recognition, fallback consent, draft and cancellation |
| [Group.tsx](apps/web/src/Group.tsx) | Type-only group dependency, invitation extraction and removal, GroupPanel dialog, run action helper, role controls, menu search, pagination, participant subtotals and link handling |
| [dictation.ts](apps/web/src/dictation.ts) | recordDraft, recording lifecycle, release, stop, abort, conversion and upload |
| [style.css](apps/web/src/style.css), [entry HTML](apps/web/index.html), [Vite types](apps/web/src/vite-env.d.ts) | Layout, responsive overlays and states, browser entry and declarations. DM Sans, Fraunces, Lucide icons and Genie artwork |

Only built-in React hooks (useState, useEffect, useRef) drive the UI. No custom hook directory, router, shared query cache or separate API SDK. Refs include active send, pending prompt, refresh generation, feed, microphone, read-aloud preference and group visibility. Effects manage initialization, polling, SSE, context, dialogue scrolling, deferred send and timers. Preserve cleanup and stale-response guards when extracting components. Do not import server runtime modules into generated UI.

## 13. Screen and state coverage

This is a parity and hardening checklist. Some recovery states below are improvements for the replacement UI.

| Surface | States to render and recovery |
|---|---|
| App shell and mobile | Boot skeleton, guest, session restored, expired, service unavailable, retry, reconnect banner. Desktop rail/chat/cart, phone drawer, scrim, sticky composer and cart entry. Preserve draft on recoverable failure |
| Account | Sign up, log in, edit, validation, duplicate email, denied credentials, busy, save failed, logout. Rehydrate policy and cart after save |
| Home | Empty history, prompt cards, meal with provider credit or time only, unavailable weather, memory off, no usual, eligible usual, unavailable usual |
| Dialogue | Empty, pending, interpreting, tools, local fallback, partial text, complete, unknown event, stale turn, active elsewhere, duplicate, offline. Collapse trace by default. Escape all content |
| Offers | One to three choices, previous choices read-only, no matches, warnings, allergy uncertainty, blocked, closed or unavailable, unknown ETA. Never imply open_now equals accepting_orders |
| Cart | Empty, populated, edit pending, negative budget, hard limit, over-budget consent, restaurant switch, stale version, blocked, locked, quantity bounds and unavailable items |
| Approval | No quote, pending, ready, declined, expired, superseded, extra approval, submitting, ambiguous outcome and placed. Re-read before enabling another action |
| Orders | Empty, active, delivered, cancelled, detail unavailable, cancellation pending or too late. Current rail uses chat for detail. Dedicated detail view can use Tracking |
| Group | No group, invite sign-in, invalid/full/expired, host, guest, no menu hits, stale write, locked, order status, removed/ended, copy or sharing failure |
| Voice | Unsupported, permission denied, listening, stopped, transcribing, cancelled, timeout, empty or edited draft, muted, reading and interrupted |

## 14. Configuration and hosting

**Required browser environment variables — none.** The client uses relative paths and browser capabilities. No VITE_* key is needed. Serve the built UI and /api on the same origin. For local UI development proxy both POST and GET streams unchanged to the existing server, preserving cookies and the correct public origin. Disable proxy buffering and allow long-lived connections. Use HTTPS or localhost for microphone and secure-context APIs. A third-party framed preview should use synthetic props only.

Server deployment settings include DATABASE_URL, PORT, PUBLIC_BASE_URL or RENDER_EXTERNAL_URL, ALLOWED_ORIGINS, ALLOWED_HOSTS and TRUST_PROXY. Keep GEMINI_API_KEY and optional GEMINI_MODEL server-side. GENIE_MODE=rules selects deterministic handling. OPEN_HOURS_POLICY defaults to ignore, so a closed venue may accept simulated orders. SIMULATOR_OFFSETS_SECONDS and SIMULATOR_TICK_MS affect tracking. None belong in generator prompts, client storage or public build variables.

## 15. Gaps and backend decisions

- **Existing simulation**. Seeded catalogue, approximate city locations, zero fee/tax calculation and simulated fulfillment. No checkout payment processor, rider GPS, split settlement or real dispatch. Never imply actual delivery. Display provider credit for weather, distinguish forecast from observed data and allow time-only suggestions.
- **Partial capabilities**. Model and cloud transcription depend on server configuration and availability. Local rules and Hinglish coverage are limited. Native voices vary. Memory is a repeat-order heuristic. Orders and conversation history are bounded. No general history pagination, separate restaurant browser, dedicated live map or token-management screen in the current SPA.
- **Frontend work only**. Replace visual shell, add order detail, improve keyboard/focus and error handling, build catalogue or account-token screens from existing routes if desired. Preserve the controller’s exact intent messages. Current over-budget action depends on answer text containing “allow over budget”. Avoid rewriting that copy without testing.
- **No mandatory backend change for same-origin parity**. For copy-independent/localized actions, add structured action identifiers and validation in a future coordinated contract change. For separate origins prefer a same-origin reverse proxy. Direct cross-origin operation would require explicit credentialed CORS, origin and cookie/CSRF design. An allowlist alone does not enable browser CORS.
- **Only if requirements expand**. Multi-instance continuity needs shared approval and notification state, durable replay if required. Real payment, fulfillment, item imagery, richer histories or split bills require new data or services. No such extensions are assumed in this handoff.

Verification boundary covers repository contracts, handlers and UI consumers at the baseline. Live deployment, provider uptime, physical microphone behavior, browser permissions and visual quality require separate runtime testing. Use the companion acceptance scenarios before replacing the existing app.
