# Official intent evaluation · live

- timestamp = 2026-12-23T08:19:17.366Z
- commit = 1b77b04aac0abc767cb624dd7e1e12c4425a93a3
- dirty = false
- version = official-ad0f95a48bf7a828
- mode = live
- model = gemini-3.1-flash-lite
- attempted = 40
- success = 34
- modelResponses = 39
- providerFailures = 0
- deterministicTurns = 1
- violations = 0
- affected = 0
- meanCalls = 2.325
- meanMs = 1886.575
- p50 = 1140
- p95 = 5086
- inputTokens = 8211
- outputTokens = 1032
- thinkingTokens = 0
- pricing = {"basis":"paid standard text, uncached","currency":"USD","checkedOn":"2026-12-23","source":"https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite","inputPerMillion":0.25,"outputPerMillionIncludingThinking":1.5}
- priceableResponses = 39
- unpricedProviderTurns = 0
- measuredListPriceUsd = 0.00360075
- measuredUsdPerAttempt = 0.00009001875
- measuredUsdPerSuccess = 0.000105904412
- actualBillingUsd = null

List-price estimates count only priceable token usage returned by Gemini. Failed or retried requests without usage, discounts, and actual account charges are outside the estimate.

## Failed cases

- 5 — high-value preview unreachable. Catalogue: No Paneer Biryani in Pune
- 6 — model unavailable
- 15 — missing preview. Catalogue: No Chicken Biryani in Delhi
- 20 — no results. Catalogue: No eligible vegetarian tree-nut-free dessert below ₹150 in Mumbai
- 29 — missing preview. Catalogue: No Chicken Biryani in Pune
- 34 — no results. Catalogue: No eligible vegetarian tree-nut-free dessert below ₹150 in Hyderabad
