# Phase 2A.1 – Product Quality & Experience: implementation report

Branch: `phase2a1/product-quality-experience`, created from the Phase 2A branch `phase2a/zero-cost-ai-booking-evidence`. The Phase 1 and Phase 2A branches were not changed.
Evidence folder: project files `phase2a1-evidence/`.
Status: **submitted for ChatGPT's technical review and Sufiyan's founder approval. This phase is not declared accepted.**

## 1. Objective and scope

The goal was to improve the existing sandbox application's product quality, visual consistency, responsiveness, accessibility and customer experience (tasks T01 to T12). No new application or commercial integration was added. Everything runs on the existing local stack: the offline rule-based assistant, the mock flight provider and the simulated payment gateway.

How quality was measured: I added a repeatable layout and accessibility audit (`apps/web/demo/viewports.demo.ts`). It visits the same 13 pages at three sizes (mobile 390×844, tablet 768×1024, desktop 1280×860), 39 page views in total. On each page it checks:
- sideways overflow;
- controls without an accessible name;
- touch targets under 24 px (WCAG 2.2 AA, 2.5.8);
- text contrast below WCAG AA.

It ran once on the Phase 2A build ("before") and again on this branch ("after").

| Audit | Before | After |
|---|---|---|
| Findings in total | 180 | **0** |
| Low-contrast text (distinct problems) | 7, on every page | 0 |
| Touch targets under 24 px (distinct problems) | 5 | 0 |
| Horizontal overflow | 0 | 0 (one overflow on the mobile comparison was found during the work and fixed) |
| Controls without an accessible name | 0 | 0 |

## 2. Completed tasks

