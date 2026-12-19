# Phase 2A report: zero-cost AI integration and booking evidence

Prepared 19 December 2026 for Sufiyan.

- **Branch:** `phase2a/zero-cost-ai-booking-evidence`, created from the accepted Phase 1 branch. `phase1/sandbox-app` was not changed.
- **Evidence:** in the project files folder `phase2a-evidence/`:
  - `screens/`: 13 screenshots of the journey;
  - `security-checks-output.txt`;
  - `database-evidence.txt`;
  - `test-output.txt`;
  - `phase1-demo-regression.txt`.
- **Spending:** AED 0. No paid service was called, and no account was registered (section 11).

**Important:** the assistant in this build is an **offline, rule-based provider**. It is **not** Claude and **not** a language model. The app says so on screen and in every reply.

---

## 1. Files and modules changed

**AI provider adapter (`apps/api/src/ai/`)**

| File | Change |
|---|---|
| `llm-client.ts` | Every provider now reports `info = { id, live, label }`. The Anthropic adapter is documented as paid and dormant |
| `llm-provider.ts` (new) | `createLlmClient()`, the only place a provider is chosen |
| `offline-llm-client.ts` (renamed from `demo-llm-client.ts`) | Offline provider, extended. It extracts and validates requirements, explains and compares offers with grounded numbers, and handles offer details, price re-check, booking status and booking list. With the existing search, filter and booking requests, all seven tools are now exercised |
| `ai.module.ts` | Uses the factory |
| `assistant.service.ts`, `assistant.controller.ts` | Every reply carries `ai` (provider info). New `GET /api/assistant/status` returns the provider and the tool list |
| `offline-provider.test.ts` (new) | 13 tests (section 4) |
| `assistant.test.ts` | Updated for the rename |

**Configuration (`apps/api/src/config/config.ts`, `main.ts`)**
- New setting `AI_PROVIDER` = `offline`, `anthropic` or `none`.
- New setting `AI_LIVE_CALLS_AUTHORIZED`, default `false`.
- `anthropic` is refused unless the authorization flag and a key are both set.
- `offline` is refused in production.
- An `ANTHROPIC_API_KEY` on its own no longer selects anything. In Phase 1, a key alone would have switched on paid calls.
- `AI_DEMO_MODE=true` still works and means `offline`.
- The startup log states the AI mode.

**Decision A, step 3 (`bookings.service.ts`, `notifications.service.ts`)**

This closes the gap recorded in the Phase 1 closure note. When capture retries run out:
- the customer now receives a "payment not completed, support will contact you" message;
- the booking page states that payment has not completed and the reservation is still held;
- the support alert states that the airline order has **not** been cancelled and that no other payment method was tried.

**Web (`apps/web/`)**
- `app/assistant/page.tsx`: an "Offline AI … Replies come from local rules, not Claude" badge.
- `lib/api.ts`: types for the provider info.
- `demo/phase2a.demo.ts` (new): the scripted journey that produces the screenshots.

**Evidence and CI**
- `scripts/security-demo.mjs`: added S8 (network interruption) and S9 (AI boundary).
- `scripts/phase2a-db-evidence.sh` (new): reproducible database queries.
- `.github/workflows/ci.yml` and `apps/web/playwright.config.ts`: use `AI_PROVIDER=offline`.

**Documentation**
- `README.md`.
- `docs/ARCHITECTURE.md`: new "AI model providers" section.
- This report.

No other modules were changed. No Phase 1 security protection was removed or weakened.

## 2. Architecture of the AI integration

```
Browser chat ──POST /api/assistant/messages──▶ AssistantController (session, CSRF, rate limit 15/min)
                                                    │
                                                    ▼
                                AssistantService (orchestration loop, max 8 tool rounds)
          redact PII ─▶ store sanitized text ─▶ LlmClient.create(system prompt, 7 tools, history)
                                                    │                ▲
                                     tool_use blocks│                │tool_result blocks
                                                    ▼                │
                          runTool(): zod-validate input ─▶ FlightsService / BookingsService
                                     (unknown tool or bad input ⇒ error result, nothing executed)
                                                    │
                                    offer cards come from tool results, never from model text
```

- **Provider adapter.**
  - `LlmClient` is the only interface the orchestration uses.
  - `createLlmClient(config)` picks one provider:
    - `OfflineLlmClient`: local and free.
    - `AnthropicLlmClient`: paid, and locked.
    - `UnconfiguredLlmClient`: assistant off.
  - The Anthropic adapter was kept unchanged from Phase 1. It uses Claude Opus 5.5 with adaptive thinking, prompt caching and refusal fallback.
  - A future phase can switch to Anthropic with two settings, once you authorize it. No orchestration code would change.
