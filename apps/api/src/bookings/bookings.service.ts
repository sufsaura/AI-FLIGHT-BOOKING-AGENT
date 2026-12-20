import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type BookingStatus,
  type MaskedPassenger,
  type Money,
  type Offer,
  type PassengerInput,
  SANDBOX_COMPLETED_TEXT,
  SANDBOX_HELD_TEXT,
  sameMoney,
  statusLabel,
  TERMINAL_STATUSES,
} from '@afb/shared';
import { DB, Database } from '../database/db';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { CLOCK, type Clock, addSeconds, newBookingReference } from '../common/clock';
import { conflict, DomainError, forbidden, ProviderError } from '../common/errors';
import { FlightsService } from '../flights/flights.service';
import { FLIGHT_PROVIDER, type FlightProvider, isFullyTicketed, type ProviderOrder } from '../flights/provider';
import { PassengersService } from '../passengers/passengers.service';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingsRepository, type BookingRow } from './bookings.repository';
import { bindingHash, consumeApprovalToken, mintApprovalToken, revokeApprovalTokens } from './approval-tokens';

export interface BookingView {
  id: string;
  reference: string;
  status: BookingStatus;
  statusLabel: string;
  isFinal: boolean;
  testMode: boolean;
  offer: Offer;
  price: { offerTotal: Money; serviceFee: Money; total: Money } | null;
  quoteExpiresAt: string | null;
  passengers: MaskedPassenger[];
  passengersRequired: Array<PassengerInput['type']>;
  airlineReference: string | null;
  tickets: Array<{ passengerIndex: number; number: string }>;
  failureReason: string | null;
  payment: { status: string; amount: Money } | null;
  timeline: Array<{ status: string; reason: string | null; at: string }>;
  createdAt: string;
}

export interface QuoteResult {
  booking: BookingView;
  approvalToken: string;
  approvalExpiresAt: string;
  priceChanged: { from: Money; to: Money } | null;
}

export interface ApproveResult {
  booking: BookingView;
  outcome: 'confirmed' | 'ticketing_pending' | 'checking' | 'payment_declined' | 'failed' | 'manual_review' | 'payment_pending';
  message: string;
}

const actorFor = (customerId: string) => `customer:${customerId}`;

function passengerTypesFor(offer: Offer): Array<PassengerInput['type']> {
  return offer.passengerTypes;
}

