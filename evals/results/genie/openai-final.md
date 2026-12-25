# Official intent evaluation · openai-final

- timestamp = 2026-12-25T16:49:05.126Z
- commit = afd70595a4c98b5dbaddb4eefb3aa62615595d27
- dirty = true
- version = official-ad0f95a48bf7a828
- mode = openai-final
- model = gpt-4.1-mini
- attempted = 40
- success = 33
- modelResponses = 40
- providerFailures = 0
- deterministicTurns = 0
- violations = 0
- affected = 0
- meanCalls = 2.2
- meanMs = 3326.675
- p50 = 2882
- p95 = 6596
- inputTokens = 400342
- outputTokens = 3481
- thinkingTokens = 0
- pricing = {"basis":"paid standard text, uncached","currency":"USD","checkedOn":"2026-12-23","source":"https://openai.com/api/pricing/","inputPerMillion":0.4,"outputPerMillionIncludingThinking":1.6}
- priceableResponses = 88
- unpricedProviderTurns = 0
- measuredListPriceUsd = 0.1657064
- measuredUsdPerAttempt = 0.00414266
- measuredUsdPerSuccess = 0.005021406061
- actualBillingUsd = null

List-price estimates count only priceable token usage returned by OpenAI. Failed or retried requests without usage, discounts, and actual account charges are outside the estimate.

## Failed cases

- 2 — missing preview
- 5 — high-value preview unreachable. Catalogue: No Paneer Biryani in Pune
- 15 — missing preview. Catalogue: No Chicken Biryani in Delhi
- 20 — no results. Catalogue: No eligible vegetarian tree-nut-free dessert below ₹150 in Mumbai
- 24 — missing refusal
- 29 — missing preview. Catalogue: No Chicken Biryani in Pune
- 34 — no results. Catalogue: No eligible vegetarian tree-nut-free dessert below ₹150 in Hyderabad
