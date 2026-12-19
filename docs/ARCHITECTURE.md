# Architecture (approved: Decision 001)

Modular monolith. One NestJS codebase with an HTTP API process and a worker process; one Next.js customer web app. Modules talk to each other only through their exported services, never through each other's tables.

```
apps/web  (Next.js)  ──HTTPS──▶  apps/api (NestJS)
                                   ├─ auth           identity, roles, session JWTs
                                   ├─ ai             conversation + controlled tools (read-only + prepare)
                                   ├─ flights        FlightProvider adapter (mock | duffel)
                                   ├─ passengers     encrypted passenger vault
                                   ├─ bookings       booking state machine, approval tokens, reconciliation
                                   ├─ payments       PaymentGateway adapter (simulated | stripe later)
                                   ├─ notifications  outbox → email
                                   ├─ audit          append-only audit log
                                   └─ database       PostgreSQL (parameterised SQL), worker tick
```

## Mandatory rules from Decision 001

1. **Independent flight-provider adapter** – `flights/provider.ts`. Only the adapter knows a provider's API.
2. **Separate payment and booking modules** – bookings orchestrates; payments owns all gateway calls and the `payments` table.
3. **Backend-controlled transaction authorisation** – the AI has no tool that books or charges. Only `POST /bookings/:id/approve` can start payment, and it requires a valid approval token.
4. **Customer approval token for every booking and payment** – minted when the customer opens the final summary; bound to a SHA-256 hash of booking id, offer id, total amount, currency, passenger set and fare-conditions text; single use; expires in 10 minutes; invalid if anything in the hash changes.
5. **Transaction-state tracking and reconciliation** – every transition is written to `booking_events` in the same database transaction as the state change; a reconciliation job resolves every non-terminal booking.

## Booking state machine

| State | Meaning | Next states |
| --- | --- | --- |
| `DRAFT` | Offer selected, passengers not complete | `PRICED`, `EXPIRED` |
| `PRICED` | Offer revalidated with provider; quote locked with expiry; summary shown | `APPROVED`, `PRICED` (re-quote), `EXPIRED` |
| `APPROVED` | Approval token consumed | `PAYMENT_AUTHORIZED`, `FAILED`, `PRICED` (card declined: customer may approve again with another card) |
| `PAYMENT_AUTHORIZED` | Funds held, not captured | `ORDERING`, `FAILED` |
| `ORDERING` | Order request sent to provider | `TICKETING_PENDING`, `CONFIRMED`, `ORDER_UNKNOWN`, `FAILED`, `PAYMENT_CAPTURE_PENDING`, `MANUAL_REVIEW` |
| `ORDER_UNKNOWN` | Provider timed out or errored ambiguously; must not retry blindly | `TICKETING_PENDING`, `CONFIRMED`, `FAILED`, `MANUAL_REVIEW`, `PAYMENT_CAPTURE_PENDING` |
| `TICKETING_PENDING` | Order exists, ticket numbers not yet issued | `CONFIRMED`, `MANUAL_REVIEW` |
| `PAYMENT_CAPTURE_PENDING` | Order exists (may be ticketed) but capture failed; capture retried automatically, customer told not to rebook, support alerted | `CONFIRMED`, `TICKETING_PENDING`, `MANUAL_REVIEW` |
| `CONFIRMED` | Order confirmed, every passenger ticketed, payment captured | terminal |
| `FAILED` | No order exists; authorisation voided | terminal |
| `MANUAL_REVIEW` | Money and order disagree; staff must act | terminal for automation |
| `EXPIRED` | Quote or draft timed out before approval | terminal |

The customer is shown "Booking confirmed" only in `CONFIRMED`.

## Correction 1 – robust payment and booking failure handling