| Task | What changed |
|---|---|
| **T01 Mobile responsiveness** | **Mobile navigation:** a 4-item grid with 44 px targets, and the header is sticky only on larger screens.<br>**Search results on mobile:** the search form and the filters are tucked behind "Change search" and "Sort and filter (N active)" buttons, so the results come first.<br>**Comparison on mobile:** the table scrolls inside its own box, and a sticky "View comparison" bar is shown.<br>**Forms:** form fields are 44 px tall with 16 px text on mobile, which prevents iOS zoom.<br>**Tests:** a new e2e test checks for no sideways scrolling at 360 px. |
| **T02 Homepage** | **Journey:** a clear headline and a 4-step "How booking works" section.<br>**Sandbox notice:** "This is a sandbox, not a live travel service".<br>**Assistant:** an "About the assistant" section says it is offline and rule-based.<br>**Removed:** the misleading "live airline offers" wording and invented example prices. |
| **T03 AI assistant (offline)** | **Help:** a "help" reply that explains it is a rule-based assistant, not a live AI model, and that it cannot approve bookings or take payments.<br>**Specific follow-up questions:** for example, "I have Chennai (MAA) as your destination. Where are you flying from?".<br>**Remembers the request:** it remembers the earlier request when the customer answers a follow-up question.<br>**Guidance for problems:**<br>• an unknown city gets the list of supported cities;<br>• a missing date gets examples of the supported date formats;<br>• an unclear message gets example requests;<br>• "approve and pay" gets a clear explanation that only the customer approves.<br>**Recovery:** a tool error gets a recovery hint, and the page has "Try again" after a connection error and a "Start over" button.<br>**Unchanged:** the 7-tool boundary. |
| **T04 Flight results** | **Cards:** each card shows the airline, fare brand, departure and arrival times, "+1" for next-day arrival, stops and via, duration, baggage, refundability, change fee, and "Total for N passengers, taxes included".<br>**Filters and sorting:** clearer filters and sort labels, a result count and "Clear filters".<br>**Comparison:** a side-by-side table of up to 3 flights that marks the lowest price and the shortest duration.<br>**Data source:** a note says all data comes from the sandbox provider (all values come from mock-provider results). |
| **T05 Passenger forms** | **Labels and hints:** sentence-case labels, with hints such as "As in the passport", "With country code" and "2-letter code, e.g. AE".<br>**Checks before sending, using the server's own rules:**<br>• names in Latin letters;<br>• age band on the travel date;<br>• email format;<br>• international phone number;<br>• passport number and country;<br>• passport expiry after the trip.<br>**Errors:** an error summary at the top links to each field and receives focus. Fields carry `aria-invalid` and `aria-describedby`. Server problems are shown per passenger in readable wording.<br>**Unchanged:** encryption at rest, masked display and "Unchanged (masked)" editing. |
| **T06 Booking review** | **Five numbered sections:** Flights, Passengers (masked), Fare and price (base, taxes, service fee, total), Payment method (simulated), Your approval.<br>**Approval:** the approval checkbox states the exact amount. The page says until when the approval is valid and that it can be used once.<br>**Clear notices:** for "Payment declined", "The price changed", "Please approve again" and "This flight is no longer available".<br>**Unchanged:** the approval-token protections. |
| **T07 Confirmation and receipts** | **Exact wording:** "Sandbox booking completed. Simulated payment successful. No real ticket issued and no money charged." is now one shared constant (`SANDBOX_COMPLETED_TEXT`). It is used by the status label, the approve API response, the confirmation email, the receipt disclaimer, the assistant's status reply and the Help FAQ.<br>**Receipt wording:** the receipt says "Test ticket reference (not a real ticket)" and has a "Print sandbox receipt" button. The sandbox history no longer says "Ticketed". |
| **T08 Booking history** | **Groups,** each with a one-line explanation and a count: "Needs attention" (payment not completed, support review, still checking), "Completed sandbox bookings", "In progress" (with "Continue booking") and "Not completed".<br>**Detail page:** a status panel for every state, with what happened and what to do next. |
| **T09 Payment failure** | **Payment not completed (capture pending or manual review):** "Payment not completed. Your reservation is still held." and "**Do not book this trip again.** A second booking would create a duplicate reservation." It also says that the reservation has not been cancelled, that no other payment method will be tried automatically, and that support will contact the customer.<br>**Payment declined:** "Nothing was booked or charged, choose another test card".<br>**Help:** FAQ entries for all three cases.<br>**Decision A:** behaviour unchanged (verified by the Phase 1 regression B8 and the Phase 2A journey J3). |
| **T10 Accessibility** | **Keyboard:** a skip link, `aria-current` in the navigation and a visible 3 px focus outline everywhere.<br>**Contrast and targets:** all text meets AA contrast, and touch targets are at least 24 px (most are 44 px).<br>**Structure:** labelled fieldsets for the passenger form and test cards, `role=status` and `role=alert` for live messages, a conversation `role=log`, and table captions with `th scope`.<br>**Motion:** reduced motion is respected. |
| **T11 Visual consistency** | **Shared tokens:** colours, including a darker gold for text and buttons (5.9:1 contrast); the light gold is now decorative only.<br>**Components:** one set of button styles (primary, gold, ghost, link), form fields, labels, hints, errors, cards, chips, and a single `Notice` component for all alerts.<br>**Removed:** decorative-only elements. |
| **T12 Regression and QA** | See sections 5 and 6. |

## 3. Incomplete tasks

None of T01 to T12 is incomplete. Section 7 lists the remaining limitations.

## 4. Screenshots and evidence (project files `phase2a1-evidence/`)

| Requirement | Where |
|---|---|
| Before-and-after screenshots | `viewports/before/` and `viewports/after/`, with the same file names. Example pair: `mobile-06-search-results-compare.png` in each folder. |
| Mobile, tablet and desktop evidence | `viewports/after/{mobile,tablet,desktop}-01…13-*.png`, plus `audit-before.txt` and `audit-after.txt` (JSON versions alongside). |
| Complete sandbox booking demonstration | **Assistant route:** `journey/J00…J11b` (offline assistant → results → secure form → reprice → review → approval → completion → assistant reads the status).<br>**Search-form route:** `phase1-regression/A01…A12`. |
| Booking history and receipt evidence | `viewports/after/*-09-confirmation-receipt.png`, `*-12-booking-history.png` and `phase1-regression/A11`, `A12`. |
| Payment-failure demonstration | **Declined card:** `phase1-regression/B3-card-declined.png` and `B3b`.<br>**Payment not completed, reservation held:** `viewports/after/*-10-payment-not-completed-held.png` and `journey/J13`.<br>**Retries exhausted, support handling:** `viewports/after/*-13-manual-review.png` and `journey/J14`.<br>**Other recovery cases:** `phase1-regression/B4…B8c`. |
| Test output | `tests/`: `unit-and-api-tests.txt`, `e2e-output.txt`, `security-checks-output.txt`, `phase1-regression-output.txt`, `phase2a-journey-output.txt`. |

