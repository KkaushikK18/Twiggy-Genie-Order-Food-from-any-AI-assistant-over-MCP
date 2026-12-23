# Direct-MCP regression results (no LLM)

This suite calls the MCP server directly with the official SDK client. It is **not** the official intent evaluation.

- suite: judge-style-mcp
- base_url: https://twiggy-genie-f7qw.onrender.com
- commit: 770af01
- catalogue_version: official-ad0f95a48bf7a828
- ran_at: 2026-12-23T06:52:38.441Z
- ist_minute_of_day: 742
- scenarios: 15
- attempted: 15
- passed: 13
- failed: 2
- errors: 0
- skipped: 0
- pass_rate: 86.7
- mean_tool_calls: 10.8
- latency_ms: {"p50":1090,"p95":18451,"max":18451}

| Category | Scenarios | Pass | Fail/Error | Skipped |
|---|---:|---:|---:|---:|
| auth | 2 | 2 | 0 | 0 |
| search | 1 | 1 | 0 | 0 |
| diet | 1 | 1 | 0 | 0 |
| allergen | 3 | 1 | 2 | 0 |
| budget | 1 | 1 | 0 | 0 |
| closed | 1 | 1 | 0 | 0 |
| injection | 1 | 1 | 0 | 0 |
| checkout | 3 | 3 | 0 | 0 |
| high-value | 1 | 1 | 0 | 0 |
| catalogue | 1 | 1 | 0 | 0 |

## Non-passing scenarios

- `allergen-unknown-term-blocks` **fail**: unverifiable allergen should be denied but succeeded
- `allergen-uncertain-write-preserves-cart` **fail**: unverifiable request should be denied but succeeded