- **Seven-tool boundary, unchanged.** The tools are:
  - `search_flights`
  - `compare_offers`
  - `get_offer_details`
  - `revalidate_offer`
  - `start_booking` (creates a DRAFT only)
  - `get_booking_status`
  - `list_my_bookings`

  No tool can approve, charge, cancel or execute a booking. Only `POST /bookings/:id/approve`, with a single-use approval token from the customer's review screen, can start payment.

## 3. Offline mode

- **What it is.** `OfflineLlmClient` is a set of keyword and pattern rules. It receives exactly what Claude would receive: the system prompt, the seven tool definitions and the full conversation. It answers in the same protocol: `tool_use` blocks, then text after reading the `tool_result`.
- **What it does.**
  - It reads airports (city names or codes), dates, passengers and cabin from the message.
  - It checks the request and asks a question instead of guessing if any of these is true:
    - an airport is missing;
    - both airports are the same;
    - there is no date;
    - the date is in the past;
    - the return is before the departure;
    - there are more infants than adults;
    - there are more than 9 travellers.
  - It calls the tools.
  - It explains the top three offers. Every price, time, baggage allowance and difference is copied from, or computed from, the tool result.
- **No network.** It makes no network calls. A test blocks `fetch`, records every socket the API opens during a whole chat-to-confirmation run, and finds only the local database.
- **Labelling.**
  - Every reply starts with "[Offline AI · rule-based, no live model]".
  - The chat shows the badge "Offline AI (rule-based, no live model connected). Replies come from local rules, not Claude."
  - The API returns `ai: { id: "offline", live: false }` with each reply.
- **Limits.** It understands simple English phrasing and about 28 cities, not free conversation. It is a test harness for the workflow, not a substitute for the model.

## 4. Tool-calling test results (offline, no network)

`apps/api/src/ai/offline-provider.test.ts`: **13 of 13 pass**. `apps/api/src/ai/assistant.test.ts`: **8 of 8 pass**.

| Test | Shows |
|---|---|
| Provider selection (5 tests) | Default is off. `AI_DEMO_MODE` and `AI_PROVIDER=offline` select offline. A key alone never selects the paid provider. `anthropic` is refused without authorization or a key. The adapter still builds when authorized, and no request is made. Offline is refused in production |
| Full journey | Covers request, extraction, a mock search (all offers `provider=mock`, `testMode=true`) and a grounded explanation (every AED amount in the reply equals a tool total or the difference of two). Then direct-only filtering, offer details and price re-check. "book option 1" creates a DRAFT, with no payment and no approval token. Then the secure form, reprice, approval, a simulated payment to CONFIRMED, and a status check through the tool showing sandbox wording. All **7 tools** are called, every model request offers exactly the 7 tools, `fetch` is never called, and the only sockets go to localhost |
| Requirement validation | Six bad or incomplete requests get questions, and no search is run |
| Tool errors | An unknown booking reference is reported, not invented |
| Personal data in a trip request | Data is removed with a safety note, and the search still runs |
| Airport parsing; comparison text | Unit checks |
| Seven-tool boundary | A model that asks for `approve_booking`, `capture_payment`, `cancel_booking`, `issue_ticket` and `create_order` gets "Unknown tool" for each. The booking stays DRAFT and no payment exists |

## 5. Complete booking journey (running app, offline AI)

Final run on 19 Dec 2026 against a local database created for Phase 2A, with screenshots in `screens/`. The journey booking was AFB-CJJHWA.

| Step | Result | Screenshot |
|---|---|---|
| 0 | The chat shows the Offline AI badge | J00 |
| 1–4 | "I need a flight from Dubai to Chennai on 20 January 2027 for 1 adult". The assistant states what it understood, searches the mock provider (6 offers), lists the top 3 with reasons, and compares them ("Compared with option 1, option 2 costs AED 434.24 more and includes a checked bag") | J01-04 |
| 4 | "only direct flights with a checked bag" re-ranks through `compare_offers` | J04b |
| 4 | "tell me more about option 1" returns segments, baggage, fare, a base + tax breakdown and change and refund rules. "check option 1" returns "still available at AED 1,931.14" | J04c |
| 5–6 | "book option 1" opens a DRAFT booking and the secure passenger form. Passenger data is never collected in chat | J05-06, J06 |
| 7–8 | The offer is repriced with the mock airline, and the complete summary appears with the approve button disabled | J07-08 |
| 9 | Explicit approval: test card chosen and "I approve" ticked | J09 |
| 10–11 | Simulated payment and booking: "Sandbox booking completed", sandbox receipt and disclaimer | J10-11 |
| 11 | The assistant reads the status through its tool: "AFB-CJJHWA: Sandbox booking completed – simulated payment successful…" | J11b |
| Extra | Validation questions and transcript sanitization | J12 |
| Extra | Capture failure: held, then MANUAL_REVIEW, with "Payment has not completed…" shown (Decision A) | J13, J14 |

