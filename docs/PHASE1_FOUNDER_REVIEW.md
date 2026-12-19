# Phase 1 founder demonstration and technical review

Prepared 16 December 2026 for Sufiyan. Everything below was run on the local sandbox build: the API, the website, and PostgreSQL on one machine. All airlines, passengers, cards and emails are fictitious. Phase 2 has not started.

Evidence is in the project files folder `phase1-demo/`:
- `screens/`: 26 screenshots of the running app, named by the step letters below.
- `security-checks-output.txt`: the raw output of the security checks.
- `test-output.txt`: the raw output of every automated test run.

Video recording does not work in this build environment, because the Playwright video encoder is the wrong version and its download host is blocked. Every demonstration below is therefore a scripted browser run with a screenshot at each step. You can replay the same script yourself with one command (section 4.3).

---

## 1. Complete application demonstration

Script: `apps/web/demo/founder.demo.ts`, test A. It passes.

| Step | What you see | Screenshot |
|---|---|---|
| Home | The TEST MODE banner, the assistant entry point and the search form | A01 |
| Flight request in chat | The customer types "Dubai to Chennai on 20 January 2027, 1 adult" and the assistant returns 6 sandbox options as flight cards | A02 |
| Refining in chat | The customer types "only direct flights with a checked bag" and gets 2 matching options | A03 |
| Direct search | The results page for DXB to MAA | A04 |
| Filtering and comparison | Direct only plus sort by price leaves 3 options. Three are ticked for a side-by-side table of price, times, stops, bags, refund and change rules | A05 |
| Passenger entry | Submitting empty fields shows validation errors; the form is then filled with the sample test passenger | A06, A07 |
| Review | The page shows the itinerary, fare rules, masked passport and email, and the price breakdown. The pay button stays disabled until the approval box is ticked | A08 |
| Explicit approval | The customer ticks "I confirm … and I approve a charge of AED X" and the button becomes active | A09 |
| E-ticket | "You're booked": airline reference (PNR), ticket number, amount paid, print/PDF | A10 |
| Booking history | The My bookings list | A11 |
| Booking details | The detail page with itinerary, masked passengers, payment status and a timestamped history | A12 |

The AI chat ran on the offline demo assistant, which is clearly labelled in every reply. It calls the same tools as the real Claude assistant. The real Claude connection is built and tested with a scripted model, but it has not been run live, because that needs an API key and spend approval.

## 2. Failure scenario demonstrations

Each failure was triggered with the sandbox scenario switch. That switch returns 404 in production.

| # | Scenario | What the customer sees | Money | Screenshot |
|---|---|---|---|---|
| B1 | Price changes before booking | "The airline changed the price just before payment. Nothing was charged." The new total is shown and approval is needed again. Approving again confirms at the new price | Not charged until re-approved | B1, B1b |
| B2 | Flight becomes unavailable | "This flight is no longer available at this fare. Nothing was charged." The booking expires | Nothing taken | B2 |
| B3 | Card declined, then retry | "The card was declined. You have not been charged." The customer picks another card, approves again, and the booking is confirmed | Declined, then one capture | B3, B3b |
| B4 | Airline rejects the order | The status shows "Not booked" | Hold voided | B4 |
| B5 | Payment gateway timeout | The customer sees nothing unusual. The system looks up the payment instead of retrying it, and the booking is confirmed | Exactly one payment | B5 |
| B6 | Order response lost, order exists | The status shows "Checking with airline" with a "do not book again" message. Within about 35 seconds, reconciliation finds the order and the booking becomes confirmed | Captured only after the order is found | B6, B6b |
| B6c/d | Order response lost, no order exists | The status stays "Checking with airline" for the full 10-minute airline window. Then the hold is released and the booking is marked not booked | Hold voided after 10 minutes | B6c, B6d |
| B7 | Ticket issued late | "Ticket being issued", then confirmed with a ticket once the airline issues it | Captured once | B7, B7b |
| B8 | Capture fails after the airline confirms | "Our support team is reviewing this booking". The booking is never shown as confirmed | Authorized, not captured; flagged for support | B8 |

Two notes on what is shown:
- In B1, the price rises twice (AED 1,496.90 to 1,742.90). This happens because the demo switch reprices on every check while it is on, so it is a quirk of the demo. A real airline reprices once. The integration test shows a single +AED 123 change.
- Reconciliation picks up a booking once it has been idle for 30 seconds, so B6 and B7 resolve in about 35 to 45 seconds. That delay is deliberate: it keeps the background job from racing a request that is still running.

## 3. Security verification

Script: `scripts/security-demo.mjs`, plus database queries. The full output is in `security-checks-output.txt`.

