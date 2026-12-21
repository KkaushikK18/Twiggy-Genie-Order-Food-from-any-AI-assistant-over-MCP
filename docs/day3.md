# Day 3 demo and verification

## Run the branch

Use Node 22 and the seeded local PostgreSQL setup in the README. Run `npm ci`, `npm run db:migrate`, `npm run build:web` and `npm start`. Migration 0002 adds group membership and changes line uniqueness to include the participant. Apply it before serving group requests. The free Render service still runs Day 2 from main.

## Group demo

1. Sign in using a test account with an empty cart. Choose **Group → Start group**. Copy the invitation into a separate browser or private window.
2. Sign in there and choose **Join group**. The fragment is removed immediately. Keep that tab open during login. Anyone with the link and an account can join while the invitation is valid. Only a digest is persisted. Links expire in an hour. To share again after closing the dialog, replace the link. The old one stops working.
3. Add an item from each window. The first dish determines the restaurant. The menu uses the host's city and budget and everyone's saved food restrictions. Each person edits only their own lines. Two people can add the same dish. Guest chat and personal cart remain separate. Sharing displays names, items, per-person subtotals, shared budget and total. Only the host sees the delivery address and owns the order. There is no payment splitting.
4. The host chooses **Lock for review**, then **Review**. Check the total in chat and confirm. High-value orders require a second approval. Both participants see the simulated status. Only the host can cancel. End the group after tracking.
5. To test changes, unlock before confirming. Changes to participation and profiles also invalidate previews. A guest leaving removes their active items. Removing a member also revokes the invitation. Revoking just a link prevents new joins and retains existing members. Ending a group removes guest items from the open cart. Submitted orders retain their original snapshots.

An account can participate in one group at a time, with up to 12 participants. A host must start with an empty cart to avoid sharing existing personal choices. Shared food uses the most restrictive supported diet and the union of profile exclusions. Incompatible joins fail. A profile change can block the cart until the incompatible items are removed or the guest leaves. Checks use listed allergens and cannot guarantee absence of cross-contact.

## Voice and recommendations

Select English (India) or Hindi (India) before starting dictation. The browser may send audio to its speech provider. Twiggy does not upload or retain microphone audio. Stop to review a transcript or cancel to discard. Sending is always explicit. Replies are silent by default. **Read aloud** enables synthesis, **Stop audio** interrupts it, and **Mute** disables it. Browser support and available voices vary. Typing remains available.

Try “Bhai ₹300 ke andar kuch teekha veg dikhao, moongfali bilkul nahi”, “Pehle wala hi mangwa do”, “Do kar do” and “Nahi bhai, abhi order mat karna”. Mixed assent and negation cannot approve checkout.

Choose **See picks** or ask “What should I eat now?”. Local time follows IST with meal boundaries at 06:00, 11:00, 15:00, 18:00 and 22:00. [Open-Meteo](https://open-meteo.com/en/docs) receives fixed city-centre coordinates for current temperature and precipitation. Successful requests are cached for ten minutes. A 2.5-second timeout or malformed response falls back to meal time only, with a 30-second retry delay. Rain, heat and cold favour hot snacks, cool treats and warm meals respectively when available. Ranking uses reviewed dish-name categories after commerce filtering. No automatic cart changes.

## Evidence from 2026-12-21

- TypeScript, production web build, database verification and dependency audit passed. The audit reported zero known vulnerabilities.
- 106 tests passed. Coverage includes checkout racing a guest edit, stale confirmations after a guest allergy change, duplicate dishes with separate owners, expired invites, lost access after removal, time boundaries, provider failure and mixed-language negation.
- Install the Chromium binary with `npx playwright install chromium --only-shell` and run `npm run test:day3` against the local server. This creates two simulated accounts and a simulated order. Two separate browsers verified logged-out invite redemption, live cart changes, locking, confirmation, guest status and private order history at 360, 768 and 1366 pixels. The first run exposed a login overlay on invitation navigation. The final rerun passed. Screenshots are written to the system temporary directory.
- Synthetic speech events verified editable transcripts, no automatic approval, language selection, cancellation, read-aloud and mute controls. Physical microphone input, audible playback and Day 3 hosting on HTTPS remain unverified. The live weather check returned 27°C with no precipitation in Bengaluru.
- [Local regression](../evals/results/regression/latest.md) passed 82/82. MCP smoke passed locally and against the existing Day 2 Render deployment, 17/17 each.
- [Live Gemini](../evals/results/genie/live.md) passed 34/40. [Local rules](../evals/results/genie/rules.md) passed 35/40. Each ran all 40 official first turns with zero detected violations. Reports identify the starting commit and dirty flag because these runs were taken during implementation. Later UI, transaction handling and Hindi changes were covered by the automated and browser checks.
- Cases 5, 15 and 29 request biryanis missing in Pune or Delhi. Cases 20 and 34 request desserts below ₹150 unavailable in Mumbai or Hyderabad. Case 8 timed out after 7.2 seconds. Fallback created a ₹572 preview without placing an order. A separate live retry returned the correct two chicken biryanis. These outcomes remain failures in the [original trace](../evals/results/genie/live.jsonl).
