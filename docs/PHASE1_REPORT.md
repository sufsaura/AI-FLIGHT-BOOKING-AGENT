# Phase 1 report: sandbox customer application

Status: complete and waiting for founder review. Branch `phase1/sandbox-app`.
Restrictions kept: no live bookings, payments or ticketing; no public launch; no real passenger data; no purchases, sign-ups or spend.

## 1. Completed features

**Customer website (Next.js)**
- Home page with the AI entry point and a direct search form. A TEST MODE banner is on every page.
- Sign-in (sandbox email sign-in; Cognito path built for production).
- AI chat: plain-language requests, flight cards taken from tool results, booking started from the chat. Passport, card, email, phone and date-of-birth details typed in chat are removed before the AI sees them, and the customer is told.
- Search results with filters (sort, direct only, checked bag, max price) and a side-by-side comparison of up to 3 flights.
- Secure passenger form (one per traveller, validated against the trip: ages, passport validity).
- Review page: itinerary, fare rules, masked passengers, price breakdown, explicit approval checkbox, simulated payment.
- Confirmation with e-ticket receipt (PNR, ticket numbers, print to PDF), booking history dashboard, booking detail with live status and history, support page.

**Booking engine (NestJS API)**
- Provider-independent flight adapter: mock provider (fictitious airlines) and Duffel test-mode adapter.
- Customer approval token required for every booking and payment: single use, 10 minutes, bound to the exact price, flight and passengers.
- Order of operations: re-check price, approve, authorise payment, create order, capture only after the airline confirms.
- Failure handling for: price change, flight gone, card declined, gateway timeout, airline rejection, lost order response, delayed ticketing, capture failure. Uncertain outcomes are reconciled automatically every 5 seconds and never retried blindly.
- Double-click and retry protection (idempotency keys).
- Privacy: passport, email and phone encrypted (AES-256-GCM, bound to the row), only masked values returned, every decryption audited, passenger data purged 30 days after travel.
- AI assistant: Claude tool loop with 7 tools (search, compare, details, re-price, start booking, status, list). There is no tool that can approve, pay or cancel.

## 2. Demonstration
Screenshots of the end-to-end run are in the project files (`phase1-screenshots/`): home, chat, chat results, search and compare, passenger form, review and approve, confirmation e-ticket, my bookings, card declined.

To run locally: `docker compose up -d`, `pnpm install`, `pnpm --filter @afb/shared build`, then `AI_DEMO_MODE=true pnpm dev:api` and `pnpm dev:web`, and open http://localhost:3000.

## 3. Tests and results (16 Dec 2026)
| Suite | Result |
|---|---|
| Shared domain (money, passenger rules, state machine) | 8 / 8 pass |
| API integration (failure matrix, approval tokens, idempotency, ownership, CSRF, reconciliation, privacy, AI tools, demo assistant, Duffel mapping) | 44 / 44 pass |
| Browser end-to-end (chat booking to ticket, search/compare/decline/retry, sign-in redirect, test banner) | 4 / 4 pass |

Notable finding fixed by the tests: replayed payment responses were storing passenger names in the idempotency table. They now store only the outcome.

## 4. Outstanding issues
- **Real AI not tested.** No Anthropic API key is configured (it needs your approval for spend). The chat ran on a clearly labelled offline demo assistant that drives the same tools. The real Claude integration is built and unit-tested with a scripted model.
- **Duffel not tested live.** No Duffel test account exists (registering needs your approval). The adapter is tested against a fixture.
- Mock arrival times ignore time zones.
- Editing passengers after reaching the review step requires re-entering them (we never send decrypted data back to the browser).
- No ESLint setup yet; TypeScript strict mode and tests run in CI.
- "Safar" is a placeholder brand name.
- The six open founder decisions are still open (payments provider, licensing, brand, etc.).

## 5. Architectural changes (none to approved decisions)
- Drizzle ORM replaced by plain parameterised SQL (node-postgres) for exact control over locking and money columns.
- Background worker runs inside the API process in Phase 1; the same code moves to a separate worker for production.
- State machine: APPROVED can return to PRICED after a card decline, so the customer can retry with another card under a fresh approval.
- Offers carry their passenger types, so the booking form works the same for every provider.
- Added an offline demo assistant mode, refused in production.