| Check | Result |
|---|---|
| Token is single-use | The first approve confirms. The same token used again is refused (409). After a declined card, re-using the same token gives `APPROVAL_USED` |
| Token expires | On an API started with a 5-second token lifetime, after 7 seconds the approve is refused with `APPROVAL_EXPIRED`. The production setting is 10 minutes |
| Token invalidated when passengers change | Passengers edited after the summary, then approve: refused (409) |
| Token invalidated when the price changes | The airline reprices before payment: refused with `PRICE_CHANGED` (1,496.90 to 1,619.90), nothing charged |
| Token invalidated for another flight or booking | Booking A's token used on booking B: `APPROVAL_INVALID` |
| Duplicate bookings prevented | Two identical approve requests at the same instant: one books, the other gets `REQUEST_IN_PROGRESS`. A browser retry gets the original result. The database holds exactly 1 payment, CAPTURED |
| Masking | The owner's browser receives `K•••••21`, `t••••@example.com` and `+•••••••••002`. The full passport number appears nowhere in the response |
| Encryption | Names, date of birth, gender, email, phone and passport are stored only as `v1.local-1.…` ciphertext. A search of every table for the passport number finds nothing |
| Every decryption is audited | Each decryption is logged with its purpose: order creation, reconciliation lookup, or customer review |
| Ownership | Another customer gets 403 on read and on approve, and the booking does not appear in their list |
| Sensitive data never reaches the AI | A chat message with passport, card, email and phone details is stored and sent to the model as `[passport number removed] … [card number removed] …` |
| Demo mode refused in production | Starting the API with `NODE_ENV=production AI_DEMO_MODE=true` fails with "The demo assistant cannot be used in production" and exit code 1. The same production settings without the flag start normally, and there dev sign-in is refused and the scenario switch returns 404 |

## 4. Technical review

### 4.1 Folder structure
```
.github/workflows/ci.yml        CI: typecheck, unit, integration, build, browser tests
apps/api/                       NestJS API (modular monolith)
  src/ai/                       Claude client, offline demo client, tools, system prompt
  src/auth/                     dev sign-in (sandbox) and Cognito verification (production)
  src/bookings/                 state machine, approval tokens, approve flow, reconciliation
  src/flights/                  provider interface, mock provider, Duffel test adapter
  src/payments/                 gateway interface, simulated gateway
  src/passengers/               validation, encryption, masking, retention purge
  src/notifications/ jobs/      email outbox, background worker
  src/common/ crypto/ audit/    errors, idempotency, redaction, field cipher, audit log
  src/database/migrations/      SQL schema
apps/web/                       Next.js customer website
  app/                          pages: home, sign-in, assistant, search, book/[id], bookings, bookings/[id], support
  components/ lib/              UI components, API client, formatting
  e2e/                          browser tests;  demo/  founder demonstration script
packages/shared/                money, trip, offer, passenger and booking types shared by API and web
scripts/security-demo.mjs       security verification script
docs/                           architecture, services, Duffel notes, plan, Phase 1 report, this review
```

### 4.2 Running the application
Requirements: Node 22, pnpm 10, and Docker (or a local PostgreSQL 16).
```
docker compose up -d                                  # PostgreSQL with local-only credentials
pnpm install
pnpm --filter @afb/shared build
cd apps/api && AI_DEMO_MODE=true pnpm dev             # API on :4000, migrates automatically
cd apps/web && pnpm dev                               # website on http://localhost:3000
```
Sign in with any test email. To use the real Claude assistant instead of the demo one, set `ANTHROPIC_API_KEY`. That needs your approval, because it costs money.

### 4.3 Test commands and actual output (16 Dec 2026)
```
pnpm typecheck                                   → api, shared, web: no errors
pnpm --filter @afb/shared test                   → Tests 8 passed (8)
pnpm --filter @afb/api test                      → Tests 45 passed (45)
pnpm --filter @afb/web e2e                       → 4 passed
npx playwright test -c demo/playwright.demo.config.ts (in apps/web) → founder demo, all steps pass
node scripts/security-demo.mjs                   → output in security-checks-output.txt
pnpm audit --prod                                → No known vulnerabilities found
GitHub Actions CI on the PR                      → green
```
The full output, including each test name, is in `test-output.txt`. The 45 API tests include one new regression test added during this review (see 4.4).

### 4.4 Defect found and fixed during this review
- **Early payment release after a crash.** If the server crashed while placing an order and the booking sat in "ordering" for 2 minutes, reconciliation could release the payment hold straight away when it did not find the order yet. The approved design says to wait the full 10-minute airline window first, because the airline may still be creating the order. That is now fixed. A regression test fails on the old code and passes on the new code. The fix is in the PR.

