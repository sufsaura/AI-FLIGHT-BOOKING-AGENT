import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { formatMoney, type Offer } from '@afb/shared';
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
    const b = await this.db.one<{ reference: string; customer_id: string; quoted_offer: Offer; total_minor: string; currency: string; provider_booking_ref: string; ticket_numbers: Array<{ number: string }> }>(
      'SELECT reference, customer_id, quoted_offer, total_minor, currency, provider_booking_ref, ticket_numbers FROM bookings WHERE id = $1',
      [bookingId],
    );
    if (!b) return;
    const route = b.quoted_offer.slices.map((s) => `${s.origin} → ${s.destination}`).join(', ');
    const body = [
      `Your booking ${b.reference} is confirmed.`,
      `Route: ${route}`,
      `Airline reference: ${b.provider_booking_ref}`,
      `E-ticket numbers: ${(b.ticket_numbers ?? []).map((t) => t.number).join(', ')}`,
      `Total paid: ${formatMoney({ amountMinor: Number(b.total_minor), currency: b.currency })}`,
      '',
      'SANDBOX TEST BOOKING – this is not a real ticket.',
    ].join('\n');
    await this.enqueue('booking_confirmed', b.customer_id, bookingId, `Booking confirmed – ${b.reference}`, body);
  }

  async bookingFailed(bookingId: string) {
    const b = await this.db.one<{ reference: string; customer_id: string; failure_reason: string | null }>(
      'SELECT reference, customer_id, failure_reason FROM bookings WHERE id = $1',
      [bookingId],
    );
    if (!b) return;
    const body = `We could not complete booking ${b.reference}. ${b.failure_reason ?? ''}\nYou have not been charged. Any temporary hold on your card will be released by your bank.\n\nSANDBOX TEST MESSAGE.`;
    await this.enqueue('booking_failed', b.customer_id, bookingId, `Booking not completed – ${b.reference}`, body);
  }

  private async enqueue(kind: string, customerId: string, bookingId: string, subject: string, body: string) {
    const c = await this.db.one<{ email_enc: string }>('SELECT email_enc FROM customers WHERE id = $1', [customerId]);
    if (!c) return;
    // Re-encrypt for the outbox row so its ciphertext is bound to that row.
    const email = this.cipher.decrypt(c.email_enc, `${customerId}:email`);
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
