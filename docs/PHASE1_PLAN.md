# Phase 1 implementation breakdown (Decision 004)

Goal: a working customer-facing application in sandbox mode. A customer can talk to the AI, search sandbox flights, compare, select, enter test passengers, review the summary, approve, go through a simulated payment and receive a simulated confirmation – with all failure paths handled.

Change from the original roadmap: Decision 004 asks for the complete simulated booking workflow in Phase 1, so the earlier Phases 1 and 2 are merged into this phase. The architecture is unchanged.

## Restrictions (enforced in code where possible)

- No live bookings / payments / ticketing: the API refuses to start if `FLIGHT_PROVIDER=duffel` with a live (`duffel_live_`) token, and only the simulated gateway exists.
- No real passport data: TEST MODE banner, documentation, and seed data are fictitious.
- No paid services: the Claude API and Duffel test mode need keys that Sufiyan provides; without them the app runs on the mock provider and the scripted AI is used only in automated tests.

## Work packages

| # | Package | Deliverables | Done when |
| --- | --- | --- | --- |
| 1.1 | Repo and tooling | pnpm monorepo, TypeScript strict, ESLint, Vitest, CI workflow, docker-compose Postgres | CI green |
| 1.2 | Shared domain | `packages/shared`: zod schemas for trip request, offer, passengers, money, booking status | Types used by api and web |
| 1.3 | Database | Drizzle schema + migrations: customers, conversations, messages, offers, bookings, booking_events, passengers (encrypted), payments, approval_tokens, idempotency_keys, audit_log, outbox, jobs | Migrations apply on empty DB |
| 1.4 | Auth | Dev identity provider (email sign-in → JWT), guards, roles (customer, staff); Cognito verifier stub | Protected routes enforce ownership |
| 1.5 | Flight provider adapter | Interface, `MockFlightProvider` (deterministic test inventory incl. DXB–MAA), `DuffelFlightProvider` (test mode), contract tests | Contract tests pass for mock |
| 1.6 | Passenger vault | AES-256-GCM field encryption, masking, validation rules, audit on decrypt, retention purge job | Unit tests incl. tamper detection |
| 1.7 | Payments | `PaymentGateway` interface, `SimulatedPaymentGateway` (authorise, capture, void, refund, lookup, failure injection) | Unit tests |
| 1.8 | Bookings | State machine, quote revalidation, approval tokens, orchestration, idempotency, reconciliation job, notifications outbox | Failure-matrix tests pass |
| 1.9 | AI assistant | Claude tool-calling loop, system policy, PII redaction, tool handlers, scripted-model tests | Conversation tests pass |
| 1.10 | Customer web app | Home, assistant chat, search results, comparison, passenger form, summary + approve, simulated payment, confirmation, dashboard, booking detail, support page, sign-in | Playwright end-to-end happy path + price-change path |
| 1.11 | Phase report | Features, screenshots, test results, open issues, architecture changes | Delivered to Sufiyan |

Not in Phase 1: real Cognito/SES/AWS provisioning, Arabic, ancillaries purchase, post-booking changes, admin back office UI (API roles only).
