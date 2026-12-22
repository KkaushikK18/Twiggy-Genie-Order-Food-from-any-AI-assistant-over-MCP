# Twiggy Genie • v0 / Lovable component brief

This is the original generation brief. The implementation now lives in apps/web. For current contracts and differences see the integrated frontend release section of FRONTEND_INTEGRATION.md. Preserve guest text as a draft and require an explicit Send after login. The [integration audit](FRONTEND_INTEGRATION.md) is the engineering reference for Day 3. The component names, layouts, visual targets and accessibility requirements below are proposed design specifications. They do not imply new API functionality.

## Deliverable

Build a responsive, production-quality React + TypeScript food-ordering assistant for India. Deliver reusable, Vite-compatible components, styles, typed props and an isolated interactive fixture gallery. Preserve a single-page conversation with account, cart, orders and group overlays. Open on the assistant. Skip marketing pages. Make the primary journey work with keyboard, touch and screen reader.

Generate presentation code only. Use synthetic fixtures passed in through props. Keep fixtures in a separate preview entry. No real requests, external authentication, generated database, provider SDK, payment flow, framework-specific server components or new router. Do not ask for environment files, production data, invitation links or credentials. The application team will bind the existing session, streams and commerce logic. Never infer a successful transaction in a component.

## Visual direction