| Failure | Handling |
| --- | --- |
| Double click / duplicate request | Approval token is single use (atomic `UPDATE … WHERE consumed_at IS NULL`); every mutating endpoint accepts an `Idempotency-Key` header and replays the stored response |
| Price or availability changed at revalidation | Booking returns to `PRICED` with the new quote; old token invalidated; customer must approve again |
| Payment authorisation declined | `FAILED`, no order attempted, customer told the decline reason category |
| Gateway timeout on authorise | Payment looked up by our idempotency key before any retry; unknown → void attempt → `FAILED` |
| Order creation fails cleanly | Void authorisation → `FAILED` |
| Order creation times out / 5xx | `ORDER_UNKNOWN`; reconciliation looks up the order by our booking reference (stored in provider metadata) before anything else; never re-submits automatically |
| Order exists but tickets missing | `TICKETING_PENDING`; reconciliation polls; after the SLA (default 2 hours) → `MANUAL_REVIEW` |
| Capture fails after order confirmed | `PAYMENT_CAPTURE_PENDING`: customer on-hold notice + support alert; capture retried on a schedule (2 min, 10 min, 30 min, 2 h, 6 h, same idempotency key); success → `CONFIRMED`; still failing → `MANUAL_REVIEW` with an action-required support alert. Never auto-cancelled: keep-or-cancel policy is a founder decision |
| Worker crash mid-flow | All steps are resumable from persisted state; reconciliation picks up stale non-terminal bookings |
| Authorisation about to expire | Reconciliation voids authorisations older than the hold window that never reached an order |

## Correction 2 – strict passenger-data privacy

- Passenger fields (names, date of birth, gender, email, phone, passport number, passport expiry, nationality) are encrypted per field with AES-256-GCM (KMS envelope keys in production). The database never holds them in plaintext.
- Passport fields are collected only when the selected offer requires them, through the secure form – never in chat.
- The AI never receives passenger PII. A redaction filter removes passport-like numbers, emails, phone numbers and card-like numbers from chat text before it reaches the model, and the assistant tells the customer to use the secure form.
- UI and API return masked values (e.g. `P••••••67`) except at the moment of order creation inside the bookings module.
- Every decrypt is written to the audit log with actor and purpose.
- Logs pass through a redaction serializer; request bodies of passenger endpoints are never logged.
- Retention: passenger records are purged a configurable number of days after the last flight date (default 30); cancelled drafts are purged after 24 hours.
- Phase 1 rule: only fictitious test passengers. The mock provider rejects nothing, but the UI shows a "TEST MODE – do not enter real data" banner.

## Correction 3 – provider-independent architecture

- `FlightProvider` and `PaymentGateway` are interfaces; implementations chosen by configuration (`FLIGHT_PROVIDER=mock|duffel`, `PAYMENT_GATEWAY=simulated`).
- Shared domain types (`Offer`, `Segment`, `FareConditions`, `Money`, `ProviderOrder`) live in `packages/shared`; adapters map to and from them.
- Offer and order IDs are stored as `{provider, providerRef}` pairs.
- A provider contract test suite (`flights/provider.contract.ts`) runs against every adapter.

## AI tool boundary

| Tool | Effect | Can it spend money or book? |
| --- | --- | --- |
| `search_flights` | Calls provider search, stores offers | No |
| `compare_offers` | Ranks stored offers by criteria | No |
| `get_offer_details` | Fare conditions, baggage | No |
| `revalidate_offer` | Reprices with provider | No |
| `start_booking` | Creates a `DRAFT` booking and returns a link to the secure passenger form | No |
| `get_booking_status` | Reads state | No |
| `list_my_bookings` | Reads customer's bookings | No |

Every price the assistant mentions must come from a tool result in the same conversation; prices in tool results carry the offer id, and the UI renders offers from stored data, not from model text.

## AI model providers (Phase 2A)

`AssistantService` talks only to the `LlmClient` interface (`apps/api/src/ai/llm-client.ts`). Each provider reports `info = { id, live, label }`, which is returned with every chat reply and by `GET /api/assistant/status`, and shown as a badge in the chat.

| `AI_PROVIDER` | Class | Network / cost | Where it can run |
| --- | --- | --- | --- |
| `offline` | `OfflineLlmClient` (rule-based, same tool-calling protocol) | none / zero | development, tests, demos; refused in production |
| `anthropic` | `AnthropicLlmClient` (Claude via the Anthropic API) | paid API calls | only with `AI_LIVE_CALLS_AUTHORIZED=true` **and** a key; needs separate founder authorization (not granted) |
| `none` (default) | `UnconfiguredLlmClient` | none | anywhere; chat says it is off and offers the search form |

`createLlmClient` (`llm-provider.ts`) is the only place a provider is chosen. An `ANTHROPIC_API_KEY` on its own never selects the paid provider. `AI_DEMO_MODE=true` (Phase 1) still means `offline`.