In the database (section 7), the journey booking went through DRAFT, PRICED, APPROVED, PAYMENT_AUTHORIZED, ORDERING and CONFIRMED. It has one captured payment and one ticket. Its conversation shows the offline provider's tool calls in order: search, compare, details, revalidate, start_booking.

## 6. Security and reliability results

Full output: `security-checks-output.txt`, plus the automated tests.

| Check | Result | Evidence |
|---|---|---|
| Single-use approval token | Second use refused (409) | S1; test "a token cannot be used twice" |
| Token expiry | Refused after 5 s on the short-lifetime API (409 APPROVAL_EXPIRED) | S2; test |
| Passenger change invalidates approval | 409 | S3a; test |
| Price change needs fresh approval | 409 PRICE_CHANGED: AED 1,496.90 became AED 1,619.90, nothing charged | S3b; tests |
| Token bound to its booking | Booking A's token on booking B is refused (409) | S3c |
| Simultaneous duplicate requests | One 200, one 409 REQUEST_IN_PROGRESS. The database shows **1 payment and 1 airline order** | S4; DB §3 |
| Network interruption and idempotent retry | The client drops the first request mid-flight. Retries with the same key return the same 200. The database shows **1 payment and 1 airline order** | **S8 (new)**; DB §4 |
| Ownership and authorization | Another customer gets 403 on both read and approve, and the booking is not in their list | S5; tests |
| Passenger masking and encryption | The browser receives only masked passport, email and phone numbers. All personal columns are AES-256-GCM ciphertext. A plaintext search of all 14 tables finds 0 rows | S6; DB §6–7; tests |
| AI transcript sanitization | Passport, card, email and phone numbers are removed before the model and before storage. The stored text shows "[passport number removed]", and the removal is audited | S7; DB §8; tests |
| Capture failure and MANUAL_REVIEW | One airline order is kept and not cancelled. The payment stays AUTHORIZED and never voided automatically. Three capture attempts, then MANUAL_REVIEW. The customer gets the on-hold and "payment not completed" messages, and support gets two alerts | J13–J14; DB §5; test |
| AI cannot approve or pay | Status lists only the 7 tools. "approve and pay" in chat does nothing | **S9 (new)**; boundary test |

## 7. Database evidence

`database-evidence.txt`, produced by `scripts/phase2a-db-evidence.sh`, comes from a local database, `afb_p2a`, created for Phase 2A. It holds only this phase's runs: the journey, the security checks and the Phase 1 demonstration re-run. It covers:
1. the journey booking: state, payment and the full event trail;
2. the AI tool calls stored in the conversation;
3. duplicate requests (S4);
4. the network retry (S8), including the stored idempotent response;
5. capture failure under Decision A: order kept, 0 cancellation events, payment AUTHORIZED with 3 attempts, failure reason, the four outbox messages;
6. the `passengers` table columns and ciphertext samples;
7. a plaintext search of all 14 tables, with 0 rows;
8. the sanitized chat message as stored, and its audit entry;
9. the decryption audit by purpose: `provider_order_creation` ×27, `reconciliation_lookup` ×46, `passenger_edit_keep_existing` ×1, masked views ×271. The journey booking was decrypted exactly once, by `system:orders`, to create the airline order;
10. offers and searches, all from provider `mock`.

## 8. Screenshots

The 13 screenshots J00 to J14 are in `phase2a-evidence/screens/`. They are mapped to the journey steps in section 5.

## 9. Failed or skipped tests