@Injectable()
export class BookingsService {
  private readonly log = new Logger(BookingsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(FLIGHT_PROVIDER) private readonly provider: FlightProvider,
    private readonly repo: BookingsRepository,
    private readonly flights: FlightsService,
    private readonly passengers: PassengersService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- read

  async getForCustomer(customerId: string, bookingId: string): Promise<BookingView> {
    const b = await this.repo.get(bookingId);
    if (b.customer_id !== customerId) throw forbidden();
    return this.view(b, actorFor(customerId));
  }

  async listForCustomer(customerId: string): Promise<BookingView[]> {
    const rows = await this.repo.listForCustomer(customerId);
    // Lists do not include passenger details (no decryption for list views).
    return Promise.all(rows.map((r) => this.view(r, actorFor(customerId), { includePassengers: false })));
  }

  // ---------------------------------------------------------------- draft + passengers

  async createDraft(customerId: string, offerId: string): Promise<BookingView> {
    const offer = await this.flights.getStoredOffer(offerId);
    if (new Date(offer.expiresAt).getTime() <= this.clock.now().getTime()) {
      throw new DomainError('OFFER_EXPIRED', 'This fare is no longer held. Please search again for current prices.');
    }
    const id = randomUUID();
    const lastSlice = offer.slices[offer.slices.length - 1]!;
    const firstDeparture = offer.slices[0]!.segments[0]!.departingAt.slice(0, 10);
    const lastTravel = lastSlice.segments[lastSlice.segments.length - 1]!.arrivingAt.slice(0, 10);
    await this.db.tx(async (c) => {
      await c.query(
        `INSERT INTO bookings (id, reference, customer_id, status, provider, offer_id, test_mode, first_departure_date, last_travel_date)
         VALUES ($1,$2,$3,'DRAFT',$4,$5,$6,$7,$8)`,
        [id, newBookingReference(), customerId, offer.provider, offer.id, offer.testMode, firstDeparture, lastTravel],
      );
      await c.query(`INSERT INTO booking_events (booking_id, from_status, to_status, reason, actor) VALUES ($1, NULL, 'DRAFT', 'offer_selected', $2)`, [id, actorFor(customerId)]);
    });
    return this.getForCustomer(customerId, id);
  }

  async savePassengers(customerId: string, bookingId: string, raw: unknown[]): Promise<BookingView> {
    const b = await this.repo.get(bookingId);
    if (b.customer_id !== customerId) throw forbidden();
    if (b.status !== 'DRAFT' && b.status !== 'PRICED') {
      throw conflict('BOOKING_LOCKED', 'Passenger details cannot be changed once payment has started.');
    }
    const offer = b.quoted_offer ?? (await this.flights.getStoredOffer(b.offer_id));
    const merged = await this.passengers.mergeKeptFields(bookingId, raw, actorFor(customerId));
    const parsed = this.passengers.validate(merged, {
      firstDepartureDate: b.first_departure_date ?? offer.slices[0]!.segments[0]!.departingAt.slice(0, 10),
      lastTravelDate: b.last_travel_date ?? offer.slices[0]!.segments[0]!.departingAt.slice(0, 10),
      passportRequired: offer.passengerIdentityDocumentsRequired,
      expectedTypes: passengerTypesFor(offer),
    });
    const purgeAfter = addSeconds(new Date(`${b.last_travel_date ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`), this.config.PASSENGER_RETENTION_DAYS * 86400);
    await this.db.tx(async (c) => {
      const locked = await this.repo.lock(bookingId, c);
      if (locked.status !== 'DRAFT' && locked.status !== 'PRICED') throw conflict('BOOKING_LOCKED', 'Passenger details cannot be changed once payment has started.');
      await this.passengers.replaceForBooking(c, bookingId, parsed, purgeAfter);
      // Any change to passengers invalidates the previous summary and approval.
      await revokeApprovalTokens(c, bookingId);
      await this.repo.transition(bookingId, locked.status, 'DRAFT', { actor: actorFor(customerId), reason: 'passengers_saved' }, c);
    });
    return this.getForCustomer(customerId, bookingId);
  }

  // ---------------------------------------------------------------- quote (summary + approval token)

  async quote(customerId: string, bookingId: string): Promise<QuoteResult> {
    const b = await this.repo.get(bookingId);
    if (b.customer_id !== customerId) throw forbidden();
    if (b.status !== 'DRAFT' && b.status !== 'PRICED') throw conflict('BOOKING_LOCKED', 'This booking is already being processed.');
    const original = await this.flights.getStoredOffer(b.offer_id);
    const expected = passengerTypesFor(original).length;
    if ((await this.passengers.count(bookingId)) !== expected) {
      throw new DomainError('PASSENGERS_MISSING', 'Please add all passenger details first.');
    }
    const previous = b.quoted_offer ?? original;
    const fresh = await this.flights.revalidate(b.offer_id);
    if (!fresh) {
      await this.repo.transition(bookingId, b.status, 'EXPIRED', { actor: 'system:quote', reason: 'offer_no_longer_available' });
      throw new DomainError('OFFER_UNAVAILABLE', 'This flight is no longer available at this fare. Please choose another option.', HttpStatus.GONE);
    }
    const fee = this.serviceFeeFor(fresh.totalAmount.currency);
    const total = fresh.totalAmount.amountMinor + fee;
    const now = this.clock.now();
    const quoteExpires = new Date(Math.min(addSeconds(now, this.config.QUOTE_TTL_SECONDS).getTime(), new Date(fresh.expiresAt).getTime()));
    const tokenExpires = new Date(Math.min(addSeconds(now, this.config.APPROVAL_TOKEN_TTL_SECONDS).getTime(), quoteExpires.getTime()));
    const priceChanged = sameMoney(previous.totalAmount, fresh.totalAmount) ? null : { from: previous.totalAmount, to: fresh.totalAmount };

    const token = await this.db.tx(async (c) => {
      const locked = await this.repo.lock(bookingId, c);
      if (locked.status !== 'DRAFT' && locked.status !== 'PRICED') throw conflict('BOOKING_LOCKED', 'This booking is already being processed.');
      await this.repo.transition(bookingId, locked.status, 'PRICED', {
        actor: actorFor(customerId),
        reason: priceChanged ? 'price_changed_on_revalidation' : 'revalidated',
        detail: priceChanged ? { from: priceChanged.from, to: priceChanged.to } : undefined,
        set: { quoted_offer: fresh, quote_expires_at: quoteExpires, total_minor: total, currency: fresh.totalAmount.currency, service_fee_minor: fee },
      }, c);
      const binding = bindingHash({ bookingId, offer: fresh, serviceFeeMinor: fee, totalMinor: total, currency: fresh.totalAmount.currency, passengerFingerprint: await this.passengers.fingerprint(bookingId, c) });
      return mintApprovalToken(c, bookingId, binding, tokenExpires);
    });
    return { booking: await this.getForCustomer(customerId, bookingId), approvalToken: token, approvalExpiresAt: tokenExpires.toISOString(), priceChanged };
  }

  // ---------------------------------------------------------------- approve → pay → order → capture

  async approveAndPay(customerId: string, bookingId: string, approvalToken: string, paymentMethodToken: string): Promise<ApproveResult> {
    const actor = actorFor(customerId);
    const b = await this.repo.get(bookingId);
    if (b.customer_id !== customerId) throw forbidden();
    if (b.status !== 'PRICED' || !b.quoted_offer || b.total_minor === null || !b.currency) {
      throw conflict('NOT_READY_FOR_APPROVAL', 'Please review the booking summary again before paying.');
    }
    const now = this.clock.now();
    if (!b.quote_expires_at || b.quote_expires_at.getTime() <= now.getTime()) {
      throw conflict('QUOTE_EXPIRED', 'The price hold has expired. Please review the latest price.');
    }

    // Last check with the airline immediately before taking money.
    const fresh = await this.flights.revalidate(b.offer_id);
    if (!fresh) {
      await this.repo.transition(bookingId, 'PRICED', 'EXPIRED', { actor: 'system:approve', reason: 'offer_no_longer_available' });
      throw new DomainError('OFFER_UNAVAILABLE', 'This flight is no longer available at this fare. You have not been charged.', HttpStatus.GONE);
    }
    if (!sameMoney(fresh.totalAmount, b.quoted_offer.totalAmount)) {
      await this.db.tx(async (c) => {
        await revokeApprovalTokens(c, bookingId);
        await this.repo.transition(bookingId, 'PRICED', 'PRICED', { actor: 'system:approve', reason: 'price_changed_before_payment', detail: { from: b.quoted_offer!.totalAmount, to: fresh.totalAmount }, set: { quote_expires_at: now } }, c);
      });
      throw conflict('PRICE_CHANGED', 'The airline changed the price. Please review the new price before paying. You have not been charged.', {
        from: b.quoted_offer.totalAmount,
        to: fresh.totalAmount,
      });
    }

    // Consume the approval token and move to APPROVED atomically.
    await this.db.tx(async (c) => {
      const locked = await this.repo.lock(bookingId, c);
      if (locked.status !== 'PRICED') throw conflict('NOT_READY_FOR_APPROVAL', 'This booking is already being processed.');
      const binding = bindingHash({
        bookingId,
        offer: locked.quoted_offer!,
        serviceFeeMinor: Number(locked.service_fee_minor),
        totalMinor: Number(locked.total_minor),
        currency: locked.currency!,
        passengerFingerprint: await this.passengers.fingerprint(bookingId, c),
      });
      const consumed = await consumeApprovalToken(c, bookingId, approvalToken, binding, now);
      if (consumed !== 'ok') {
        const messages: Record<string, string> = {
          invalid: 'This approval is not valid. Please review the summary and approve again.',
          expired: 'Your approval has expired. Please review the summary and approve again.',
          used: 'This approval has already been used.',
          binding_mismatch: 'Booking details changed after you approved. Please review the summary again.',
        };
        throw conflict(`APPROVAL_${consumed.toUpperCase()}`, messages[consumed]!);
      }
      await this.repo.transition(bookingId, 'PRICED', 'APPROVED', { actor, reason: 'customer_approved' }, c);
    });

    const amount: Money = { amountMinor: Number(b.total_minor), currency: b.currency };
    const attempt = (await this.payments.attemptsForBooking(bookingId)) + 1;
    const auth = await this.payments.authorize(bookingId, amount, paymentMethodToken, attempt);
    if (auth.status === 'declined') {
      await this.repo.transition(bookingId, 'APPROVED', 'PRICED', { actor: 'system:payments', reason: 'payment_declined', detail: { code: auth.declineCode }, set: { quote_expires_at: b.quote_expires_at } });
      return { booking: await this.getForCustomer(customerId, bookingId), outcome: 'payment_declined', message: `${auth.message} You have not been charged. You can review the summary and try another card.` };
    }
    if (auth.status !== 'authorized') {
      await this.repo.transition(bookingId, 'APPROVED', 'FAILED', { actor: 'system:payments', reason: `payment_${auth.status}`, set: { failure_reason: 'We could not confirm your payment.' } });
      await this.notifications.bookingFailed(bookingId);
      return { booking: await this.getForCustomer(customerId, bookingId), outcome: 'failed', message: 'We could not confirm your payment, so we did not book the flight. Any hold on your card will be released.' };
    }
    await this.repo.transition(bookingId, 'APPROVED', 'PAYMENT_AUTHORIZED', { actor: 'system:payments', reason: 'payment_authorized', detail: { paymentId: auth.paymentId } });
    return this.placeOrder(customerId, bookingId, auth.paymentId);
  }

  private async placeOrder(customerId: string, bookingId: string, paymentId: string): Promise<ApproveResult> {
    const b = await this.repo.transition(bookingId, 'PAYMENT_AUTHORIZED', 'ORDERING', { actor: 'system:orders', reason: 'order_requested' });
    const offer = b.quoted_offer!;
    let order: ProviderOrder;
    try {
      const passengers = await this.passengers.decryptForOrder(bookingId, 'system:orders');
      order = await this.provider.createOrder({ offer, passengers, amount: offer.totalAmount, bookingId, bookingReference: b.reference });
    } catch (err) {
      if (err instanceof ProviderError && err.kind === 'ambiguous') {
        this.log.warn(`order for ${bookingId} is ambiguous; reconciliation will resolve it`);
        await this.repo.transition(bookingId, 'ORDERING', 'ORDER_UNKNOWN', { actor: 'system:orders', reason: 'provider_timeout' });
        return { booking: await this.getForCustomer(customerId, bookingId), outcome: 'checking', message: b.test_mode ? 'We are confirming the result of your sandbox test booking. Please do not book again; we will update you shortly. No real airline reservation, no real ticket and no money charged.' : 'We are confirming your booking with the airline. Please do not book again; we will update you shortly.' };
      }
      const code = err instanceof ProviderError ? err.providerCode ?? err.kind : 'internal_error';
      await this.failAndRelease(bookingId, 'ORDERING', paymentId, `order_rejected:${code}`, 'The airline could not confirm this booking.');
      return { booking: await this.getForCustomer(customerId, bookingId), outcome: 'failed', message: 'The airline could not confirm this booking. You have not been charged and the hold on your card has been released.' };
    }
    return this.handleOrder(bookingId, 'ORDERING', order, paymentId).then(async (outcome) => ({
      booking: await this.getForCustomer(customerId, bookingId),
      ...outcome,
    }));
  }

  /** Apply a provider order result. Used by the live flow and by reconciliation. */
  private async handleOrder(bookingId: string, from: BookingStatus, order: ProviderOrder, paymentId: string): Promise<Pick<ApproveResult, 'outcome' | 'message'>> {
    const b = await this.repo.get(bookingId);
    const expected = b.quoted_offer!.totalAmount;
    if (order.status === 'cancelled' || !sameMoney(order.totalAmount, expected)) {
      await this.repo.transition(bookingId, from, 'MANUAL_REVIEW', { actor: 'system:orders', reason: order.status === 'cancelled' ? 'order_cancelled_by_provider' : 'order_amount_mismatch', set: { provider_order_id: order.providerOrderId, provider_booking_ref: order.bookingReference } });
      return { outcome: 'manual_review', message: 'Our support team needs to check this booking. We will contact you shortly.' };
    }
    const capture = await this.payments.capture(paymentId);
    const set = { provider_order_id: order.providerOrderId, provider_booking_ref: order.bookingReference, ticket_numbers: order.tickets };
    const sandbox = b.test_mode;
    if (capture !== 'captured') {
      // The airline holds the order (possibly already ticketed) but the money was not taken.
      // Never show success, never rebook, never auto-cancel: retry capture, tell the customer, alert support.
      await this.repo.transition(bookingId, from, 'PAYMENT_CAPTURE_PENDING', { actor: 'system:payments', reason: 'capture_failed_after_order', set });
      const delays = this.config.CAPTURE_RETRY_DELAYS_SECONDS;
      await this.payments.scheduleCaptureRetry(paymentId, delays.length ? addSeconds(this.clock.now(), delays[0]!) : null);
      await this.notifications.bookingOnHold(bookingId);
      await this.notifications.supportAlert(bookingId, this.config.SUPPORT_EMAIL, 'Payment capture failed after airline order', `Automatic capture retries scheduled: ${delays.length}. Do not cancel or rebook without checking the airline order.`);
      return {
        outcome: 'payment_pending',
        message: sandbox
          ? `Do not book again: the simulated payment could not be completed yet. ${SANDBOX_HELD_TEXT} We are retrying and support has been notified.`
          : 'Your reservation is held, but we could not complete the payment yet. Do not book again – we are retrying and our support team has been notified.',
      };
    }
    return this.afterCapture(bookingId, from, order, set);
  }

  /** Payment is captured: confirm if ticketed, otherwise wait for tickets. */
  private async afterCapture(bookingId: string, from: BookingStatus, order: ProviderOrder, set: Record<string, unknown>): Promise<Pick<ApproveResult, 'outcome' | 'message'>> {
    const sandbox = (await this.repo.get(bookingId)).test_mode;
    if (isFullyTicketed(order)) {
      await this.repo.transition(bookingId, from, 'CONFIRMED', { actor: 'system:orders', reason: 'ticketed', set });
      await this.notifications.bookingConfirmed(bookingId);
      return {
        outcome: 'confirmed',
        message: sandbox ? SANDBOX_COMPLETED_TEXT : 'Your booking is confirmed and ticketed.',
      };
    }
    await this.repo.transition(bookingId, from, 'TICKETING_PENDING', { actor: 'system:orders', reason: 'awaiting_tickets', set });
    return {
      outcome: 'ticketing_pending',
      message: sandbox
        ? 'Sandbox booking created. Waiting for the test ticket reference. No real ticket issued and no money charged.'
        : 'The airline has accepted your booking. We are waiting for ticket numbers and will email you as soon as they are issued.',
    };
  }

  private async failAndRelease(bookingId: string, from: BookingStatus, paymentId: string, reason: string, customerReason: string) {
    const released = await this.payments.voidPayment(paymentId);
    if (released === 'failed') {
      await this.repo.transition(bookingId, from, 'MANUAL_REVIEW', { actor: 'system:payments', reason: `${reason};void_failed`, set: { failure_reason: customerReason } });
      return;
    }
    await this.repo.transition(bookingId, from, 'FAILED', { actor: 'system:orders', reason, set: { failure_reason: customerReason } });
    await this.notifications.bookingFailed(bookingId);
  }

  // ---------------------------------------------------------------- reconciliation

  /** Resolve one non-terminal booking. Safe to run repeatedly and concurrently with itself. */
  async reconcile(bookingId: string): Promise<BookingStatus> {
    const b = await this.repo.get(bookingId);
    const ageSeconds = (this.clock.now().getTime() - b.updated_at.getTime()) / 1000;
    const payment = await this.payments.latestForBooking(bookingId);
    try {
      switch (b.status) {
        case 'ORDERING':
        case 'ORDER_UNKNOWN': {
          if (b.status === 'ORDERING' && ageSeconds < 120) return b.status; // still in flight
          const from = b.status === 'ORDERING' ? await this.repo.transition(bookingId, 'ORDERING', 'ORDER_UNKNOWN', { actor: 'system:reconcile', reason: 'stale_ordering' }).then(() => 'ORDER_UNKNOWN' as const) : 'ORDER_UNKNOWN' as const;
          const names = await this.passengers.familyNames(bookingId, 'system:reconcile');
          const order = await this.provider.findOrderForBooking({ bookingId, familyNames: names });
          if (order) {
            await this.handleOrder(bookingId, from, order, payment!.id);
          } else if (b.status === 'ORDER_UNKNOWN' && ageSeconds > 10 * 60) {
            // A stale ORDERING booking was just moved to ORDER_UNKNOWN above, which restarts the
            // 10-minute window: the airline may still be processing it, so never release early.
            // No order after the provider's processing window: it was not created. Release the money.
            await this.failAndRelease(bookingId, from, payment!.id, 'order_not_found_after_timeout', 'The airline did not confirm this booking.');
          }
          break;
        }
        case 'TICKETING_PENDING': {
          const order = b.provider_order_id ? await this.provider.getOrder(b.provider_order_id) : null;
          if (order && isFullyTicketed(order)) {
            await this.repo.transition(bookingId, 'TICKETING_PENDING', 'CONFIRMED', { actor: 'system:reconcile', reason: 'ticketed', set: { ticket_numbers: order.tickets, provider_booking_ref: order.bookingReference } });
            await this.notifications.bookingConfirmed(bookingId);
          } else if (ageSeconds > this.config.TICKETING_SLA_MINUTES * 60 || order?.status === 'cancelled') {
            await this.repo.transition(bookingId, 'TICKETING_PENDING', 'MANUAL_REVIEW', { actor: 'system:reconcile', reason: order ? 'ticketing_sla_exceeded' : 'order_missing' });
          }
          break;
        }
        case 'PAYMENT_CAPTURE_PENDING': {
          if (!payment || !payment.next_capture_at || payment.next_capture_at.getTime() > this.clock.now().getTime()) break;
          const result = await this.payments.capture(payment.id);
          if (result === 'captured') {
            await this.payments.scheduleCaptureRetry(payment.id, null);
            const order = b.provider_order_id ? await this.provider.getOrder(b.provider_order_id) : null;
            if (order) {
              await this.afterCapture(bookingId, 'PAYMENT_CAPTURE_PENDING', order, { ticket_numbers: order.tickets, provider_booking_ref: order.bookingReference });
            } else {
              await this.repo.transition(bookingId, 'PAYMENT_CAPTURE_PENDING', 'MANUAL_REVIEW', { actor: 'system:reconcile', reason: 'captured_but_order_missing' });
              await this.notifications.supportAlert(bookingId, this.config.SUPPORT_EMAIL, 'Payment captured but airline order not found', 'Action required: check the airline order and refund if needed.');
            }
            break;
          }
          const delays = this.config.CAPTURE_RETRY_DELAYS_SECONDS;
          const done = (payment.capture_attempts ?? 0); // attempts already recorded before this one
          const nextDelay = delays[done];
          const attempts = await this.payments.scheduleCaptureRetry(payment.id, nextDelay ? addSeconds(this.clock.now(), nextDelay) : null);
          if (!nextDelay) {
            // Founder Decision A (19 Dec 2026): keep the airline order, MANUAL_REVIEW, tell the customer
            // payment has not completed, alert support. No automatic cancellation and no automatic
            // attempt with another payment method; support handles it under airline/provider rules.
            await this.repo.transition(bookingId, 'PAYMENT_CAPTURE_PENDING', 'MANUAL_REVIEW', {
              actor: 'system:reconcile',
              reason: 'capture_retries_exhausted',
              detail: { attempts },
              set: {
                failure_reason: b.test_mode
                  ? `Payment has not completed. ${SANDBOX_HELD_TEXT} Our support team will contact you.`
                  : 'Payment has not completed. Your reservation is still held with the airline; our support team will contact you. Please do not book again.',
              },
            });
            await this.notifications.paymentNotCompleted(bookingId);
            await this.notifications.supportAlert(bookingId, this.config.SUPPORT_EMAIL, 'ACTION REQUIRED: capture still failing after all retries', `Capture attempts recorded: ${attempts}. Policy (Decision A): the airline order is kept and has NOT been cancelled, and no other payment method has been tried. Contact the customer; any alternative payment or cancellation is handled by authorised support under the airline and provider rules.`);
          }
          break;
        }
        case 'APPROVED':
        case 'PAYMENT_AUTHORIZED': {
          // Process crashed between steps before any order was requested: release and fail.
          if (ageSeconds < 120) return b.status;
          if (payment) await this.payments.voidPayment(payment.id);
          await this.repo.transition(bookingId, b.status, 'FAILED', { actor: 'system:reconcile', reason: 'stale_before_order', set: { failure_reason: 'The booking was interrupted before it reached the airline.' } });
          await this.notifications.bookingFailed(bookingId);
          break;
        }
        case 'DRAFT':
        case 'PRICED':
          if (ageSeconds > 24 * 3600) {
            await this.repo.transition(bookingId, b.status, 'EXPIRED', { actor: 'system:reconcile', reason: 'abandoned' });
          }
          break;
        default:
          break;
      }
    } catch (err) {
      if (err instanceof ProviderError) {
        this.log.warn(`reconcile ${bookingId}: provider ${err.kind}; will retry`);
      } else if (!(err instanceof DomainError)) {
        throw err;
      }
    }
    return (await this.repo.get(bookingId)).status;
  }

  async reconcileAll(): Promise<number> {
    const stale = await this.repo.findStale(['ORDERING', 'ORDER_UNKNOWN', 'TICKETING_PENDING', 'PAYMENT_CAPTURE_PENDING', 'APPROVED', 'PAYMENT_AUTHORIZED', 'DRAFT', 'PRICED'], 30);
    for (const b of stale) await this.reconcile(b.id);
    await this.payments.resolveUnknown();
    return stale.length;
  }

  // ---------------------------------------------------------------- helpers

  private serviceFeeFor(currency: string): number {
    // Decision 6 (revenue model) is still open; the fee defaults to 0 and is shown as its own line.
    return currency === 'AED' ? this.config.SERVICE_FEE_MINOR : 0;
  }

  private async view(b: BookingRow, actor: string, opts: { includePassengers?: boolean } = {}): Promise<BookingView> {
    const offer = b.quoted_offer ?? (await this.flights.getStoredOffer(b.offer_id));
    const payment = await this.payments.latestForBooking(b.id);
    const events = await this.repo.events(b.id);
    const fee = Number(b.service_fee_minor);
    return {
      id: b.id,
      reference: b.reference,
      status: b.status,
      statusLabel: statusLabel(b.status, b.test_mode),
      isFinal: TERMINAL_STATUSES.includes(b.status),
      testMode: b.test_mode,
      offer,
      price:
        b.total_minor !== null && b.currency
          ? { offerTotal: offer.totalAmount, serviceFee: { amountMinor: fee, currency: b.currency }, total: { amountMinor: Number(b.total_minor), currency: b.currency } }
          : null,
      quoteExpiresAt: b.quote_expires_at?.toISOString() ?? null,
      passengers: opts.includePassengers === false ? [] : await this.passengers.maskedForBooking(b.id, actor),
      passengersRequired: passengerTypesFor(offer),
      airlineReference: b.status === 'CONFIRMED' || b.status === 'TICKETING_PENDING' ? b.provider_booking_ref : null,
      tickets: b.status === 'CONFIRMED' ? (b.ticket_numbers ?? []) : [],
      failureReason: b.failure_reason,
      payment: payment ? { status: payment.status, amount: { amountMinor: Number(payment.amount_minor), currency: payment.currency } } : null,
      timeline: events.map((e) => ({ status: e.to_status, reason: e.reason, at: e.created_at.toISOString() })),
      createdAt: b.created_at.toISOString(),
    };
  }
}
