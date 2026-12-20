import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { formatMoney, type Offer, SANDBOX_COMPLETED_TEXT, SANDBOX_HELD_TEXT } from '@afb/shared';
import { DB, Database } from '../database/db';
import { FIELD_CIPHER, type FieldCipher } from '../crypto/field-cipher';

/** Delivery boundary. Production: Amazon SES. Phase 1: log-only sender. */
export interface EmailSender {
  send(to: string, subject: string, body: string): Promise<void>;
}
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

export class LogOnlyEmailSender implements EmailSender {
  private readonly log = new Logger('EmailSender');
  readonly sent: Array<{ subject: string }> = [];
  async send(_to: string, subject: string): Promise<void> {
    // Never log the recipient or body: they contain personal data.
    this.sent.push({ subject });
    this.log.log(`[sandbox] email queued for delivery: "${subject}"`);
  }
}

/**
 * Transactional notifications via an outbox: the message is written in the database first, then
 * delivered by the worker, so a crash never loses or double-sends a confirmation.
 */
@Injectable()
export class NotificationsService {
  private readonly log = new Logger(NotificationsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(FIELD_CIPHER) private readonly cipher: FieldCipher,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  async bookingConfirmed(bookingId: string) {
    const b = await this.db.one<{ reference: string; customer_id: string; quoted_offer: Offer; total_minor: string; currency: string; provider_booking_ref: string; ticket_numbers: Array<{ number: string }>; test_mode: boolean }>(
      'SELECT reference, customer_id, quoted_offer, total_minor, currency, provider_booking_ref, ticket_numbers, test_mode FROM bookings WHERE id = $1',
      [bookingId],
    );
    if (!b) return;
    const route = b.quoted_offer.slices.map((s) => `${s.origin} → ${s.destination}`).join(', ');
    const total = formatMoney({ amountMinor: Number(b.total_minor), currency: b.currency });
    const tickets = (b.ticket_numbers ?? []).map((t) => t.number).join(', ');
    const body = b.test_mode
      ? [
          SANDBOX_COMPLETED_TEXT,
          `Booking reference: ${b.reference}`,
          `Route: ${route}`,
          `Test booking reference: ${b.provider_booking_ref}`,
          `Test ticket reference: ${tickets}`,
          `Simulated payment successful: ${total}`,
          '',
          'This is a sandbox booking. It is not an airline ticket and cannot be used to travel.',
        ]
      : [`Your booking ${b.reference} is confirmed.`, `Route: ${route}`, `Airline reference: ${b.provider_booking_ref}`, `E-ticket numbers: ${tickets}`, `Total paid: ${total}`];
    const subject = b.test_mode ? `Sandbox booking completed – ${b.reference} (no real ticket)` : `Booking confirmed – ${b.reference}`;
    await this.enqueue('booking_confirmed', b.customer_id, bookingId, subject, body.join('\n'));
  }

  async bookingFailed(bookingId: string) {
    const b = await this.db.one<{ reference: string; customer_id: string; failure_reason: string | null; test_mode: boolean }>(
      'SELECT reference, customer_id, failure_reason, test_mode FROM bookings WHERE id = $1',
      [bookingId],
    );
    if (!b) return;
    const body = b.test_mode
      ? `We could not complete sandbox test booking ${b.reference}. ${b.failure_reason ?? ''}\nThe simulated payment hold has been released. No real airline reservation was made, no real ticket was issued and no money was charged.`
      : `We could not complete booking ${b.reference}. ${b.failure_reason ?? ''}\nYou have not been charged. Any temporary hold on your card will be released by your bank.`;
    await this.enqueue('booking_failed', b.customer_id, bookingId, `${b.test_mode ? 'Sandbox booking' : 'Booking'} not completed – ${b.reference}`, body);
  }

  /** The airline order exists but the payment could not be taken: tell the customer not to rebook. */
  async bookingOnHold(bookingId: string) {
    const b = await this.db.one<{ reference: string; customer_id: string; test_mode: boolean }>('SELECT reference, customer_id, test_mode FROM bookings WHERE id = $1', [bookingId]);
    if (!b) return;
    const body = b.test_mode
      ? [
          `The simulated payment for sandbox test booking ${b.reference} could not be completed yet.`,
          SANDBOX_HELD_TEXT,
          'We are retrying automatically and our support team has been notified. You will receive another message as soon as it is resolved.',
        ].join('\n')
      : [
          `Your reservation ${b.reference} is held with the airline, but we could not complete the payment yet.`,
          'Please do not book this trip again. We are retrying automatically and our support team has been notified.',
          'You will receive another message as soon as it is resolved. Your booking is not complete until then.',
        ].join('\n');
    await this.enqueue('booking_on_hold', b.customer_id, bookingId, b.test_mode ? `Sandbox test booking ${b.reference} – simulated payment not completed (no real reservation)` : `Reservation held – payment not completed – ${b.reference}`, body);
  }

  /** Decision A: automatic capture retries are exhausted; the booking is now with support. */
  async paymentNotCompleted(bookingId: string) {
    const b = await this.db.one<{ reference: string; customer_id: string; test_mode: boolean }>('SELECT reference, customer_id, test_mode FROM bookings WHERE id = $1', [bookingId]);
    if (!b) return;
    const body = b.test_mode
      ? [
          `We could not complete the simulated payment for sandbox test booking ${b.reference}, and the test booking is not complete.`,
          SANDBOX_HELD_TEXT,
          'The test booking has not been cancelled and no other payment method has been tried. Our support team will contact you about the next step.',
        ].join('\n')
      : [
          `We could not complete the payment for ${b.reference}, and your booking is not complete.`,
          'Your reservation is still held with the airline. We have not cancelled it and we have not charged any other payment method.',
          'Our support team will contact you to arrange the next step. Please do not book this trip again.',
        ].join('\n');
    await this.enqueue('booking_payment_not_completed', b.customer_id, bookingId, `${b.test_mode ? 'Sandbox booking' : 'Booking'} ${b.reference} – payment not completed, support will contact you`, body);
  }

  /** Human escalation to the support mailbox. Contains no passenger personal data. */
  async supportAlert(bookingId: string, supportEmail: string, headline: string, detail: string) {
    const b = await this.db.one<{ reference: string; status: string; provider_booking_ref: string | null; test_mode: boolean }>(
      'SELECT reference, status, provider_booking_ref, test_mode FROM bookings WHERE id = $1',
      [bookingId],
    );
    if (!b) return;
    const body = [
      b.test_mode ? 'SANDBOX TEST BOOKING – mock flight provider and simulated payment. No real airline reservation exists, no real ticket was issued and no money was charged. References below are test references.' : '',
      headline,
      `Booking: ${b.reference} (id ${bookingId})`,
      `Status: ${b.status}`,
      `${b.test_mode ? 'Test (mock provider) booking reference' : 'Airline booking reference'}: ${b.provider_booking_ref ?? 'none'}`,
      detail,
    ].filter(Boolean).join('\n');
    await this.enqueueTo('support_alert', supportEmail, bookingId, `[Support]${b.test_mode ? ' [SANDBOX]' : ''} ${headline} – ${b.reference}`, body);
  }

  private async enqueue(kind: string, customerId: string, bookingId: string, subject: string, body: string) {
    const c = await this.db.one<{ email_enc: string }>('SELECT email_enc FROM customers WHERE id = $1', [customerId]);
    if (!c) return;
    // Re-encrypt for the outbox row so its ciphertext is bound to that row.
    await this.enqueueTo(kind, this.cipher.decrypt(c.email_enc, `${customerId}:email`), bookingId, subject, body);
  }

  private async enqueueTo(kind: string, email: string, bookingId: string, subject: string, body: string) {
    const id = randomUUID();
    await this.db.query(
      'INSERT INTO outbox (id, kind, recipient_enc, subject, body, booking_id) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, kind, this.cipher.encrypt(email, `${id}:recipient`), subject, body, bookingId],
    );
  }

  /** Deliver pending outbox messages. Called by the worker. */
  async deliverPending(limit = 20): Promise<number> {
    const rows = await this.db.query<{ id: string; recipient_enc: string; subject: string; body: string; attempts: number }>(
      `SELECT id, recipient_enc, subject, body, attempts FROM outbox WHERE status = 'PENDING' ORDER BY created_at LIMIT $1`,
      [limit],
    );
    let sent = 0;
    for (const m of rows.rows) {
      try {
        await this.sender.send(this.cipher.decrypt(m.recipient_enc, `${m.id}:recipient`), m.subject, m.body);
        await this.db.query(`UPDATE outbox SET status = 'SENT', sent_at = now(), attempts = attempts + 1 WHERE id = $1`, [m.id]);
        sent++;
      } catch (err) {
        this.log.warn(`outbox ${m.id} delivery failed: ${(err as Error).message}`);
        await this.db.query(`UPDATE outbox SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= 5 THEN 'FAILED' ELSE 'PENDING' END WHERE id = $1`, [m.id]);
      }
    }
    return sent;
  }
}
