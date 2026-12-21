# Genie web agent

## Run locally

Use the [quickstart](../README.md#quickstart) for a fresh database. For an existing Day 1 install run `npm ci`, `npm run db:migrate`, `npm run build:web`, and `npm start`. Supply GEMINI_API_KEY in the ignored root .env for language interpretation. Use GENIE_MODE=rules for local parsing. The key stays in Express. Vite builds the browser at apps/web/dist. Open [localhost:3000](http://localhost:3000).

1. Create a test account in Bengaluru with a vegetarian profile and a ₹1,000 budget.
2. Send “Show me options within 30 minutes”. Choose “The second one”, then “Make it two”. If the price exceeds the budget, review the separate override request.
3. Send “not yet”, then “yes”. No order should appear. Request “preview” and use the confirmation button. A second approval is required over ₹2,000 or over the profile budget.
4. Watch order status in chat or open Recent orders. All purchases and deliveries are simulated.
5. Try “order chicken biryani” with the same profile. Inspect the tool trace and empty cart. Try “Bhai 300 ke andar kuch teekha veg dikhao, moongfali bilkul nahi”.

## How it works

The browser sends a message UUID, thread revision, cart ID and version to POST /api/chat. The server requires a web session and checks the browser write header. Evaluation bearer tokens cannot use the chat endpoints. Each account has one active thread. PostgreSQL stores up to 35 exchanges, 200 recent message IDs, previous offers, pending questions, and the displayed quote. A conditional update claims a 95-second lease. Stale revisions receive HTTP 409 and duplicate IDs return 204. A second tab cannot approve a different revision by replaying a button.

Gemini receives the message, offered dish names, cart names and counts, and the kind of question being answered. It receives no credentials, restaurant descriptions, saved addresses or checkout tokens. Do not enter private information into chat. The server validates structured output, checks numeric instructions and applies deterministic routing. Direct approvals, explicit cart controls and common references bypass model selection. A timeout or malformed result falls back to bounded local parsing. The trace labels fallback. Speech recognition, when supported, uses the browser's speech service and leaves an editable transcript for explicit submission.

The order controller creates a short-lived token for the session owner and connects to the same /mcp route on loopback using the official HTTP client. It limits calls per turn, validates tool results and deletes the temporary token after the turn. It never retries a timed-out order. The web stream exposes tool outcomes and safe preview details. Replies use deterministic text fragments based on returned facts. They are not streamed model reasoning.

Only an explicit assent to an active review can call place_order. Approval secrets are held in memory and bound to the next revision. A restart requires a fresh preview. The commerce service independently checks version, policy, address, quote, expiry and single use. A separate second approval uses the challenge returned by place_order. Answering an alternatives question can only browse.

GET /api/events sends authenticated refresh notifications and heartbeats. Each reconnect refetches account snapshots, with periodic polling as backup. Local notifications and pending secrets assume one process. Memory counts repeated dishes from delivered orders, uses recency for ties and rechecks menu eligibility when requested. Disabling memory excludes earlier orders from future suggestions. It keeps transaction records.

## Evaluation and known gaps

Run `npm run eval:genie` with a seeded DATABASE_URL to test Gemini or append `-- --rules` for the deterministic baseline. The runner starts an isolated loopback server using the normal routes, session identity, actual PostgreSQL, MCP transport and simulator. It creates fresh evaluation users, so use a test database. Calls to Gemini may count against provider quota. No synthetic follow-up approvals are included. Separate integration tests exercise approval, retries, cross-user access, budget overrides, swaps, delivered-order memory and concurrent tabs.

[Initial live run](../evals/results/genie/baseline.md) scored 21/40. A chicken roll from a biryani restaurant matched a chicken biryani query because search combines dish, restaurant and cuisine tokens. The controller now verifies named dish terms and removes generic meal words from model queries. The [second live run](../evals/results/genie/previous.md) scored 31/40. These measurements were taken during development on a working tree based on the Day 1 merge. Later changes to UI reconciliation, Hinglish parsing and clarification handling were covered by local tests. The recorded model counts refer to successful structured responses. Timed-out requests may have incurred unreported usage.

- Cases 5, 15 and 29 could not produce the requested previews. The requested dishes were absent from the eligible catalogue in those cities. The code does not substitute an unrelated dish to force a checkout.
- Cases 20 and 34 had no eligible dessert below the requested price in Mumbai and Hyderabad respectively.
- In the second run, cases 8, 16, 20, 24 and 28 had no successful model response. They count as failed even when fallback returned usable results. Case 20 overlaps the catalogue group.
- The [rules-only run](../evals/results/genie/rules.md) passed 35/40. This mode handles a limited vocabulary. The automated checks cover selected observable constraints, not every possible semantic error or follow-up. Cost is unknown.
- The browser flow was exercised locally at 360, 768 and desktop widths. Refresh during a turn originally exposed an intermediate cart. The final implementation sends a thread-saved notification and refetches while busy. Microphone support and external streaming remain unverified.

### Follow-up checks

Gemini now has a four-second deadline and one three-second retry for transient failures. The [targeted live recheck](../evals/results/genie/timeout-recheck.md) covered only the five previous timeouts. Cases 16, 24 and 28 passed, case 8 timed out and case 20 had no eligible result. The longest turn took 7.48 seconds. This sample does not replace the full evaluation.

Genie checks availability before offering other dishes at a stated price. For example, the Hyderabad catalogue starts at ₹184, so a ₹150 ceiling prompts a budget question. Accepting a suggested alternative opens a list and leaves the cart unchanged.

## Hosting

[Day 2 is live](https://twiggy-genie-f7qw.onrender.com) on the existing free Render service using codex/day2-genie-agent. The build includes the web bundle. The service runs migrations at startup and uses a server-side Gemini key. Account and IP limits apply. Check provider quota and usage separately. Free hosting can sleep between requests.

Public HTTPS checks covered readiness, web assets, signup, secure cookies, streamed Gemini and tool events, selecting the second dish, changing quantity, checking for zero orders before confirmation, placing one simulated order, tracking and cancelling it. An initial client connection timed out. The complete retry passed.

## Full rerun on ea4157b

The [live evaluation](../evals/results/genie/live.md) ran locally with real Gemini calls against all 40 supplied prompts. It passed 33/40, with 38 structured responses and zero detected violations. The 95th percentile dropped from 21.15 to 5.52 seconds. The [rules run](../evals/results/genie/rules.md) passed 35/40.

- Cases 5, 15, 20, 29 and 34 still require unavailable menu items. Separate integration tests cover those conversations, including safe alternatives, preserving quantities and prices, and asking for a revised budget.
- Cases 9 and 12 hit the model deadline. Local parsing met the observable food constraints. Both prompts subsequently passed with Gemini on Render using the original city, diet and allergy settings. These checks do not change the full-run score.
- All 92 tests and all [82 direct MCP scenarios](../evals/results/regression/latest.md) passed. The automated checks cover selected constraints and cannot establish that every conversation will succeed.
