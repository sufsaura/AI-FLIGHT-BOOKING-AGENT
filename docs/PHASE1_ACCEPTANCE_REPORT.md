# Phase 1 final acceptance report

Prepared 16 December 2026 for Sufiyan, in response to the five items in your acceptance review. The work stayed inside Phase 1:
- no Phase 2 work;
- no real bookings, tickets or payments;
- no real passenger data;
- no launch;
- no purchases, registrations or spending.

Evidence is in the project files folder `phase1-acceptance/`:
- `screens/`: screenshots of the running app;
- `passenger-data-verification.txt`;
- `capture-failure-evidence.txt`;
- `security-checks-output.txt`;
- `test-output.txt`.

## Summary of the five items

| # | Item | Status |
|---|---|---|
| 1 | Sandbox confirmation wording | **Fixed** |
| 2 | Passenger database verification | **Done**, with corrected queries |
| 3 | Payment capture failure after the airline confirms | **Fixed and demonstrated** (one policy decision is left for you) |
| 4 | HTTP 201 on a card decline | **Explained and corrected** (now 200); contract documented |
| 5a | Mock flight time zones | **Fixed** |
| 5b | Passenger editing after review | **Fixed** |
| 5c | ESLint in CI | **Fixed** |

Nothing was deferred from these five items.

---

## 1. Sandbox confirmation wording: fixed

The design is unchanged and the TEST MODE banner is still on every page. Any booking marked as a test booking now uses sandbox wording everywhere it appears: the page, the API messages, the status labels and the emails.

| Before | Now |
|---|---|
| "You're booked." / "Booking confirmed" | **Sandbox booking completed** |
| "Booking confirmed and ticketed" | **Sandbox booking completed – simulated payment successful. No real ticket issued and no money charged** |
| "E-ticket receipt" | **Sandbox booking receipt**, with a highlighted line: "No real ticket issued and no money charged. This receipt cannot be used to travel." |
| "Airline reference (PNR)" | **Test booking reference** |
| "Ticket number" | **Test ticket reference** |
| "Paid" | **Simulated payment** |
| "Payment: captured" | **Payment (simulated): simulated payment successful – no money charged** |
| "Approve and pay AED X" | **Approve simulated payment of AED X**, with "(sandbox: no money will be charged)" in the approval sentence |
| Email "Booking confirmed – AFB-…" | **"Sandbox booking completed – AFB-… (no real ticket)"**, with "Simulated payment successful" and "Test ticket reference" |

The other statuses also say "sandbox" and "no money charged": failed, held, under review and checking. The real-booking wording is still in the code, but it only appears when the test-mode flag is off, which cannot happen in Phase 1.

Screenshots: A09 (approval), A10 (sandbox receipt), A11 (history), B4 (simulated hold released).

## 2. Passenger database verification: done

**Why the earlier query failed.** It asked for a column called `given_name`. That column does not exist, because every personal field is stored only in an encrypted column ending in `_enc`. The corrected queries use the real column names.

**Inspected, from `passenger-data-verification.txt`:**
1. **Table `passengers`, all columns.** The personal fields are `given_name_enc`, `family_name_enc`, `gender_enc`, `born_on_enc`, `email_enc`, `phone_enc` and `passport_enc`. All are ciphertext in the form `v1.<keyId>.<iv>.<tag>.<ciphertext>` (AES-256-GCM, bound to the row id and field name). The only plaintext columns are `id`, `booking_id`, `position`, `type`, `title`, `key_id` and `purge_after`.
2. **Table `customers`.** `email_enc` is ciphertext. `email_hash` is a keyed HMAC used for lookups.
3. **Plaintext search of every column in all 14 tables.** The tables are `approval_tokens`, `audit_log`, `booking_events`, `bookings`, `conversation_messages`, `conversations`, `customers`, `idempotency_keys`, `offers`, `outbox`, `passengers`, `payments`, `schema_migrations` and `searches`. Each row was turned into JSON text and searched without regard to case. **Zero rows in every table** contain the passport number, email, phone number, surname or date of birth.
4. **Customer API response** for the booking owner. It contains only `K•••••21`, `t••••••••••••@example.com` and `+•••••••••002`. The full response contains none of the passport number, email or phone number. Names and date of birth are shown to the owner so they can check spelling against the passport.
5. **Audit log, `audit_log` table.** Every decryption is recorded with who did it and why:
   - `provider_order_creation`: exactly once per completed booking;
   - `reconciliation_lookup`: surnames only;
   - `passenger_edit_keep_existing`: new with item 5b;
   - `customer_review`: masked views.

## 3. Payment capture failure after the airline confirms: fixed and demonstrated

**Before:** the booking went straight to "Support is reviewing". No customer message or support alert was sent, and nothing was retried.

**Now:** a new state, `PAYMENT_CAPTURE_PENDING`, sits between the airline order and completion. It is documented in `docs/ARCHITECTURE.md`. The run below is from `capture-failure-evidence.txt`, booking AFB-4B5Q44.

| Step | Behaviour |
|---|---|
| The airline confirms and issues the ticket | The order exists (airline reference T4B7B2, 1 ticket). Only one airline order was ever requested |
| Capture fails | The booking moves to **PAYMENT_CAPTURE_PENDING**. The payment stays **AUTHORIZED**: one payment, never charged twice and never voided automatically |
| Customer | The page shows "Sandbox reservation held – simulated payment not completed. Do not book again; support has been notified." It shows **no** receipt, ticket or success message (screenshot B8). An email titled "Sandbox reservation held – payment not completed" goes out straight away |
| Support | An email to the support mailbox, "Payment capture failed after airline order". It contains the booking reference, status and airline reference, and no passenger personal data |
| Reconciliation | Capture is retried automatically with the same idempotency key. In production the schedule is 2 min, 10 min, 30 min, 2 h and 6 h; the demo used two 20-second retries |
| Retries succeed (card "capture recovers") | The booking completes as a sandbox booking and a single completion email is sent (screenshot B8c) |
| Retries run out | The booking moves to **MANUAL_REVIEW**. A second support email, "ACTION REQUIRED: capture still failing after all retries", is sent (screenshot B8b) |

