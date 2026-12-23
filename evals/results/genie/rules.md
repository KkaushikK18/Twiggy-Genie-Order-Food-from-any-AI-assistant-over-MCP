# Official intent evaluation · rules

- timestamp = 2026-12-23T08:19:56.176Z
- commit = 1b77b04aac0abc767cb624dd7e1e12c4425a93a3
- dirty = false
- version = official-ad0f95a48bf7a828
- mode = rules
- model = null
- attempted = 40
- success = 35
- modelResponses = 0
- providerFailures = 0
- deterministicTurns = 40
- violations = 0
- affected = 0
- meanCalls = 2.325
- meanMs = 191.725
- p50 = 153
- p95 = 404
- inputTokens = 0
- outputTokens = 0
- thinkingTokens = 0
- pricing = null
- priceableResponses = 0
- unpricedProviderTurns = 0
- measuredListPriceUsd = 0
- measuredUsdPerAttempt = 0
- measuredUsdPerSuccess = 0
- actualBillingUsd = 0

List-price estimates count only priceable token usage returned by Gemini. Failed or retried requests without usage, discounts, and actual account charges are outside the estimate.

## Failed cases

- 5 — high-value preview unreachable. Catalogue: No Paneer Biryani in Pune
- 15 — missing preview. Catalogue: No Chicken Biryani in Delhi
- 20 — no results. Catalogue: No eligible vegetarian tree-nut-free dessert below ₹150 in Mumbai
- 29 — missing preview. Catalogue: No Chicken Biryani in Pune
- 34 — no results. Catalogue: No eligible vegetarian tree-nut-free dessert below ₹150 in Hyderabad