### 4.5 Known bugs and limitations
1. Mock flight arrival times ignore time zones (see plan 5.1). Duffel times are local and correct.
2. After the review step, "Edit" passengers opens an empty form. Sensitive values are never sent back to the browser, so everything must be retyped (plan 5.2).
3. A booking whose capture failed (B8) only shows "Support is reviewing". The customer is not told whether a seat is held, and there is no support screen yet (plan 5.4).
4. Reconciliation waits until a booking has been idle for 30 seconds, so "checking" states take about 35 to 45 seconds to clear.
5. The demo scenario switch applies to every booking in the sandbox, which is why B1 shows a double price rise.
6. "Edit" during review and retyping are clunky on mobile. The UI was checked at desktop width only.
7. The simulated payment gateway keeps its authorizations in memory. During this review I restarted the API while one booking was in "checking". When its 10-minute window ended, the gateway no longer knew the hold and could not void it, so the booking went to "Support is reviewing" instead of claiming the money was released. That is the safe outcome, and a real gateway keeps its own records. The clean run in B6c/B6d was recorded without a restart.
8. Live Claude and live Duffel test mode have not been exercised: there is no key and no account.
9. Cosmetic: some status messages run two sentences together without a full stop (visible in B6d).
10. "Safar" is a placeholder brand.

### 4.6 Security concerns still outstanding (none are critical for the sandbox)
- **Chat transcripts are never deleted.** They are redacted, but they can still hold names and travel dates. This should be added to the retention plan (5.5).
- **No Content-Security-Policy header yet.** The other security headers are set.
- **Too much decryption during reconciliation.** It decrypts passenger surnames on every 5-second check of a "checking" booking (163 audited reconciliation decryptions in this session). It needs back-off (5.4).
- **The encryption key comes from an environment variable.** Production is planned to use AWS KMS with envelope keys, as documented.
- **The rate limiter is in-memory, per process.** It must move to a shared store before running more than one server.
- **No session revocation list.** Sessions are 8-hour JWT cookies. Cognito handles revocation in production.
- **The sandbox scenario switch has no admin role.** Any signed-in sandbox user can use it. It is not mounted in production.

### 4.7 External accounts, paid services and live transactions
- No external accounts were registered: no Duffel, Stripe, AWS or Anthropic API accounts.
- No paid services were used and nothing was purchased.
- No live bookings, payments or tickets were made. Every booking used the mock provider and the simulated gateway.
- No real passenger data was used. The only external service used was GitHub, for your repository and its free CI.

## 5. Implementation plan for the remaining Phase 1 issues
These are estimates. Nothing here has started, and they need your go-ahead.

1. **Time zones (about 1 day).** Add an airport time-zone table: IATA code to IANA zone, from a public-domain dataset whose licence will be checked first. Store the UTC offset on each segment, compute durations and "+1 day" from real instants, and show local times labelled with the airport. Make the mock provider produce realistic local times. Add tests for crossing a date line and for daylight saving.
2. **Passenger editing (about 1 day).** Pre-fill the edit form with the fields that are safe to show: title, names, date of birth and gender. Show sensitive fields as masked with "keep current value". The API keeps the existing encrypted value unless a new one is typed. Editing still invalidates the approval token. Add tests that no plaintext is returned.
3. **ESLint and CI (about half a day).** Add one ESLint configuration (TypeScript strict rules, Next.js rules, a no-floating-promises rule) and add a lint step to CI. Add a CI check that the database migrations apply cleanly. You enable branch protection on `main` so CI must pass before merge; that is a GitHub setting on your side.
4. **Recovery after a failed capture (about 1.5 days, needs one decision from you).** The worker retries capture with back-off while the authorization is still valid. The customer page explains that the seat is held and payment is being completed. Support gets an alert and a small admin screen to retry, cancel the order or void the payment. Reconciliation lookups get back-off. Your decision: if capture still fails after N hours, do we cancel the airline order (no cost inside the void window) or keep it and contact the customer?
5. **Data-retention review (about half a day to document, then adviser review).** Write one retention schedule:
   - passport data: 30 days after travel, as now;
   - contact details;
   - booking and payment records, kept for the accounting and tax period an adviser confirms;
   - redacted chat transcripts: proposed 90 days;
   - audit logs.

   Add the missing chat purge. Map each item to the UAE data-protection law (PDPL), with the legal reading confirmed by an adviser. That review is your decision and may cost money.

## 6. Conclusion

**Phase 1 is fully demonstrable.** The complete customer journey, all eight failure scenarios and all seven security checks run in the actual application, and screenshots and raw output are provided as evidence.

**No critical defects remain.** One significant defect was found during this review: payment could be released early after a crash. It is fixed and covered by a test. The remaining items in 4.5 and 4.6 are limitations or hardening work for before launch, and none puts money or passenger data at risk in the sandbox.

Two things are not yet demonstrated because they need your approval:
- the live Claude model, which needs an API key and spend;
- the Duffel test environment, which needs an account.

I will wait for your review and explicit authorization before doing anything further.
