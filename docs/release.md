# Release checks and hosting limits

## 23 December 2026 evidence

| Target | Observation |
| --- | --- |
| Public GitHub repository | Created 21 December 2026 at 05:30:36 UTC. The brief's exact unlock time and judging dates were unavailable for comparison. |
| Main | [GitHub CI passed](https://github.com/KkaushikK18/Twiggy-Genie-Order-Food-from-any-AI-assistant-over-MCP/actions/runs/51045776925) for 770af01. Render reported the same commit live in Singapore. |
| Hosted Day 3 | Readiness returned the expected official catalogue on attempt one in 496 ms during a warm check. All 17 MCP smoke checks passed. See the [external Inspector results](mcp-inspector.md) for authentication and checkout. |
| Local Day 4 | Clean npm install, Node 22, PostgreSQL 18, rules mode. Type check, production web build, dataset validation, migrations, seed, DB verification, asset checks and 126 tests passed. MCP smoke passed, judge 15/15 and regression 91/91 with zero skips. |
| Browser | The initial group checkout test timed out before confirmation. The host now waits for matching cart IDs and versions, and Playwright targets Review by name. Two consecutive group and synthetic voice runs passed after the change, plus eight stability checks and 15 frontend checks with no browser errors. |

The Windows run exercised the CI commands locally. The unpublished branch still needs a GitHub Ubuntu run and a hosted check after release. Gemini evaluation results are recorded separately in the [README](../README.md).

## Hosting risks

The [free Render web service](https://render.com/docs/free) can sleep after 15 minutes of inactivity. During the earlier 502 incident, logs show startup at 11:43:12 UTC, migration completion at 11:43:22, seed at 11:43:40, verification at 11:43:52 and listening at 11:44:10. That is 58 seconds before listening. This timing is consistent with a cold start. A warm probe cannot predict first-request latency.

The private free PostgreSQL instance was available and expires **20 January 2027 at 06:55:57 UTC (12:25:57 IST)**. Arrange continued database service before expiry if judging may extend beyond it. Preserve existing data before a replacement. Seeding restores the catalogue only. If the first request must respond immediately after long idle periods, evaluate an always-on plan before judging.

## Release procedure

1. Require a passing GitHub run on the exact proposed commit. CI starts the Render entry point twice against a seeded database. Restarting between judge and smoke/regression gives each suite a fresh process rate limit.
2. Review the existing Render service before merging. It currently deploys on commits to main. Apply the [Blueprint](../render.yaml) to the existing resources during release, checking the [checksPass trigger](https://render.com/docs/blueprint-spec), asset verification and start command. Confirm there are no replacement resources or secret changes. The new entry point runs migration, seed, verification and server sequentially in one Node process. Measure hosted startup again after rollout.
3. Verify the live SHA and run the commands below. Readiness checks the database catalogue version against the local dataset. It retries temporary failures for up to two minutes. A mismatch or redirect fails immediately. Local checks covered 502 recovery, a wrong catalogue, HTTP 404 and a redirect.
4. Smoke and judge create fresh users and simulated orders. Allow a full minute between large suites on the same IP. Repeat [Inspector](mcp-inspector.md) on the released commit. Check the hosted browser and Gemini before declaring the release complete.

```sh
BASE=https://twiggy-genie-f7qw.onrender.com
npm run verify:ready -- "$BASE" &&
npm run smoke:mcp -- "$BASE" &&
sleep 60 &&
npm run eval:judge -- "$BASE" --report=judge-release
```

If readiness fails, check Render logs and database availability before repeating writes. If release checks fail, pause rollout and compare the live SHA, catalogue and deployment logs with the last working version. Confirm database compatibility before rolling back application code.