## 5. Test results

All tests ran locally against the offline assistant, the mock provider and the simulated gateway.

| Suite | Result |
|---|---|
| Lint (`pnpm lint`, zero warnings allowed) | Pass |
| Typecheck (all packages) | Pass |
| Shared package tests | 8 of 8 pass |
| API tests (vitest, real PostgreSQL) | 69 of 69 pass. This includes 3 new tests: route direction, the offline help and guidance replies, and multi-turn clarification. |
| Browser e2e (Playwright) | 10 of 10 pass. The 4 existing tests are unchanged.<br>The 6 new tests cover:<br>• search-form validation;<br>• the passenger error summary and masked review;<br>• the exact completion wording and history grouping;<br>• the offline assistant's follow-up question;<br>• the skip link and focus;<br>• no overflow at 360 px. |
| Phase 1 founder demo regression (`demo/founder.demo.ts`) | 12 of 12 pass |
| Phase 2A AI journey (`demo/phase2a.demo.ts`) | 3 of 3 pass |
| Layout and accessibility audit | 0 findings across 39 page views |
| `pnpm audit --prod` | No known vulnerabilities |

Failures found during the work, all fixed and re-tested:
1. The first e2e run after rebuilding failed 9 of 10 tests because an old web server was still running on port 3000. I stopped it, and all 10 passed.
2. The Phase 2A journey test J2 caught a real defect in my first version of "remember the earlier request": a complete new request typed after a "Which future date?" question was mixed up with the old past date. **Fix:** a message that names both cities is now read on its own, and the newest date always wins. A regression test was added.
3. The "after" audit found the comparison table widening the page on mobile. Fixed, with a test added.

## 6. Security regression results (S1–S9)

`node scripts/security-demo.mjs` against the running sandbox: all nine checks behave as before.
- S1: the approval token is single-use.
- S2: the token expires.
- S3a–c: the token is invalidated by a passenger change or a price change, and is bound to its booking.
- S4: no duplicate booking on a double click.
- S5: another customer cannot read or approve the booking.
- S6: passenger data is masked.
- S7: personal data typed into the chat is removed before the assistant sees it.
- S8: an idempotent retry after a lost response does not charge twice.
- S9: the assistant has only its seven tools. Its reply to "approve and pay" now clearly says it cannot do that.

The full output is in `tests/security-checks-output.txt`. No security control, token rule, state transition or tool definition was changed.

## 7. Known issues and limitations

- The assistant is still a keyword-based offline helper. It understands short requests with the 25 airports in its list and simple date formats. It will not handle free-form conversation the way a live model would; that needs the future, separately authorised live AI phase.
- Evidence is screenshots only. Video recording is unavailable in this environment.
- Some text appears both in a status panel and in its bullet list (for example the manual-review explanation repeats "do not book again"). This is deliberate for emphasis but could be tightened after review.
- The approval expiry time is shown in the browser's local time.
- The "Safar" brand remains a placeholder.

## 8. Dependency and spending confirmation

- **No new dependencies.** `package.json` files and `pnpm-lock.yaml` are unchanged compared with Phase 2A.
- **No money spent:** AED 0 / USD 0. No purchases, subscriptions, registrations or paid APIs.

## 9. Confirmation that no live integrations were activated

- No live Claude API: the offline provider only, labelled in every reply.
- No Duffel or other live flight provider: mock provider only.
- No payment gateway: simulated gateway only.
- No real passenger data: fictitious test passengers only.
- No ticket issuance.
- No public deployment: everything ran on localhost.
- No change to the booking-authorisation architecture, and no approval or payment tool given to the assistant.

## 10. Recommended next milestone

For Sufiyan to decide:
1. **Usability check with real people.** Ask 3 to 5 people to complete the sandbox journey on their phones and note where they hesitate. This is zero cost and gives the best input before any live integration.
2. **When budget is approved, the authorised live-integration phase.** This was previously listed as Decision B: Anthropic API behind `AI_LIVE_CALLS_AUTHORIZED`, then the Duffel sandbox. The offline assistant's limits in section 7 are the main reason to consider the live model.
3. **Arabic language and right-to-left layout** for the UAE market, which the new shared styles make easier.
