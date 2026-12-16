# Exact service choices (Decision 002)

Status: proposed for Sufiyan's confirmation, 16 Dec 2026. Nothing below has been signed up for or paid.
Phase 1 runs entirely on a developer machine or CI with local substitutes (right-hand column).

| Concern | Production choice | Region | Phase 1 local substitute |
| --- | --- | --- | --- |
| Language / runtime | TypeScript 5, Node.js 22 LTS | n/a | same |
| Front end | Next.js 16 (App Router, React 19), Tailwind CSS 4 | AWS ECS on Fargate behind CloudFront | `next dev` |
| Backend | NestJS 12 modular monolith (HTTP API + worker entrypoint from one codebase) | AWS ECS on Fargate | `nest start` |
| Database | Amazon RDS for PostgreSQL 16, encrypted with a customer-managed KMS key, automated backups, Multi-AZ before launch | me-central-1 (UAE) | PostgreSQL 16 (Docker or local) |
| Data access / migrations | node-postgres with parameterised SQL in each module's repository code; plain SQL migrations committed to the repo (changed from Drizzle: fewer moving parts, explicit locking for the booking state machine) | n/a | same |
| Background jobs | Amazon SQS (standard queue + dead-letter queue) consumed by the worker service; Amazon EventBridge rules for scheduled jobs (reconciliation every 2 minutes, retention purge daily) | me-central-1 | Timer in the API process calls the same worker `tick()` (reconciliation every 5 s, outbox delivery, retention purge) |
| Authentication | Amazon Cognito user pool (email + password, optional TOTP MFA, hosted UI) for customers; a separate pool for staff with mandatory MFA | me-central-1 | Local dev identity: email-only sign-in that issues a short-lived signed JWT, disabled when `NODE_ENV=production` |
| Secrets | AWS Secrets Manager (API keys), AWS KMS (data-encryption keys) | me-central-1 | `.env` file (git-ignored) and a local 256-bit key |
| Passenger data encryption | Envelope encryption: AES-256-GCM per record, data key wrapped by KMS | me-central-1 | AES-256-GCM with a local key |
| AI model | Anthropic Claude API, model `claude-opus-5-5`, prompt caching on | Anthropic (US) – no passport or contact data is ever sent | Scripted fake model in tests; real API when a key is provided |
| Flight inventory | Duffel API (sandbox in Phase 1) behind the `FlightProvider` adapter | Duffel (UK) | `MockFlightProvider` (clearly labelled test inventory) or Duffel test mode when a test token is provided |
| Payments | Gateway behind the `PaymentGateway` adapter; first candidate Stripe UAE (decision 7 still open) | n/a | `SimulatedPaymentGateway` with authorise / capture / void / refund and injectable failures |
| Email | Amazon SES | me-central-1 | Notifications written to the `outbox` table and logged |
| CDN / WAF | Amazon CloudFront + AWS WAF managed rules, rate-based rules | global edge | none |
| Monitoring | Amazon CloudWatch (logs, metrics, alarms) + Sentry (errors, front and back end) + OpenTelemetry traces | me-central-1 / Sentry EU | structured JSON logs to stdout |
| CI | GitHub Actions: typecheck, lint, unit, integration (Postgres service), Playwright end-to-end | n/a | same commands locally |
| Infrastructure as code | AWS CDK (TypeScript) – written in Phase 3, not deployed without approval | me-central-1 | none |

Region note: AWS lists Cognito, SES, ECS, RDS for PostgreSQL, SQS, EventBridge, Secrets Manager, KMS, CloudFront, WAF and CloudWatch for me-central-1 ([AWS Fundamentals region page](https://awsfundamentals.com/regions/me-central-1)); Fargate in the UAE region was announced in Sep 2022 ([AWS](https://aws.amazon.com/about-aws/whats-new/2022/09/aws-fargate-available-middle-east-uae-region)). Exact feature parity (for example SES as Cognito's email sender in me-central-1) must be checked when the account is opened.

Costs: see the plan document. None of these services is needed until Phase 3 provisioning, which needs separate approval.
