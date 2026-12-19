# Phase 1 closure note

**Phase 1 (sandbox customer application) was accepted by Sufiyan on 19 December 2026.** All five items from the acceptance review are approved, based on `docs/PHASE1_ACCEPTANCE_REPORT.md` and the evidence in the project files folder `phase1-acceptance/`.

## Decisions recorded

**Decision A: payment capture fails after the airline confirms the booking.** Once all automatic retries are used up, the platform will:

1. keep the airline order;
2. move the booking to `MANUAL_REVIEW`;
3. tell the customer that payment has not completed;
4. alert human support;
5. never cancel the airline order automatically;
6. never try another payment method automatically;
7. leave any other payment arrangement, or any cancellation, to authorised human support, following the airline's and the provider's rules.

**How the Phase 1 code compares with Decision A.** Steps 1, 2 and 4 to 7 match the Phase 1 code. For step 3, the customer is told "payment not completed, do not book again" when capture first fails. They get no second message when the retries run out. At that point their page shows the general "support is reviewing" wording. Two wording changes will be made in a future approved phase, not in Phase 1:
- send the customer a payment-not-completed notice when the booking moves to manual review;
- reword the support alert to cite Decision A.

**Decision B: external integrations.** No external account registration or spending is authorised. The Anthropic API and the Duffel sandbox remain future approval items. Phase 1 runs on the offline demo assistant and the mock flight provider.

## Closure requirements

| Requirement | Status |
|---|---|
| Phase 1 recorded as officially completed and accepted | Done (this note) |
| Existing implementation and evidence preserved | Done: the code is on branch `phase1/sandbox-app` (PR #1, CI green), and the evidence is in `phase1-acceptance/` and `phase1-demo/` |
| Branch `phase1/sandbox-app` kept | Done: nothing deleted or merged |
| Test-mode protections kept | Done: none removed. These are the TEST MODE banner, sandbox wording, refusal of live Duffel tokens, the simulated gateway, and the refusal of the demo assistant in production |
| Outstanding production-security limitations recorded | Done (see below) |
| Phase 2 not started | Confirmed |
| No external services registered and no money spent | Confirmed |

## Production-security limitations for future phases

1. The encryption key is read from an environment variable. It should move to AWS KMS.
2. The rate limiter keeps its state in memory. It needs a shared store.
3. Revoking a Cognito session is not yet built.
4. No Content-Security-Policy header is set yet.
5. Reconciliation decrypts passenger surnames too often (every 5 seconds) and needs back-off.
6. Chat transcripts are redacted but never deleted. They need a retention period, as part of the data-retention legal review with an adviser.
7. The simulated payment gateway keeps its state in memory. It will be replaced by a real gateway in a later phase, with approval.
8. The live Claude model and Duffel have not been tested. Both need Decision B approval.
9. The UAE travel-agency licence (DET), Duffel's coverage for the UAE, and payment provider terms all still need to be confirmed before any live use.

**Waiting for Sufiyan's next instruction.**
