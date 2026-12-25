# Phase 4 · Deployed MCP Inspector verification

> **Status note (25 December 2026):** The detailed CLI run recorded below is the historical **Day 3 deployment** (`770af01`, 23 December 2026). Since then, `main` (latest pushed commit: `4819ae9`) added:
> - Atomic 2–3 dish `add_to_cart` via `items: [...]`, `veg_type` filtering on `search_restaurants`, and fail-closed `SAFETY_UNKNOWN` / `ALLERGEN_CONFLICT` policy for untracked allergens.
> - Honest zero-match city cuisine diagnostics in `search_restaurants` (reporting when a city has `0` open restaurants for a requested cuisine or when all matching spots are closed, plus the list of open cuisines in that city).
> - `/.well-known/*` returning JSON `404` so OAuth-probing clients (such as Claude Desktop / `mcp-remote`) do not receive SPA HTML.
> - The `/connect` MCP connection centre in the web app (token creation, revocation, live `tools/list` connection check, and copyable configs for all 6 clients).
>
> Re-run the CLI sequence below on your final deployment SHA before submission to refresh the remote verification table.

On 23 December 2026 around 11:45 UTC, MCP Inspector CLI 2.20.0 on Node 22.21.0 exercised **all eight required tools** over Streamable HTTP at `https://twiggy-genie-f7qw.onrender.com/mcp`. Render reported [770af01](https://github.com/KkaushikK18/Twiggy-Genie-Order-Food-from-any-AI-assistant-over-MCP/commit/770af01e970f8c2ebcbea806806c0b00ad4c9b1d) live.

## Availability and authentication

The first GET to `/readyz` returned HTTP 502. A retry took about a minute and returned `ok: true` with catalogue `official-ad0f95a48bf7a828`. The final check also succeeded. Allow time for readiness before connecting. The cause of the initial failure was unconfirmed.

A separate unauthenticated HTTP POST to `/mcp` returned 401. Inspector with an invalid bearer reported `auth_required`. Two POSTs to `/api/eval/token` returned HTTP 200. Both used the [README profile](../README.md#get-a-test-token) for Bengaluru, vegetarian, peanut allergy and ₹500 budget.

## Observed Inspector results

Each row used a fresh CLI invocation. A and B identify the two test users. The sequence below omits credentials and generated identifiers.

| User | Method or tool | Observed result |
| --- | --- | --- |
| A | `tools/list --strict` | Exactly the eight tools below, each with input and output schemas. Exit 0 with warnings. |
| A | `search_restaurants` with max_price 350 and limit 2 | First match R031, Biryani Express 31, offered D0769, Rasmalai (Large). |
| A | `get_menu` R031 | 25 dishes including D0769 |
| A | `add_to_cart` D0769, quantity 1, max_total 500 | One cart line |
| A then B | `view_cart` | A had one line and B had zero |
| A | `place_order` with cnf_fake | CONFIRMATION_INVALID |
| A | `preview_order` | ₹124 total and a confirmation ID |
| B | `place_order` with A's confirmation | CONFIRMATION_INVALID |
| A | `place_order` with the returned confirmation (automated simulated checkout) | PLACED |
| A | `track_order` | PLACED |
| A | `cancel_order` with reason "Inspector test" | CANCELLED |
| A | `track_order` again | CANCELLED |
| A | `place_order` reusing the confirmation | CONFIRMATION_USED |
| B | `track_order` with A's order ID | ORDER_NOT_FOUND |
| A | `view_cart` | Zero lines |

Inspector returned exit 5 and `isError: true` for the four expected tool rejections. Read `structuredContent.error.code` to distinguish them. Strict discovery flagged a portability warning for the nullable `distance_km` type array in the search output. Inspector accepted this legal JSON Schema. Other clients may handle it differently.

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
