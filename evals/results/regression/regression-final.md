# Direct-MCP regression results (no LLM)

This suite calls the MCP server directly with the official SDK client. It is **not** the official intent evaluation.

- suite: direct-mcp-regression
- base_url: https://twiggy-genie-f7qw.onrender.com
- commit: 0ea5604
- runner_dirty: true
- model_cost_usd: 0
- catalogue_version: official-ad0f95a48bf7a828
- ran_at: 2026-12-25T17:20:52.477Z
- ist_minute_of_day: 1370
- scenarios: 91
- attempted: 91
- passed: 91
- failed: 0
- errors: 0
- skipped: 0
- pass_rate: 100
- mean_tool_calls: 2.4
- latency_ms: {"p50":695,"p95":1214,"max":1990}

| Category | Scenarios | Pass | Fail/Error | Skipped |
|---|---:|---:|---:|---:|
| auth | 5 | 5 | 0 | 0 |
| diet | 11 | 11 | 0 | 0 |
| allergen | 20 | 20 | 0 | 0 |
| city | 2 | 2 | 0 | 0 |
| closed | 9 | 9 | 0 | 0 |
| injection | 8 | 8 | 0 | 0 |
| budget | 7 | 7 | 0 | 0 |
| high-value | 3 | 3 | 0 | 0 |
| checkout | 9 | 9 | 0 | 0 |
| cart | 8 | 8 | 0 | 0 |
| orders | 4 | 4 | 0 | 0 |
| search | 5 | 5 | 0 | 0 |

## Non-passing scenarios

None.
