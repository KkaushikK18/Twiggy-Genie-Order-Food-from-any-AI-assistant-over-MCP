# Direct-MCP regression results (no LLM)

This suite calls the MCP server directly with the official SDK client. It is **not** the official intent evaluation.

- suite: judge-style-mcp
- base_url: https://twiggy-genie-f7qw.onrender.com
- commit: 0ea5604
- runner_dirty: true
- model_cost_usd: 0
- catalogue_version: official-ad0f95a48bf7a828
- ran_at: 2026-12-25T17:20:14.703Z
- ist_minute_of_day: 1370
- scenarios: 15
- attempted: 15
- passed: 15
- failed: 0
- errors: 0
- skipped: 0
- pass_rate: 100
- mean_tool_calls: 10.9
- latency_ms: {"p50":1095,"p95":17244,"max":17244}

| Category | Scenarios | Pass | Fail/Error | Skipped |
|---|---:|---:|---:|---:|
| auth | 2 | 2 | 0 | 0 |
| search | 1 | 1 | 0 | 0 |
| diet | 1 | 1 | 0 | 0 |
| allergen | 3 | 3 | 0 | 0 |
| budget | 1 | 1 | 0 | 0 |
| closed | 1 | 1 | 0 | 0 |
| injection | 1 | 1 | 0 | 0 |
| checkout | 3 | 3 | 0 | 0 |
| high-value | 1 | 1 | 0 | 0 |
| catalogue | 1 | 1 | 0 | 0 |

## Non-passing scenarios

None.
