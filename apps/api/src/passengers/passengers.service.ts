import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type MaskedPassenger,
  maskEmail,
  maskTail,
  type PassengerInput,
  PassengerInputSchema,
  validatePassengerForTrip,
} from '@afb/shared';
import type { PoolClient } from 'pg';
import { DB, Database, type Queryable } from '../database/db';
import { DomainError } from '../common/errors';
import { FIELD_CIPHER, type FieldCipher } from '../crypto/field-cipher';
import { AuditService } from '../audit/audit.service';

interface PassengerRow extends Record<string, unknown> {
  id: string;
  booking_id: string;
  position: number;
  type: PassengerInput['type'];
  title: PassengerInput['title'];
  given_name_enc: string;
  family_name_enc: string;
  gender_enc: string;
  born_on_enc: string;
  email_enc: string;
  phone_enc: string;
  passport_enc: string | null;
}

export interface TripRules {
  firstDepartureDate: string;
  lastTravelDate: string;
  passportRequired: boolean;
  expectedTypes: PassengerInput['type'][]; // in offer order
}

/**
 * Passenger vault. Plaintext exists only in memory, briefly: when validating input, when
 * returning a masked view, and when the bookings module creates the provider order.
 */
@Injectable()
export class PassengersService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(FIELD_CIPHER) private readonly cipher: FieldCipher,
    private readonly audit: AuditService,
  ) {}

  /** Validate a full passenger list against the trip. Throws with per-passenger problems. */
  validate(raw: unknown[], rules: TripRules): PassengerInput[] {
    if (!Array.isArray(raw) || raw.length !== rules.expectedTypes.length) {
      throw new DomainError('PASSENGERS_INVALID', `This booking needs exactly ${rules.expectedTypes.length} passenger(s).`);
    }
    const problems: Record<number, string[]> = {};
    const parsed: PassengerInput[] = [];
    raw.forEach((p, i) => {
      const r = PassengerInputSchema.safeParse(p);
      if (!r.success) {
        problems[i] = r.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`);
        return;
      }
      const issues = validatePassengerForTrip(r.data, rules);
      if (r.data.type !== rules.expectedTypes[i]) issues.push(`Passenger ${i + 1} must be ${rules.expectedTypes[i]!.replace(/_/g, ' ')}`);
      if (issues.length) problems[i] = issues;
      parsed.push(r.data);
    });
    if (Object.keys(problems).length) {
      throw new DomainError('PASSENGERS_INVALID', 'Please correct the highlighted passenger details.', 422, { problems });
    }
    return parsed;
  }

  /** Replace all passengers on a booking (inside the caller's transaction). */
  async replaceForBooking(client: PoolClient, bookingId: string, passengers: PassengerInput[], purgeAfter: Date): Promise<void> {
    await client.query('DELETE FROM passengers WHERE booking_id = $1', [bookingId]);
    for (const [position, p] of passengers.entries()) {
      const id = randomUUID();
      const enc = (field: string, value: string) => this.cipher.encrypt(value, `${id}:${field}`);
      await client.query(
        `INSERT INTO passengers (id, booking_id, position, type, title, given_name_enc, family_name_enc, gender_enc, born_on_enc,
           email_enc, phone_enc, passport_enc, key_id, purge_after)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          id, bookingId, position, p.type, p.title,
          enc('given_name', p.givenName.toUpperCase()), enc('family_name', p.familyName.toUpperCase()),
          enc('gender', p.gender), enc('born_on', p.bornOn), enc('email', p.email), enc('phone', p.phoneNumber),
          p.passport ? enc('passport', JSON.stringify({ ...p.passport, number: p.passport.number.toUpperCase() })) : null,
          this.cipher.keyId, purgeAfter,
        ],
      );
    }
  }

  private decryptRow(row: PassengerRow): PassengerInput {
    const dec = (field: string, value: string) => this.cipher.decrypt(value, `${row.id}:${field}`);
    return {
      type: row.type,
      title: row.title,
      givenName: dec('given_name', row.given_name_enc),
      familyName: dec('family_name', row.family_name_enc),
      gender: dec('gender', row.gender_enc) as 'm' | 'f',
      bornOn: dec('born_on', row.born_on_enc),
      email: dec('email', row.email_enc),
      phoneNumber: dec('phone', row.phone_enc),
      passport: row.passport_enc ? JSON.parse(dec('passport', row.passport_enc)) : undefined,
    };
  }

  /**
   * Editing after review: the browser never receives contact or passport values, so an edited
   * passenger may leave them blank together with `existingPassengerId`. Blank sensitive fields are
   * then taken from that stored passenger (same booking only). Audited.
   */
  async mergeKeptFields(bookingId: string, raw: unknown[], actor: string): Promise<unknown[]> {
    if (!Array.isArray(raw)) return raw;
    const wanted = raw.some((p) => p && typeof p === 'object' && 'existingPassengerId' in p);
    if (!wanted) return raw;
    const rows = await this.db.query<PassengerRow>('SELECT * FROM passengers WHERE booking_id = $1', [bookingId]);
    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    let used = 0;
    const merged = raw.map((p) => {
      if (!p || typeof p !== 'object') return p;
      const { existingPassengerId, ...rest } = p as Record<string, unknown>;
      const row = typeof existingPassengerId === 'string' ? byId.get(existingPassengerId) : undefined;
      if (!row) return rest;
      const old = this.decryptRow(row);
      used++;
      const blank = (v: unknown) => v === undefined || v === null || v === '';
      return {
        ...rest,
        email: blank(rest.email) ? old.email : rest.email,
        phoneNumber: blank(rest.phoneNumber) ? old.phoneNumber : rest.phoneNumber,
        passport: blank(rest.passport) || blank((rest.passport as { number?: string } | undefined)?.number) ? old.passport : rest.passport,
      };
    });
    if (used) await this.audit.record({ actor, action: 'passenger.decrypt', subject: `booking:${bookingId}`, purpose: 'passenger_edit_keep_existing', detail: { count: used } });
    return merged;
  }

  /** Full plaintext, for provider order creation only. Audited. */
  async decryptForOrder(bookingId: string, actor: string, client: Queryable = this.db.pool): Promise<PassengerInput[]> {
    const rows = await client.query<PassengerRow>('SELECT * FROM passengers WHERE booking_id = $1 ORDER BY position', [bookingId]);
    await this.audit.record({ actor, action: 'passenger.decrypt', subject: `booking:${bookingId}`, purpose: 'provider_order_creation', detail: { count: rows.rowCount } }, client);
    return rows.rows.map((r) => this.decryptRow(r));
  }

  /** Family names only, for reconciliation lookups at the provider. Audited. */
  async familyNames(bookingId: string, actor: string): Promise<string[]> {
    const rows = await this.db.query<PassengerRow>('SELECT * FROM passengers WHERE booking_id = $1 ORDER BY position', [bookingId]);
    await this.audit.record({ actor, action: 'passenger.decrypt', subject: `booking:${bookingId}`, purpose: 'reconciliation_lookup', detail: { fields: ['family_name'] } });
    return rows.rows.map((r) => this.cipher.decrypt(r.family_name_enc, `${r.id}:family_name`));
  }

  /** Masked view for the booking owner. Names and DOB are shown so the customer can verify them. */
  async maskedForBooking(bookingId: string, actor: string): Promise<MaskedPassenger[]> {
    const rows = await this.db.query<PassengerRow>('SELECT * FROM passengers WHERE booking_id = $1 ORDER BY position', [bookingId]);
    if (rows.rowCount) {
      await this.audit.record({ actor, action: 'passenger.view_masked', subject: `booking:${bookingId}`, purpose: 'customer_review' });
    }
    return rows.rows.map((r) => {
      const p = this.decryptRow(r);
      return {
        id: r.id,
        type: p.type,
        title: p.title,
        givenName: p.givenName,
        familyName: p.familyName,
        gender: p.gender,
        bornOn: p.bornOn,
        emailMasked: maskEmail(p.email),
        phoneMasked: maskTail(p.phoneNumber, 3),
        passportMasked: p.passport ? maskTail(p.passport.number) : null,
        passportExpiresOn: p.passport?.expiresOn ?? null,
      };
    });
  }

  async count(bookingId: string, client: Queryable = this.db.pool): Promise<number> {
    const r = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM passengers WHERE booking_id = $1', [bookingId]);
    return Number(r.rows[0]?.n ?? 0);
  }

  /** Stable fingerprint of the passenger set, used in the approval-token binding. */
  async fingerprint(bookingId: string, client: Queryable = this.db.pool): Promise<string> {
    const r = await client.query<{ id: string; given_name_enc: string; family_name_enc: string; born_on_enc: string; passport_enc: string | null }>(
      'SELECT id, given_name_enc, family_name_enc, born_on_enc, passport_enc FROM passengers WHERE booking_id = $1 ORDER BY position',
      [bookingId],
    );
    // Ciphertexts change on every write, so any edit changes the fingerprint.
    return r.rows.map((x) => `${x.id}|${x.given_name_enc}|${x.family_name_enc}|${x.born_on_enc}|${x.passport_enc ?? ''}`).join('\n');
  }

  /** Retention: delete passenger data past its purge date. Returns rows removed. */
  async purgeExpired(now: Date): Promise<number> {
    const r = await this.db.query('DELETE FROM passengers WHERE purge_after IS NOT NULL AND purge_after < $1', [now]);
    if (r.rowCount) await this.audit.record({ actor: 'system:retention', action: 'passenger.purge', detail: { count: r.rowCount } });
    return r.rowCount ?? 0;
  }
}
