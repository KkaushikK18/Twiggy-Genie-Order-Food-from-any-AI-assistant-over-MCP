# STATUS

Last updated 2026-12-25. [Render service](https://twiggy-genie-f7qw.onrender.com) · [latest `main`](https://github.com/KkaushikK18/Twiggy-Genie-Order-Food-from-any-AI-assistant-over-MCP/commits/main).

### 2026-12-25 updates (`ae316f6`, `356d0d3`, `8bf2789`, `4819ae9`)

- **OpenAI speech standby (`ae316f6`):** Added `gpt-4o-mini-transcribe` cloud dictation (`dictation.ts`), `gpt-4o-mini-tts` (`POST /api/tts`, `tts.ts`, default voice `coral`) with automatic browser `speechSynthesis` fallback, and truthful provider labels in `/api/context` and the composer.
- **Chat markdown & menu clarity (`356d0d3`):** Added zero-dependency safe React markdown renderer (`Markdown.tsx` — no `dangerouslySetInnerHTML`) for Genie replies, plus restaurant menu filter/safety clarity banners and unique base dish-type counts.
- **Genie intelligence, accuracy & UX (`8bf2789`):**
  - 5 intelligence upgrades in `agent.ts`: `earlier_offers` recall across 10 history turns, smart `get_menu` for visible restaurant items, atomic multi-dish planning (`items: [...]`), proactive soft-constraint rescue quoting `result.notes` safe counts (never relaxing diet/allergens), dish-name verification / Hinglish glossary / tradeoff summaries, and `temperature: 0.3` for both Gemini and OpenAI.
  - Strict per-turn `REPLY_LANGUAGE` lock (`detectReplyLanguage`: `english` → pure English, `hinglish` → Roman Hinglish, `hindi` → Devanagari Hindi) overriding mixed history turns.
  - Live `available_cuisines` in `agent.ts` / `routes.ts`, honest zero-match city cuisine diagnostics in `catalog.ts`, search-first on *"What should I eat now?"*, anti-loop rules, and city-aware Hinglish welcome chip (`Kuch meetha` in Bengaluru/Delhi/Pune; `Kuch teekha` in Chennai/Hyderabad/Mumbai).
  - Deterministic `normalizeSearchInput` in `agent.ts` mapping Hinglish/taste words (`teekha`/`spicy` → `min_spice: 3`, `kam teekha`/`mild` → `max_spice: 2`, `meetha`/`sweet` → `Desserts`, preserving restaurant names like `Sweet Corner 85`).
  - Rebuilt `pickOffers` (plus `controller.ts` fallback dedup) to strip size suffixes, match on the dish's restaurant line, score by written suffix/restaurant/price/rating/ETA, deduplicate per `(restaurant_id, baseDishName)`, and render up to 6 clickable `+ Add` cards (`Conversation.tsx`).
  - Replaced the raw inline live tool table with a friendly animated thinking pill (`LiveThinking`) plus a collapsed `View live steps` drawer, leaving the completed `How Genie helped` trace intact.
- **CI browser fix (`4819ae9`):** Updated `scripts/genie-browser.mjs` selector from `.reply-body > p` to `.reply-body .rich-text p` for `RichText` rendering.
- **Local verification (2026-12-25):** `npm run typecheck` passed, `npm run build:web` passed, `npm test` passed (**11/11 files, 155/155 tests** on local PostgreSQL 18 `:5433`).
- **OpenAI `gpt-4.1-mini` live 40-intent eval (2026-12-25):** **33/40 strict** (**94.3% of the 35 feasible intents**), **40/40 model responses**, **0 provider failures (`429`/timeout)**, **0 constraint violations**, `2.2` mean MCP calls, `3,327 / 2,882 / 6,596 ms` mean/p50/p95 latency, `$0.1657` list-price est. (`400,342` input / `3,481` output tokens across `88` calls). Remaining non-catalogue misses: `#2` (showed 3 safe Jain options and asked which to add) and `#24` (safe zero-match soy-free refusal wording missed grader regex). Added noise-only tool JSON trimming, `(A) VAGUE / (B) BROWSE / (C) ORDER` intent rules, and meal-word stripping in `normalizeSearchInput()`.

### Day 4–5 & conversational Genie updates (2026-12-23 – 2026-12-24)

- **Day 4 (`e872e8f`):** Atomic 2–3 dish `add_to_cart`, multi-turn constraint persistence, bounded MCP timeouts, 15 judge-style MCP scenarios, 91 direct-MCP regressions, CI-gated Render blueprint, Gemini token/cost reporting, and hosted Inspector CLI verification documented in `docs/mcp-inspector.md`.
- **Day 5 (`ac9122d`, `404d326`, `0f26b48`):** Guided signup & profile, refined discovery/menu/bag/checkout flows, live order tracking & history with reorder, `/connect` MCP connection centre (Cursor tested end to end; `/.well-known` JSON 404 for Claude Desktop / `mcp-remote`), composer disabled until snapshot loads.
- **Gemini/OpenAI tool-calling agent (`12df56a`, `21135ee`, `5dee32e` + pre-OpenAI readiness):**
  - Replaced the single-form intent parser on the main path with a real multi-turn tool-calling agent (`apps/server/src/genie/agent.ts`) supporting both Gemini and optional OpenAI (`GENIE_PROVIDER=openai|gemini`, zero-cost standby until `OPENAI_API_KEY` is supplied).
  - Structural safety stays in code: `place_order` excluded from LLM tools, `confirmation_id` stripped server-side, `cancel_order` gated on explicit user intent, `allow_over_budget`/`replace_cart` stripped, browse→add constraint persistence, auto-preview after edits, and zero-double-mutation recovery/fallback to local rules.
  - Added `veg_type` filter on `search_restaurants`, clearer `Food preferences` diet-conflict explanations, `seenIds`/`seenNames` deduplication, review-aware `"Yes do that"` routing, spoken Hinglish/Devanagari/English approvals (`"Haa HAa kar do"`, `"हां हां कर दो"`), per-reply `Listen`/`Stop` & auto speech-out on voice turns, `usual.restaurant_name`, live 5-step chat order progress card, and broader weather/meal context triggers.
  - Broadened `evals/src/genie.ts` refusal check so natural LLM refusals aren't falsely flagged, and added OpenAI token pricing rates to `evals/src/gemini-cost.ts`.

### Frontend release verification

- The integrated React app serves the storefront, menu, bag, Genie workspace, group orders and tracking. Read FRONTEND_INTEGRATION.md for the new contracts.
- Local typecheck and production build passed. 119 automated tests, 87 MCP regressions, 15 frontend scenarios and eight stability scenarios passed. Browser QA covered 360–1440 px. Two-browser group ordering and speech controls passed. Chromium, Chrome and Edge captured the explicit allergy negation on the repeated synthetic audio test. Physical microphones and speakers remain unverified.
- Latest complete evaluation during integration recorded rules 35/40 and Gemini 32/40 with zero detected violations. Cases 5, 15 and 29 lack the requested biryani in the selected city. Cases 20 and 34 lack eligible matching desserts below ₹150. Keep the catalogue, budget and allergy checks intact. Cases 17, 21 and 33 lost provider responses. The scorer counts fallback as a miss even if local handling succeeds.
- The tracked evaluation files identify the checkout at report generation. They were generated while integration was in progress. The final Hinglish total and quantity refinements are covered separately by scripts/frontend-stability.mjs. Deployment state must be checked against the live SHA.

## Completed

### Phase 0: dataset and foundation
- TypeScript monorepo (npm workspaces): `packages/{contracts,db,dataset,commerce}`, `apps/server`, `evals`, `tests`. Express 5, PostgreSQL 18, Drizzle ORM 0.45, Zod 4, MCP TypeScript SDK v2 (`@modelcontextprotocol/server|client|node` 2.x), Vitest 5, TypeScript 7.
- **Official dataset used** (`twiggy_genie_v1/`). The synthetic generator from the original plan was dropped at the user's request once the official files arrived. `DATASET_SOURCE=official` only; missing files or other sources fail loudly (verified).
- Official adapter isolates all source field names; canonical schema; CSV/JSON equivalence check; validation (counts, ids, refs, coordinates, prices, diet/allergen consistency, vocabulary).
- Transactional, idempotent seed (advisory lock, upsert by source id, delist instead of delete, catalogue version hash).
- Verification report: `data/reports/official-verification-report.{md,json}`. Data contract with intent feasibility analysis: `docs/data-contract.md`. `DATASET.md`.

### Day 1: backend
- Auth: signup/login/logout (Argon2id, digest-stored sessions, HttpOnly SameSite cookie, Origin + custom-header CSRF guard), profile edit (bumps policy version, supersedes previews), MCP tokens (create/list/revoke, digest-stored, expiring).
- `POST /api/eval/token`: fresh isolated user per call, returns exactly `{"token":"..."}`, 400 on invalid diet/body, no cookies, `no-store`, rate limited.
- Commerce: search with combined filters (single dish must satisfy all), menu with per-dish eligibility, cart (add/set_quantity/remove/replace/clear, one restaurant per cart, idempotency keys, expected_version), budget rules, ETA (haversine, 20 km/h), opening hours in IST incl. overnight.
- Guardrails in code: diet chain, Jain flag, allergen synonyms and typo mapping, untracked allergies screened by name with warnings, partial edits preserve omitted limits, injected descriptions withheld.
- Checkout: 256-bit single-use confirmation, 5 min, bound to cart version/quote/address/policy version; second confirmation above ₹2,000 or over default budget; one order per confirmation under concurrency.
- Order simulator: persisted lifecycle, worker + catch-up, cancellation in PLACED/ACCEPTED.
- MCP server at `/mcp`: all eight tools, typed input/output schemas, structuredContent + text, typed errors, per-request bearer auth, server instructions.
- REST routes over the same functions.
- CI workflow (`.github/workflows/ci.yml`), docker-compose for Postgres, project-local Postgres script.

## Verification (commands actually run, 2026-12-21, local)

| Command | Result |
|---|---|
| `npm run data:validate` | 0 errors, 2 warnings (fish untracked; spice 0 present). 120 / 3,000 / 6 cities, 40 intents parsed |
| `npm run db:migrate` | applied |
| `npm run db:seed` (twice) | 120 + 3,000 seeded; second run "unchanged, idempotent re-run" |
| `npm run db:verify` | all checks pass; 8 injected descriptions flagged |
| `npm run typecheck` | 0 errors |
| `npm test` | 71/71 passed (unit + integration on real Postgres + MCP over HTTP with the SDK client) |
| `npm run smoke:mcp` | 17/17 checks passed against a running server |
| `npm run eval:regression` | 82/82 direct-MCP scenarios passed, 0 skipped |
| `DATASET_SOURCE=synthetic` / missing dir | fail with explicit errors (no fallback) |

GitHub Actions passed on the deployment branch. Inspector CLI verified locally. GUI, Claude Desktop and Cursor were not tested.
The Render service follows `main` for application deployments. Blueprint changes require manual sync.
`npm audit` returned zero findings after a scoped esbuild override. Drizzle reported no schema changes.

## Day 2 implementation

- [Functional chat](http://localhost:3000), Gemini interpretation and per-user HTTP MCP. PostgreSQL stores the conversation. An explicit new turn authorizes checkout.
- Signup, preferences, live cart, editable quantities, lower-spice swaps, order tracking and cancellation, streamed tool outcomes, memory opt-out and basic Hinglish.
- 92 test cases, 17 smoke checks, production web build and TypeScript. See [Day 2 notes](docs/day2.md).
- Official single-turn evaluations completed. Gemini 33/40, rules-only 35/40. Provider timeouts and impossible matches remain.

## Day 3 on codex/day3

- [Demo and evidence](docs/day3.md). Shared carts with member safety checks, host approval, invitation management, live updates and per-person subtotals. Voice input and output, Hinglish edits, contextual suggestions and mobile layouts.
- Local checks passed with npm run typecheck, npm run build:web, npm test (108 after release fixes), npm run test:day3 (two Chromium browsers) and npm run eval:regression (82). Database migration 0002 applied locally. The pre-release remote MCP smoke passed 17 checks on Day 2 main.
- npm run eval:genie passed 34/40 and the rules-only run passed 35/40. Both had zero detected violations. Case 8 timed out and passed separately.

## Remaining

- Monitor provider usage and timeouts. Keep the local rules available during outages.
- Verify physical microphone and speaker behavior in the intended HTTPS browser. PR #3 merged into main and deployed to Render. The first public two-browser checkout and Hinglish flow passed. The release follow-up adds explicitly authorized Gemini transcription and a second weather source after browser recognition and the current conditions provider proved unreliable.

## Day 1 decisions and evidence

- The HTTP simulation uses `is_open` by default. Strict IST hours remain optional.
- Search defaults to the delivery city. Cross-city orders are allowed with a distance warning and real ETAs (changed 2026-12-22 so organiser tests using D0001 work from any served city).
- Default budget overrides require explicit acknowledgement and an extra checkout confirmation. Request ceilings stay hard.
- MCP Inspector CLI 2.20.0 verified a local D0001 order, denied replay and blocked an unverifiable allergy (behaviour at the time; untracked allergies are now name-screened with warnings). See [Day 1 notes](docs/day1.md).
- The GitHub repository is public. GitHub reports creation at 2026-12-21 05:30:36 UTC. The exact unlock timestamp was not independently verified.
- Local PostgreSQL runs on localhost port 5433. Start with `npm run db:local:start` after reboot.

## 2026-12-22 fixes (not yet committed)

- Cross-city ordering allowed with a distance warning; search defaults to the delivery city; ETAs and request ETA limits use the real distance. Unserved-city profiles get `NO_DELIVERY_ADDRESS` on add.
- Untracked allergies (fish, sesame, mustard, celery, sulphite) and unmapped terms are screened by whole-word dish-name matching. Matches block; other dishes carry a "checked by its name only" warning, and Genie states the caveat. Misspelt allergens map to tracked ones; approximate matches are also kept for name screening.
- Signup/login rate limit is configurable (`AUTH_RATE_PER_MINUTE`, default 20).
- Verified locally: typecheck, 116/116 tests, MCP smoke, 87/87 regression scenarios, rules-only official eval 35/40 with 0 violations (not committed as evidence because the tree was dirty).
## 2026-12-22 premium frontend integration (initial pass)

- v0 homepage ported into apps/web (plain CSS, no Tailwind); old single-file UI replaced by components under `apps/web/src` with one shared state provider.
- Assets merged into `apps/web/public`: 46 dish photos for 3,000 dishes, 16 covers × 2 sizes for 120 restaurants, 8 category thumbnails, mascot as 128/256/512 WebP (from `frontend/public/genie-character.png`).
- New read-only `GET /api/discover`; `usualFor` extracted to `apps/server/src/genie/memory.ts`. No other backend change; MCP tools and `/api/eval/token` untouched.
- Verified locally: typecheck, production build, `npm test` 119/119, `npm run smoke:mcp`, `npm run eval:regression` 87/87, `npm run test:day3` (updated selectors, same assertions), `npm run test:e2e` 15/15, `npm run verify:assets` (3,000 / 120 / 8 resolved in public and dist), screenshots at 1440, 1366, 1280, 1024, 768, 390 and 360 px with no console errors or horizontal overflow.
- Not verified: physical microphone/speaker, live Gemini mode in the new UI (rules mode was used), Render deployment of this branch, original v0 app rendered side by side (compared against its code instead).

- Microphone fix (2026-12-22): browser recognition now has a 4 s start watchdog, interim text and specific error messages; the Gemini fallback is only offered when the server can transcribe (`/api/context` reports `dictation`), and `/api/dictation` returns typed errors. `npm run test:mic` passed in Playwright Chromium, Chrome and Edge with a fake microphone playing a spoken clip (cloud dictation needs GEMINI_API_KEY and no GENIE_MODE=rules). A physical microphone was still not tested.
