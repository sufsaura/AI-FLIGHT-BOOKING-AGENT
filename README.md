# AI Flight Booking Agent

Customer-facing AI flight-booking platform for the UAE market. Project owner: Sufiyan.

**Status: Phase 1 – sandbox development.** No live bookings, no real payments, no ticket issuance, no real passenger data.

## Documents

- [Architecture](docs/ARCHITECTURE.md) – approved modular monolith, booking state machine, the three review corrections
- [Service choices](docs/SERVICES.md) – exact production services and their Phase 1 local substitutes
- [Duffel eligibility and responsibilities](docs/PROVIDER_DUFFEL.md)
- [Phase 1 plan](docs/PHASE1_PLAN.md)

## Layout

```
apps/api         NestJS API + worker (modules: auth, ai, flights, passengers, bookings, payments, notifications, audit)
apps/web         Next.js customer website
packages/shared  Domain types and validation shared by api and web
docs/            Architecture and decisions
```