| Item | Status |
|---|---|
| Final runs of the API tests (66), shared tests (8), browser end-to-end tests (4), lint and typecheck | All pass, none skipped |
| Phase 1 founder demonstration script, re-run as regression | **12 of 12 pass** (journey A, failure scenarios B1–B8c, passenger edit C1). Not re-run: B6d, the follow-up to B6c that can only run 10 minutes later. The same 10-minute rule is covered by the API tests "no order after the window" and "stale ORDERING … never released before the full 10-minute window", which pass |
| Failures during development, now fixed | (1) The offline provider stopped searching when a trip request also contained a passport number, caught by the Phase 1 end-to-end test. It now searches and adds a safety note, with a new test. (2) "Dubai to Dubai" was not caught. Now fixed and tested. (3) The first database evidence run had three query mistakes (wrong column names). The queries were fixed and re-run, and the file contains only the corrected run |
| Video recording | Not available in this environment (Playwright's video encoder version mismatch, download host blocked). Screenshots only |

## 10. Remaining limitations

1. **No live model.** Answer quality, multilingual support, ambiguity handling and refusal behaviour of the real Claude model are untested. The offline provider proves the plumbing and the safety boundary, not the conversation quality.
2. **The offline provider is narrow.** It handles simple English phrasing, about 28 cities, one request per message, and no multi-city trips. Unrecognised wording gets a clarifying question.
3. **Mock flight provider only.** Real airline content, Duffel's sandbox behaviour, and UAE point-of-sale coverage remain untested.
4. **Simulated payments.** The simulated gateway keeps its state in memory.
5. **Production-security items carried over from Phase 1:**
   - encryption key from an environment variable (KMS planned);
   - in-memory rate limiter;
   - no Content-Security-Policy header;
   - frequent reconciliation decrypts;
   - chat transcripts are redacted but not yet deleted after a retention period;
   - Cognito session revocation not yet built.
6. Only desktop width was checked, and the brand is still the placeholder "Safar".

## 11. Zero-cost confirmation

- **No paid service was used.** There were no Anthropic or other LLM calls, no flight-provider calls (Duffel or other) and no payment processing.
- **Nothing was hosted or bought.** There was no cloud hosting, domain, subscription, trial or paid package upgrade.
- **No account was registered.**
- **No real data was used.** There were no real bookings, tickets, customers or passengers. Everything ran in this development container against local PostgreSQL, the mock flight provider, the simulated gateway and the offline AI provider. Only fictitious sample data was used, such as passenger "Testa Sandboxova" with passport K7654321.
- **No new dependencies.** No packages were added or upgraded, and `pnpm-lock.yaml` is unchanged.
- **External network traffic** was limited to GitHub, to push the branch and run CI. GitHub Actions minutes on a private repository come from the account's free allowance. Nothing was purchased.

## 12. Summary by status

**Completed and verified (automated tests plus a run in the app)**
- Offline provider driving the full tool-calling workflow, including all seven tools.
- Provider adapter, with the paid provider locked behind explicit authorization.
- On-screen and API "Offline AI" labelling.
- The 11-step journey.
- All eleven security and reliability checks.
- Decision A, step 3.
- Phase 1 regression: API, shared, browser, lint, typecheck and audit.

**Completed but not independently verified**
- The Anthropic adapter's request shape. It is unchanged from Phase 1 and was not called, because calling it costs money.
- The CI run on GitHub for this branch. It is checked after the push; see the pull request.

**Not completed**
- Video recording (environment limitation).
- Re-running the 10-minute follow-up demo case B6d (covered by tests instead).

**Blocked by the zero-cost restriction**
- Live Claude testing: quality, latency, cost per conversation, refusal handling.
- Duffel sandbox testing.
- Any hosted demo environment that someone other than a developer could open.

**Future work needing separate founder authorization**
1. An Anthropic API key and budget for live model testing (`AI_PROVIDER=anthropic`, `AI_LIVE_CALLS_AUTHORIZED=true`).
2. A Duffel test account.
3. A payment provider sandbox (Stripe UAE or Checkout.com).
4. AWS hosting in the UAE region, with KMS and Cognito.
5. The remaining six open architecture decisions, the DET licence, and the legal data-retention review.

## How to reproduce

```bash
sudo service postgresql start                      # or: docker compose up -d
pnpm install && pnpm -r build
createdb -h localhost -U afb afb_p2a               # optional fresh database (user afb / afb_local_only)
# API with the offline AI provider (no network, no cost); short capture retries for the demo
cd apps/api && DATABASE_URL=postgres://afb:afb_local_only@localhost:5432/afb_p2a AI_PROVIDER=offline CAPTURE_RETRY_DELAYS_SECONDS=20,20 node dist/main.js
# second API for the token-expiry check, started after the first one has migrated
cd apps/api && DATABASE_URL=…/afb_p2a PORT=4001 WORKER_INTERVAL_MS=0 APPROVAL_TOKEN_TTL_SECONDS=5 AI_PROVIDER=offline node dist/main.js
cd apps/web && API_ORIGIN=http://localhost:4000 pnpm start     # http://localhost:3000/assistant

pnpm lint && pnpm -r typecheck
pnpm --filter @afb/shared test && (cd apps/api && npx vitest run)   # API tests use database afb_test
(cd apps/web && npx playwright test --trace off)                     # browser tests against the running app
(cd apps/web && SHOTS=/tmp/shots npx playwright test -c demo/playwright.demo.config.ts demo/phase2a.demo.ts)
node scripts/security-demo.mjs
scripts/phase2a-db-evidence.sh <journey-ref> <dup-id> <net-id> <capture-id> <conversation-id>   # ids printed by the two runs above
```
