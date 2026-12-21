# STATUS

Last updated: 2026-12-21 (end of Phase 0 + Day 1 backend).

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
- Guardrails in code: diet chain, Jain flag, allergen synonyms, unverifiable allergies blocked, partial edits preserve omitted limits, injected descriptions withheld.
- Checkout: 256-bit single-use confirmation, 5 min, bound to cart version/quote/address/policy version; second confirmation above â‚¹2,000 or over default budget; one order per confirmation under concurrency.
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
The Render service follows `codex/day1-readiness` for application deployments. Blueprint changes require manual sync.
`npm audit` returned zero findings after a scoped esbuild override. Drizzle reported no schema changes.

## Remaining (next: Day 2)
- Genie agent: LLM adapter, deterministic controller (pending actions, approval only on a new explicit turn), MCP client per user, clarifying questions, multi-turn edits, Hinglish.
- Minimal web UI: login/onboarding, chat with streaming + tool trace, live cart, confirmation cards.
- SSE `/api/events` for order and cart updates; preference memory.
- Official intent eval runner (â‰¥25 of 40, target all 40) with success, violations, tool calls, latency, cost; results in README.
- Deployment (persistent Node host + managed Postgres), Inspector evidence.
- Day 3: voice, group orders, time/weather suggestions, premium UI. Day 4: hardening, docs, demo.

## Day 1 decisions and evidence

- The HTTP simulation uses `is_open` by default. Strict IST hours remain optional.
- Search and delivery are city-bound. Other menus are viewable only.
- Default budget overrides require explicit acknowledgement and an extra checkout confirmation. Request ceilings stay hard.
- MCP Inspector CLI 2.20.0 verified a local D0001 order, denied replay and blocked an unverifiable allergy. See [Day 1 notes](docs/day1.md).
- The GitHub repository is public. GitHub reports creation at 2026-12-21 05:30:36 UTC. The exact unlock timestamp was not independently verified.
- Local PostgreSQL runs on localhost port 5433. Start with `npm run db:local:start` after reboot.