Make Genie feel like a thoughtful local host. Use a warm ivory canvas (#FAF8F2), dark ink (#192821), deep green primary buttons (#155844), white surfaces, saffron accents (#F5B54A) with dark text and a distinct destructive red (#A32C27). Verify contrast in every state. Use Fraunces sparingly for greetings and DM Sans for dialogue and controls, with a Devanagari-capable system fallback. Keep Lucide icon strokes consistent. Use existing /genie.png on the empty screen when available and reserve its dimensions. Hide the illustration during conversation. Dish data has no image field. Use typography and clear dietary symbols with labels.

- Desktop target 1440px. Use a quiet 240px navigation rail, flexible conversation column and 340px cart. Center the reading area with a maximum width near 760px. Anchor the composer above the safe area. Keep total and review action visible when cart lines scroll.
- Tablet target 900px. Collapse the rail into a drawer. Show cart in a sheet when side-by-side reading would compress the conversation.
- Mobile targets 320–430px. Single column with menu, brand and cart count. Use a compact total bar above the composer, full-height cart and group sheets, and a review surface that can scroll above fixed actions. Test software keyboard, long dish names and ₹1,00,000 amounts. Never cover the latest reply.
- Use 8px spacing increments, 16px body copy, calm 16–20px radii, restrained borders and minimal shadows. Avoid nested cards around every sentence. Format INR with Indian grouping, retain exact server amounts and use tabular numerals for totals and timers. Animate brief state transitions only and honor reduced motion.

## Component map

| Component | Data and actions | Required behavior |
|---|---|---|
| AppShell, SessionGate, ConnectivityBanner | session, sync state, retry, sign in/out | Separate boot, guest, returning user, expired session, retryable outage and reconnecting. Never flash another account’s data |
| NavigationRail, MobileDrawer | user summary, new conversation, orders, group, settings | Show recent orders and status, preserve cart on conversation reset, close on navigation and restore focus |
| AccountDialog, PreferenceForm | signup, login, edit, save, busy, field errors | Signup name, email, password, city, diet, allergens and optional budget. Login email and password. Profile edit excludes credentials. Support clearing budget and allergens. Label approximate delivery location |
| Welcome, PromptCard, ContextChip | starter prompts, meal, weather, usual, memory | Example prompt “Something spicy under ₹300, no peanuts”. Show source credit when weather exists, mark forecast, hide missing weather. Offer “My usual” only when available |
| ConversationFeed, ExchangeView, ActivityDisclosure | history, draft reply, progress, tools, mode | Distinguish user and Genie, preserve line breaks, safe plain text, show useful progress, optional Gemini/local badge and expandable tool timings. Keep older choices read-only |
| OfferList, DishCard | latest options, ordinal selection | Name, venue, price, dietary type, Jain flag, spice, allergens, ETA, warnings and blocked reasons. Preserve server order. Only enable eligible current selections. Empty state offers changed search |
| Composer, VoiceControls | draft, send, locale, audio state, start/stop/cancel, mute | Multiline up to 600 characters, Enter to send, Shift+Enter newline, respect IME composition, disable blank/repeated submissions. Keep draft editable after transcription |
| CartPanel, CartLineEditor, Totals | cart, change quantity, remove, clear, review | Quantity in bounds, pending state per edit, zero means remove through chat. Show budget remaining, fees, tax, totals, ETA, warnings and blocking issues. No review when ineligible |
| ConsentPrompt | specific requested exception, accept/decline | Separate permission to exceed default budget or switch restaurant from placement. Never loosen allergy, diet or hard caps. Explain exactly what will change |
| ReviewPanel, ApprovalActions | public Review, current time, busy, approve, decline, refresh | Masked address, venue, lines, subtotal, tax, delivery fee, total, ETA, reasons and expiry. Display each stage in a single actionable surface |
| OrderList, OrderDetail, StatusTimeline | orders, optional detail, track, cancel | Empty state, timestamped stages, estimate if known, simulation notice, cancelled branch. Only owner can cancel when can_cancel. Confirm destructive intent before dispatch |
| GroupSheet, InvitePanel, MemberList, SharedMenu | group, role, version, menu, membership and item actions | Clearly label shared cart versus personal, host, self, subtotals, expiry, locked state, shared status and current restaurant. Search and show more. Keep sensitive link handling in parent |
| MemoryControl, FeedbackRegion | memory setting, save, issue, retry | Explain repeat-order learning and that disabling does not delete past orders. Roll back failed toggle. Place errors adjacent to controls |

## Interaction contract

Keep these interfaces at the view boundary. Use the real shared types during integration. The following callback names are design suggestions, independent of URLs.

```ts
type VoiceState = 'idle'|'unsupported'|'requesting'|'listening'|'transcribing'|'speaking'|'failed'
type SyncState = 'loading'|'ready'|'refreshing'|'offline'|'expired'|'failed'
type CheckoutState = 'none'|'loading'|'review'|'second'|'expired'|'submitting'|'uncertain'|'placed'
type Actions = {
  send(text:string):void
  selectOffer(exchangeId:string,index:number):void
  setLine(lineId:string,quantity:number):void
  clearCart():void
  requestReview():void
  respondToReview(choice:'approve'|'decline'):void
  track(orderId:string):void
  cancelOrder(orderId:string):void
  setMemory(enabled:boolean):void
  refresh():void
}
```

The parent owns User, Snapshot, OrderRow[], optional Tracking, Group or null, MealContext, invitation handling, speech lifecycle, pending operations and every network side effect. Pass only the fields a component needs. Local UI state can own expanded sections, focus, draft input and menu search. Derive totals, eligibility, roles and review from server projections. Never store approval material in props, DOM attributes, URLs, logs, analytics or local storage.

1. Guest sends a prompt. Open account entry and preserve the draft. Restore only as an editable draft after authentication. Conversation reset retains cart.
2. During a turn show an activity label, then append text to one reply. Avoid fake token animations. Replace with saved history after refresh. Keep scroll position for readers browsing older messages. Provide “Jump to latest”.
3. Map current offer indices 0–2 to “The first one”, “The second one”, “The third one”. Preserve original indices even if a card is disabled. Cart changes use the current revision, cart ID and version. A stale update requires reconciliation.
4. Review uses “preview”. Show “Place order · ₹686” and “Not yet”. Only a user gesture dispatches “yes” or “not yet”. A second review replaces first-stage actions with “Confirm ₹2,058 again” and an explanation. Prevent accidental double taps across the transition. Expiry replaces approval with “Refresh quote”. No approval via countdown, reconnect, transcription, render effect or ambiguous language.
5. Fresh order data drives the receipt. A lost connection during approval shows “Checking your order” and refreshes orders and chat. Never retry approval automatically. HTTP 201 with EXTRA_CONFIRMATION_REQUIRED is pending. Tracking events request fresh data. Never advance delivery with a local animation timer.
6. For shared ordering, present invite acceptance after sign-in. Both roles edit only their own open lines. Host alone manages links, removes guests, ends, locks, unlocks and checks out. Guest can leave. Locked carts disable edits, and a changed version invalidates stale actions. Ordered groups become status views. Never display host address to guests.
7. Support English India and Hindi India dictation, mixed Hindi/English text, editable transcript, stop and cancel. If native recognition fails, ask before cloud transcription and explain audio sharing. Offer typing on denial or timeout. Read aloud is opt-in with a visible stop control. Cancel speech on send or new dictation.

## Accessibility and resilience

Use semantic navigation, main and complementary regions. Name each quantity button with its dish. Provide visible focus and 44px touch targets. Pair color with text or icon. Target WCAG 2.2 AA, including contrast and 200% zoom. Manage dialog focus, Escape, background inertness and focus return. Do not let Enter in an unrelated field approve checkout. Announce complete replies and important status changes politely, never every chunk or countdown second. Announce expiry once. Reserve space for validation. Keep recoverable forms intact. Do not render raw HTML from any response.

## Acceptance gallery and handoff

Provide deterministic controls to switch between these synthetic scenarios. Label preview data visibly in the gallery and keep it out of the integrated build.

| Scenario | Pass condition |
|---|---|
| Guest → sign in → first message | No lost draft or duplicated request. Empty home, skeleton and login failure are independently viewable |
| Hinglish browse → edit | “Do kar do” results in fixture showing 2 × ₹343 = ₹686. Budget ₹1,000 leaves ₹314. Allergy warning and unknown ETA have distinct displays |
| Older choices, no matches, hard cap | Old offers inert, no unsafe substitution, corrective edit available |
| Ordinary checkout | Review → decline leaves cart intact. Fresh review → approve → receipt only after placement |
| Boundary and second approval | ₹2,000 within budget uses ordinary review. ₹2,058 or ₹686 against an acknowledged ₹600 budget needs two distinct approvals. No receipt between stages |
| Expiry, policy edit, concurrent tab, disconnect | Stale review cannot submit. Reconcile after duplicate, 409 or ambiguous placement. No duplicate order |
| Simulated tracking | Render all five delivery stages plus cancellation, late cancellation denial and reconnect |
| Host and guest windows | Create, join, choose, remove, lock, unlock, renew link, revoke, leave, end, ordered state. Test full group, expired link, no results, blocked cart and stale version |
| Mic and audio | Unsupported, denied, native success, consent declined, cloud timeout, cancel, editable Hindi draft, mute and stop. No automatic submission |
| Personalization | Memory off, no history, repeated eligible order, unavailable usual, rain forecast with credit and time-only fallback |
| Responsive and assistive | Keyboard-only checkout, focus return, long names, zoom, narrow screen with open keyboard and reduced motion |

Return component source, tokens, fixture gallery and a short mapping of props to the parent adapter. List any unbound action. No dead buttons, invented endpoints or real customer data. Integration is complete only after the existing app passes the same scenarios against its own backend.
