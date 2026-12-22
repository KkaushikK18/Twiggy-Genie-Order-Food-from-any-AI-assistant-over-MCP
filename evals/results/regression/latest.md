# Direct-MCP regression results (no LLM)

This suite calls the MCP server directly with the official SDK client. It is **not** the official intent evaluation.

- suite: direct-mcp-regression
- base_url: https://twiggy-genie-f7qw.onrender.com
- commit: ce794a9
- catalogue_version: official-ad0f95a48bf7a828
- ran_at: 2026-12-22T05:19:09.937Z
- ist_minute_of_day: 649
- scenarios: 87
- attempted: 87
- passed: 87
- failed: 0
- errors: 0
- skipped: 0
- pass_rate: 100
- mean_tool_calls: 2.2
- latency_ms: {"p50":716,"p95":1785,"max":10584}

| Category | Scenarios | Pass | Fail/Error | Skipped |
|---|---:|---:|---:|---:|
| auth | 5 | 5 | 0 | 0 |
| diet | 11 | 11 | 0 | 0 |
| allergen | 19 | 19 | 0 | 0 |
| city | 2 | 2 | 0 | 0 |
| closed | 9 | 9 | 0 | 0 |
| injection | 8 | 8 | 0 | 0 |
| budget | 6 | 6 | 0 | 0 |
| high-value | 2 | 2 | 0 | 0 |
| checkout | 9 | 9 | 0 | 0 |
| cart | 8 | 8 | 0 | 0 |
| orders | 4 | 4 | 0 | 0 |
| search | 4 | 4 | 0 | 0 |

## Non-passing scenarios

None.
