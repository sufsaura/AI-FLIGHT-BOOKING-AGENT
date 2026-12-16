# Booking API contract: approve and pay

`POST /api/bookings/{id}/approve` is the only endpoint that moves money or creates an airline order.

## Request
- Headers: session cookie, `x-afb-csrf: 1`, and `Idempotency-Key` (16 to 100 characters, letters, digits, `_` and `-`). The browser uses one key per approval attempt and reuses it on a retry.
- Body: `{ "approvalToken": "apv_…", "paymentMethodToken": "…" }`. In the sandbox the payment method is one of the simulated test cards.

## Status codes
The status code says whether the request was **processed**. The business result is always in `outcome`.

| HTTP | Meaning |
|---|---|
| **200** | The request was processed. Read `outcome` (below). |
| 400 | Malformed request (missing or invalid Idempotency-Key, invalid body). |
| 401 / 403 | Not signed in, missing CSRF header, or not the booking owner. |
| 409 | Refused before any money moved: `NOT_READY_FOR_APPROVAL`, `QUOTE_EXPIRED`, `PRICE_CHANGED` (with `details.from`/`details.to`), `APPROVAL_INVALID`, `APPROVAL_EXPIRED`, `APPROVAL_USED`, `APPROVAL_BINDING_MISMATCH`, `REQUEST_IN_PROGRESS`, `IDEMPOTENCY_KEY_REUSED`. |
| 410 | The flight is no longer available. The booking is expired and nothing was charged. |
| 5xx | Unexpected error. The idempotency key is released, so the client may retry with the same key after checking the booking. |

## 200 response
`{ "outcome": …, "message": "customer-facing text", "booking": BookingView }`

| outcome | Booking status | Money |
|---|---|---|
| `confirmed` | CONFIRMED | captured |
| `ticketing_pending` | TICKETING_PENDING | captured; waiting for ticket numbers |
| `checking` | ORDER_UNKNOWN | authorized; reconciliation decides |
| `payment_declined` | PRICED | nothing taken; customer may approve again with a fresh token |
| `payment_pending` | PAYMENT_CAPTURE_PENDING | authorized, capture being retried; customer told not to rebook |
| `failed` | FAILED | hold voided |
| `manual_review` | MANUAL_REVIEW | support decides |

## Why a declined card is 200, not 201 or 4xx
- **Not 4xx.** A decline is a normal, expected result of a valid request: the request was correct, the bank said no. Status codes in the 4xx range mean "the request was refused", and many HTTP clients and monitoring tools treat them as errors or retry them. A decline must not be retried automatically.
- **Not 201.** Up to 16 December 2026 the endpoint returned 201 for every processed outcome, including declines. That was the framework's default for `POST`, not a deliberate choice, and it wrongly suggested that something had been created. It now returns 200 for all processed outcomes. The `outcome` field was always intentional and is the contract.
- **Why PRICED.** After a decline the booking returns to the summary step (PRICED) with its price hold unchanged. The used approval token stays used, so paying with another card needs a fresh summary and a fresh explicit approval.

Covered by the tests "a declined card is a processed request: HTTP 200 with outcome payment_declined" and "card declined: back to summary…" in `apps/api/src/bookings/booking-flow.test.ts`.