**Decision for you, as before:** when retries run out, should support cancel the airline order or keep it and collect payment another way? Nothing is cancelled automatically until you decide.

Tests: "capture fails after the airline order exists…" and "capture recovers on an automatic retry…".

## 4. HTTP 201 on a card decline: explained and corrected

- **Why it was 201.** NestJS returns 201 by default for every `POST`. I did not override it, so every processed approval returned 201, a decline included. **That was not a deliberate choice**, and 201 wrongly suggests that something was created.
- **What was intentional.** A decline is a *processed* request: the request was valid and the bank said no. It is reported in the `outcome` field (`payment_declined`), not as an error code. A 4xx code would tell clients and monitoring tools that the request was refused, and some of them retry 4xx responses automatically. A payment must never be retried that way.
- **Why the booking returns to PRICED.** The price hold is still valid, so the customer can use another card. The used approval token stays used, so paying again needs a fresh summary and a new explicit approval.
- **Change.** The approve endpoint now returns **200 for every processed outcome**. 4xx means the request was refused before any money moved.
- **Contract.** It is now written down in `docs/API_CONTRACT.md`: every status code, every `outcome` value and what it means for the money. Before this, the contract existed only in code comments and tests.

## 5. Remaining technical corrections

**5a. Mock flight time zones: fixed.**
- The mock provider now converts through real IANA time zones for about 70 airports: the Gulf, the Indian subcontinent, Europe, Asia, Africa and North America.
- Example: DXB 05:00 + 4h15m now lands at **10:45 in Chennai**. It used to show 09:15.
- Daylight saving is handled: DXB to LHR lands 11:50 in January and 12:50 in July.
- Next-day arrivals show "+1".
- Itineraries are labelled "all times local".
- Five tests cover this, including a check that every mock segment's duration matches its local departure and arrival times.
- Duffel already returns local times, so it needed no change.
- Remaining limit: an airport missing from the sandbox table uses the other airport's time zone.

**5b. Passenger editing after review: fixed.**
- "Edit" now pre-fills title, names, gender and date of birth.
- Email, phone and passport show "Unchanged (K•••••21)" placeholders.
- Fields left blank keep the stored encrypted values on the server, from the same booking only, and that step is audited. The browser never receives the real values.
- Editing still cancels the earlier approval.
- To change a passport, the customer types the full passport number, country and expiry again.
- Two tests cover this, including a check that one booking cannot borrow another booking's passport. Screenshots: C1 and C1b.

**5c. ESLint in CI: fixed.**
- One ESLint configuration covers the whole repository. It uses the TypeScript rules and the Next.js and React hooks rules.
- The API code also has `no-floating-promises` switched on, so an un-awaited money operation fails the check.
- It runs as `pnpm lint` with zero warnings allowed, and is now a CI step after typecheck.
- It found 5 problems: 4 unnecessary escape characters in one regular expression, and a migration error that dropped its cause. Both were fixed.

## Test results (16 Dec 2026, from `test-output.txt`)

| Check | Result |
|---|---|
| Typecheck (api, shared, web) | pass |
| ESLint (whole repository, 0 warnings allowed) | pass |
| Shared domain tests | **8 / 8** |
| API integration tests | **54 / 54** (was 45; 9 new for items 3, 4 and 5) |
| Browser end-to-end tests | **4 / 4** |
| Founder demonstration script (journey, 8 failure scenarios, capture recovery, passenger edit) | all steps pass |
| Security checks (S1 to S7) | all pass, now reporting HTTP 200 and sandbox wording |
| Dependency audit (`pnpm audit --prod`) | no known vulnerabilities |
| GitHub CI on the PR | see the PR checks |

## Outstanding limitations (not critical in the sandbox)

1. **Not tested live.** The live Claude model and the Duffel test environment have not been run, because they need an API key, spend approval and an account. The chat uses the labelled offline demo assistant.
2. **Chat transcripts are never deleted.** They are redacted. A retention period still needs to be set, as part of the data-retention review that needs an adviser.
3. **Too many reconciliation decryptions.** While a booking is "checking", reconciliation decrypts surnames every 5 seconds (360 audited decryptions in this sandbox). This needs back-off before launch.
4. **No Content-Security-Policy header yet.** The other security headers are set.
5. **Production security pieces are planned, not built.** These are the encryption key in AWS KMS, a shared rate limiter and Cognito session revocation.
6. **The simulated gateway forgets on restart.** It keeps holds in memory, so a restart during "checking" sends the booking to support review, which is the safe outcome. A real gateway keeps its own records.
7. **Demo-only scenario switch.** The sandbox failure switch applies to all bookings, and a demo price change can apply twice. It is not available in production.
8. **Desktop only.** Pages were checked at desktop width only.
9. **No video.** Video recording does not work in this environment, so the evidence is screenshots plus raw output.
10. **Placeholder brand.** "Safar" is a placeholder name.

## Conclusion

All five acceptance items are complete. **Phase 1 can be fully demonstrated** in the running application, and **no critical defects are known**. Two decisions remain yours:
- what to do with the airline order when capture retries run out;
- whether to approve paid or registered services (Claude API key, Duffel test account) for live testing in a later phase.

I'm waiting for your explicit approval before doing anything further.
