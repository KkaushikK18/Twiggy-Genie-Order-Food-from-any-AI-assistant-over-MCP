# Deployed MCP Inspector verification

On 25 December 2026 around 17:23 UTC, MCP Inspector CLI 2.20.0 on Node 22.21.0 exercised **all eight required tools** (plus the zero-match city cuisine diagnostic) over Streamable HTTP at `https://twiggy-genie-f7qw.onrender.com/mcp` against live commit [`0ea5604`](https://github.com/KkaushikK18/Twiggy-Genie-Order-Food-from-any-AI-assistant-over-MCP/commit/0ea5604c6fcb65c65b8c704129fbb43ed6d213c6).

Companion live suites run immediately before this check on the same deployment:
- `npm run verify:ready`: ready on attempt 1 in **368 ms** (`official-ad0f95a48bf7a828`)
- `npm run smoke:mcp`: **17/17 passed**
- `npm run eval:judge`: **15/15 passed**, 0 failed, 0 errors, 0 skipped
- `npm run eval:regression`: **91/91 passed**, 0 failed, 0 errors, 0 skipped

## Availability and authentication

- Unauthenticated `POST /mcp` returned HTTP **401**.
- `GET /.well-known/oauth-authorization-server` returned HTTP **404** with `application/json; charset=utf-8` (so OAuth-probing clients such as Claude Desktop / `mcp-remote` do not receive SPA HTML).
- Two `POST /api/eval/token` requests returned HTTP 200 for isolated evaluator accounts:
  - **A**: Bengaluru, vegetarian, peanut allergy, ₹500 budget.
  - **B**: Chennai, vegetarian, peanut allergy, ₹500 budget.

## Observed Inspector results (25 December 2026, `0ea5604`)

Each row used a fresh CLI invocation. Credentials and generated identifiers are omitted.

| User | Method or tool | Observed result |
| --- | --- | --- |
| A | `tools/list --strict` | Exit 0; 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`), each with input and output schemas. |
| A | `search_restaurants` (`max_price: 350, limit: 2`) | Exit 0; first match `R031` Biryani Express 31, offered `D0769` Rasmalai (Large) at ₹124. |
| B | `search_restaurants` (`cuisine: "Street Food"`) in Chennai | Exit 0; reported `0 open "Street Food" restaurants in Chennai. Open cuisines here: Biryani (5), South Indian (5), Healthy (4), Seafood (4), Chinese (1).` and `Relaxing cuisine would give 264 safe dish(es).` |
| A | `get_menu` (`R031`) | Exit 0; 25 dishes returned. |
| A | `add_to_cart` (`D0769`, qty 1, `max_total: 500`) | Exit 0; 1 cart item. |
| B | `view_cart` | Exit 0; 0 cart items (per-user isolation). |
| A | `place_order` (`cnf_fake`) | Exit 5; `CONFIRMATION_INVALID`. |
| A | `preview_order` | Exit 0; total ₹124 and confirmation ID. |
| B | `place_order` with A's confirmation | Exit 5; `CONFIRMATION_INVALID`. |
| A | `place_order` with valid confirmation (automated simulated checkout) | Exit 0; `PLACED`. |
| A | `track_order` | Exit 0; `PLACED`. |
| A | `cancel_order` (`reason: "Inspector verification"`) | Exit 0; `CANCELLED`. |
| A | `track_order` again | Exit 0; `CANCELLED`. |
| A | `place_order` reusing the confirmation | Exit 5; `CONFIRMATION_USED`. |
| B | `track_order` with A's order ID | Exit 5; `ORDER_NOT_FOUND`. |
| A | `view_cart` | Exit 0; 0 cart items. |

Inspector returned exit 5 and `isError: true` for the four expected tool rejections. Read `structuredContent.error.code` to distinguish them. Strict discovery flagged one harmless portability warning for the nullable `distance_km` type array (`["number","null"]`) in the `search_restaurants` output schema.

*(Earlier baseline: the Day 3 run on 23 December 2026 at `770af01` also exercised all eight tools and passed identically.)*

## Reproduce with the CLI

Create two fresh tokens as above. Save this template outside the repository in a private temporary file, replace the placeholders locally, and delete the file after testing.

```json
{
  "mcpServers": {
    "a": {"type":"http","url":"https://twiggy-genie-f7qw.onrender.com/mcp","headers":{"Authorization":"Bearer <A>"}},
    "b": {"type":"http","url":"https://twiggy-genie-f7qw.onrender.com/mcp","headers":{"Authorization":"Bearer <B>"}}
  }
}
```

Run from the directory containing the temporary file in Bash.

```bash
inspect_twiggy() {
  npx -y @modelcontextprotocol/inspector@2.20.0 --cli --config ./twiggy.json --format json "$@"
}
inspect_twiggy --server a --method tools/list --strict
call_twiggy() {
  inspect_twiggy --server "$1" --method tools/call --tool-name "$2" --tool-args-json "$3"
}
call_twiggy a search_restaurants '{"max_price":350,"limit":2}'
call_twiggy a get_menu '{"restaurant_id":"R031"}'
call_twiggy a add_to_cart '{"dish_id":"D0769","quantity":1,"constraints":{"max_total":500}}'
call_twiggy a view_cart '{}'
call_twiggy b view_cart '{}'
call_twiggy a place_order '{"confirmation_id":"cnf_fake"}'
call_twiggy a preview_order '{}'
```

Use current matching IDs if availability changes. Review the preview and explicitly approve the simulated purchase before continuing. Run the remaining rows individually, replacing placeholders with fresh values. Cancel promptly while cancellation is available.

```bash
call_twiggy b place_order '{"confirmation_id":"<A-preview>"}'
call_twiggy a place_order '{"confirmation_id":"<A-preview>"}'
call_twiggy a track_order '{"order_id":"<A-order>"}'
call_twiggy a cancel_order '{"order_id":"<A-order>","reason":"Inspector test"}'
call_twiggy a track_order '{"order_id":"<A-order>"}'
call_twiggy a place_order '{"confirmation_id":"<A-preview>"}'
call_twiggy b track_order '{"order_id":"<A-order>"}'
call_twiggy a view_cart '{}'
```

This run covers the external client and a simulated checkout. Confirmation expiry, high-value approval and catalogue-wide checks have separate [evaluation coverage](../README.md). Genie and Gemini were outside this run.

## Other MCP clients

See [Connect an MCP client](../README.md#connect-an-mcp-client) or open `/connect` in the web app for verified setup snippets covering **Cursor** (`~/.cursor/mcp.json`), **VS Code** (`.vscode/mcp.json`), **Claude Code** (`claude mcp add --transport http`), **Claude Desktop** (`mcp-remote` with `env.TWIGGY_AUTH` for Windows compatibility), and **curl**.
