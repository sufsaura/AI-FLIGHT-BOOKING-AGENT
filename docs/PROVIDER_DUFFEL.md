# Duffel: UAE eligibility, ticketing, payments and production access (Decision 003)

Duffel is approved as the **first sandbox integration only**. This is not commercial production approval.
All facts below are from Duffel's public pages as read on 14–15 Dec 2026 and must be confirmed in writing with Duffel before any production use.

## UAE market eligibility

| Question | What Duffel publishes | Status |
| --- | --- | --- |
| Can a UAE-registered company use Duffel? | "You can use Duffel wherever your business is based" ([help](https://help.duffel.com/hc/en-gb/articles/360019685199-Does-it-matter-what-country-my-business-is-based-in)) | Confirm with sales |
| Can we sell without our own IATA number? | Yes, via Managed Content using Duffel's accreditations ([help](https://help.duffel.com/hc/en-gb/articles/360019644700-Do-I-need-to-be-an-ARC-IATA-travel-agent)) | OK |
| Which points of sale does Managed Content use? | Australia, France, Ireland, UK, US. **UAE is not listed.** | Open question: are UAE-market fares and sales to UAE residents allowed by each airline? |
| Are Emirates and Etihad available? | Listed on Duffel airline pages | Confirm under Managed Content |
| Low-cost carriers on UAE routes (flydubai, Air Arabia, Air India Express, IndiGo) | Not confirmed | Test in sandbox |

## Ticketing responsibilities

- Duffel creates the order with the airline and returns booking references and (for most airlines) ticket numbers in the order.
- We are the seller to the customer: we must show the full price and fare conditions, collect correct passenger data, deliver the confirmation, and handle servicing and support.
- Under Managed Content, ticketing is done under Duffel's accreditation; under our own IATA number (future), we would be responsible for BSP settlement.
- Our system treats a booking as confirmed only when the order is returned with a booking reference **and** every passenger has a ticket number (or the airline is flagged as ticketless). Otherwise it stays `TICKETING_PENDING` and reconciliation polls the order.

## Payment arrangements

- Duffel Payments is **not available in the UAE** ([country list](https://help.duffel.com/hc/en-gb/articles/4409049043730)).
- Card pass-through to the airline makes the airline merchant of record and forbids a markup ([guide](https://duffel.com/guides/collecting-payments-from-your-customers)).
- Planned model: we charge the customer through our own UAE gateway (authorise → order → capture) and Duffel debits our pre-funded **Duffel Balance**. This makes us merchant of record and requires a balance float and a minimum-balance alarm.

## Production access requirements

1. Duffel account owned by the company (not personal), KYC completed.
2. Card on file for monthly platform fees; bank transfer to fund the balance ([go-live](https://help.duffel.com/hc/en-gb/articles/360019685579-How-do-I-go-live-once-I-ve-built-my-integration)).
3. Written confirmation on UAE point-of-sale questions above.
4. UAE trade licence / DET approval in place (our own legal requirement, not Duffel's).
5. Founder approval of the go-live gate.

## How the code keeps us provider-independent

- `FlightProvider` interface (`apps/api/src/flights/provider.ts`) – search, getOffer (reprice), createOrder, getOrder, cancelOrder.
- All provider data is normalised into our own `Offer` / `ProviderOrder` types in `packages/shared`; no Duffel types leak past the adapter.
- Offer IDs are namespaced `provider:rawId`, so a second provider (consolidator) can be added without schema changes.
