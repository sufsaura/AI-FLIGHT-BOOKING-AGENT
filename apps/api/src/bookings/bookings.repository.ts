import { Inject, Injectable } from '@nestjs/common';
import { type BookingStatus, canTransition, type Offer } from '@afb/shared';
import { DB, Database, type Queryable } from '../database/db';
import { conflict, notFound } from '../common/errors';

export interface BookingRow extends Record<string, unknown> {
  id: string;
  reference: string;
  customer_id: string;
  status: BookingStatus;
  provider: string;
  offer_id: string;
  quoted_offer: Offer | null;
  quote_expires_at: Date | null;
  service_fee_minor: string;
  total_minor: string | null;
  currency: string | null;
  provider_order_id: string | null;
  provider_booking_ref: string | null;
  ticket_numbers: Array<{ passengerIndex: number; number: string }> | null;
  failure_reason: string | null;
  version: number;
  test_mode: boolean;
  first_departure_date: string | null;
  last_travel_date: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface TransitionOptions {
  reason?: string;
  detail?: Record<string, unknown>;
  actor: string;
  set?: Partial<{
    quoted_offer: Offer | null;
    quote_expires_at: Date | null;
    total_minor: number | null;
    currency: string | null;
    service_fee_minor: number;
    provider_order_id: string | null;
    provider_booking_ref: string | null;
    ticket_numbers: Array<{ passengerIndex: number; number: string }> | null;
    failure_reason: string | null;
  }>;
}

const SETTABLE = new Set(['quoted_offer', 'quote_expires_at', 'total_minor', 'currency', 'service_fee_minor', 'provider_order_id', 'provider_booking_ref', 'ticket_numbers', 'failure_reason']);

@Injectable()
export class BookingsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async get(id: string, client: Queryable = this.db.pool): Promise<BookingRow> {
    const r = await client.query<BookingRow>('SELECT * FROM bookings WHERE id = $1', [id]);
    if (!r.rows[0]) throw notFound('Booking');
    return r.rows[0];
  }

  async lock(id: string, client: Queryable): Promise<BookingRow> {
    const r = await client.query<BookingRow>('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
    if (!r.rows[0]) throw notFound('Booking');
    return r.rows[0];
  }

  /**
   * The only way a booking's status changes. Validates the transition against the shared table,
   * uses the expected current status as a compare-and-set guard, and writes the event in the same
   * statement batch (caller provides the transaction when atomicity with other writes is needed).
   */
  async transition(id: string, from: BookingStatus, to: BookingStatus, opts: TransitionOptions, client: Queryable = this.db.pool): Promise<BookingRow> {
    if (!canTransition(from, to)) throw new Error(`Illegal booking transition ${from} → ${to}`);
    const sets: string[] = ['status = $3', 'version = version + 1', 'updated_at = now()'];
    const params: unknown[] = [id, from, to];
    for (const [k, v] of Object.entries(opts.set ?? {})) {
      if (!SETTABLE.has(k)) throw new Error(`Column ${k} is not settable`);
      params.push(k === 'quoted_offer' || k === 'ticket_numbers' ? (v === null ? null : JSON.stringify(v)) : v);
      sets.push(`${k} = $${params.length}`);
    }
    const r = await client.query<BookingRow>(`UPDATE bookings SET ${sets.join(', ')} WHERE id = $1 AND status = $2 RETURNING *`, params);
    if (!r.rows[0]) throw conflict('BOOKING_STATE_CHANGED', 'This booking was updated elsewhere. Please refresh.');
    await client.query(
      'INSERT INTO booking_events (booking_id, from_status, to_status, reason, detail, actor) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, from, to, opts.reason ?? null, opts.detail ?? null, opts.actor],
    );
    return r.rows[0];
  }

  async events(id: string) {
    const r = await this.db.query<{ from_status: string | null; to_status: string; reason: string | null; created_at: Date }>(
      'SELECT from_status, to_status, reason, created_at FROM booking_events WHERE booking_id = $1 ORDER BY id',
      [id],
    );
    return r.rows;
  }

  async listForCustomer(customerId: string): Promise<BookingRow[]> {
    const r = await this.db.query<BookingRow>('SELECT * FROM bookings WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100', [customerId]);
    return r.rows;
  }

  async findStale(statuses: BookingStatus[], olderThanSeconds: number): Promise<BookingRow[]> {
    const r = await this.db.query<BookingRow>(
      `SELECT * FROM bookings WHERE status = ANY($1) AND updated_at < now() - make_interval(secs => $2) ORDER BY updated_at LIMIT 100`,
      [statuses, olderThanSeconds],
    );
    return r.rows;
  }
}
