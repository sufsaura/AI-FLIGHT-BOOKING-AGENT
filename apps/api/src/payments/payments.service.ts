import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Money } from '@afb/shared';
import { DB, Database } from '../database/db';
import { AuditService } from '../audit/audit.service';
import { PAYMENT_GATEWAY, type GatewayResult, type PaymentGateway } from './gateway';

export type AuthorizeOutcome =
  | { status: 'authorized'; paymentId: string }
  | { status: 'declined'; paymentId: string; declineCode: string; message: string }
  | { status: 'unknown'; paymentId: string }
  | { status: 'error'; paymentId: string; message: string };

interface PaymentRow extends Record<string, unknown> {
  id: string;
  booking_id: string;
  gateway_payment_id: string | null;
  idempotency_key: string;
  status: string;
  amount_minor: string;
  currency: string;
  capture_attempts?: number;
  next_capture_at?: Date | null;
}

/**
 * Owns the payments table and every gateway call. The bookings module decides *when* to
 * authorise/capture/void; this module makes it safe (idempotency keys, timeouts, lookups).
 */
@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly audit: AuditService,
  ) {}

  async authorize(bookingId: string, amount: Money, paymentMethodToken: string, attempt: number): Promise<AuthorizeOutcome> {
    const paymentId = randomUUID();
    const idempotencyKey = `auth:${bookingId}:${attempt}`;
    await this.db.query(
      `INSERT INTO payments (id, booking_id, gateway, idempotency_key, status, amount_minor, currency) VALUES ($1,$2,$3,$4,'PENDING',$5,$6)`,
      [paymentId, bookingId, this.gateway.name, idempotencyKey, amount.amountMinor, amount.currency],
    );
    let result = await this.safeCall(() => this.gateway.authorize({ idempotencyKey, amount, paymentMethodToken, description: `Flight booking ${bookingId}` }));
    if (result.outcome === 'timeout' || (result.outcome === 'error' && result.retriable)) {
      // Never re-send blindly: ask the gateway what happened to this idempotency key first.
      result = (await this.safeCall(() => this.gateway.lookup(idempotencyKey).then((r) => r ?? { outcome: 'timeout' as const })));
    }
    switch (result.outcome) {
      case 'authorized':
        await this.setStatus(paymentId, 'AUTHORIZED', { gatewayPaymentId: result.gatewayPaymentId, authorizedAt: true });
        return { status: 'authorized', paymentId };
      case 'declined':
        await this.setStatus(paymentId, 'DECLINED', { gatewayPaymentId: result.gatewayPaymentId, declineCode: result.declineCode });
        return { status: 'declined', paymentId, declineCode: result.declineCode, message: result.message };
      case 'timeout':
        await this.setStatus(paymentId, 'UNKNOWN');
        return { status: 'unknown', paymentId };
      default:
        await this.setStatus(paymentId, 'ERROR');
        return { status: 'error', paymentId, message: result.outcome === 'error' ? result.message : 'Unexpected gateway response' };
    }
  }

  /** Capture with up to 3 attempts using the same idempotency key. */
  async capture(paymentId: string): Promise<'captured' | 'failed'> {
    const p = await this.get(paymentId);
    if (p.status === 'CAPTURED') return 'captured';
    if (p.status !== 'AUTHORIZED' || !p.gateway_payment_id) return 'failed';
    const amount = { amountMinor: Number(p.amount_minor), currency: p.currency };
    for (let attempt = 1; attempt <= 3; attempt++) {
      const r = await this.safeCall(() => this.gateway.capture({ idempotencyKey: `capture:${paymentId}`, gatewayPaymentId: p.gateway_payment_id!, amount }));
      if (r.outcome === 'captured') {
        await this.setStatus(paymentId, 'CAPTURED', { capturedAt: true });
        return 'captured';
      }
      if (r.outcome === 'error' && !r.retriable) break;
    }
    this.log.error(`capture failed for payment ${paymentId}`);
    return 'failed';
  }

  /** Record a failed capture and when to try again (null = no more automatic retries). */
  async scheduleCaptureRetry(paymentId: string, nextAt: Date | null): Promise<number> {
    const r = await this.db.one<{ capture_attempts: number }>(
      'UPDATE payments SET capture_attempts = capture_attempts + 1, next_capture_at = $2, updated_at = now() WHERE id = $1 RETURNING capture_attempts',
      [paymentId, nextAt],
    );
    return r?.capture_attempts ?? 0;
  }

  /** Release an authorisation. Safe to call repeatedly. */
  async voidPayment(paymentId: string): Promise<'voided' | 'not_needed' | 'failed'> {
    const p = await this.get(paymentId);
    if (p.status === 'VOIDED') return 'voided';
    if (['DECLINED', 'ERROR', 'PENDING'].includes(p.status)) return 'not_needed';
    let gatewayPaymentId = p.gateway_payment_id;
    if (p.status === 'UNKNOWN') {
      const found = await this.safeCall(() => this.gateway.lookup(p.idempotency_key).then((r) => r ?? { outcome: 'timeout' as const }));
      if (found.outcome !== 'authorized') return found.outcome === 'timeout' ? 'failed' : 'not_needed';
      gatewayPaymentId = found.gatewayPaymentId;
    }
    if (!gatewayPaymentId || p.status === 'CAPTURED') return 'failed';
    const r = await this.safeCall(() => this.gateway.void({ idempotencyKey: `void:${paymentId}`, gatewayPaymentId: gatewayPaymentId! }));
    if (r.outcome === 'voided') {
      await this.setStatus(paymentId, 'VOIDED', { gatewayPaymentId, voidedAt: true });
      await this.audit.record({ actor: 'system:payments', action: 'payment.void', subject: `payment:${paymentId}` });
      return 'voided';
    }
    return 'failed';
  }

  async latestForBooking(bookingId: string): Promise<PaymentRow | undefined> {
    return this.db.one<PaymentRow>('SELECT * FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1', [bookingId]);
  }

  async attemptsForBooking(bookingId: string): Promise<number> {
    const r = await this.db.one<{ n: string }>('SELECT count(*)::text AS n FROM payments WHERE booking_id = $1', [bookingId]);
    return Number(r?.n ?? 0);
  }

  /** Payments stuck in UNKNOWN: resolve via lookup and release any hold (used by reconciliation). */
  async resolveUnknown(): Promise<number> {
    const rows = await this.db.query<PaymentRow>(`SELECT * FROM payments WHERE status = 'UNKNOWN' AND created_at < now() - interval '1 minute'`);
    let n = 0;
    for (const p of rows.rows) {
      const r = await this.voidPayment(p.id);
      if (r === 'not_needed') await this.setStatus(p.id, 'ERROR');
      if (r !== 'failed') n++;
    }
    return n;
  }

  private async get(paymentId: string): Promise<PaymentRow> {
    const p = await this.db.one<PaymentRow>('SELECT * FROM payments WHERE id = $1', [paymentId]);
    if (!p) throw new Error(`payment ${paymentId} not found`);
    return p;
  }

  private async setStatus(
    id: string,
    status: string,
    extra: { gatewayPaymentId?: string | null; declineCode?: string; authorizedAt?: boolean; capturedAt?: boolean; voidedAt?: boolean } = {},
  ) {
    await this.db.query(
      `UPDATE payments SET status = $2, gateway_payment_id = COALESCE($3, gateway_payment_id), decline_code = COALESCE($4, decline_code),
         authorized_at = CASE WHEN $5 THEN now() ELSE authorized_at END,
         captured_at = CASE WHEN $6 THEN now() ELSE captured_at END,
         voided_at = CASE WHEN $7 THEN now() ELSE voided_at END,
         updated_at = now()
       WHERE id = $1`,
      [id, status, extra.gatewayPaymentId ?? null, extra.declineCode ?? null, !!extra.authorizedAt, !!extra.capturedAt, !!extra.voidedAt],
    );
  }

  private async safeCall(fn: () => Promise<GatewayResult>): Promise<GatewayResult> {
    try {
      return await fn();
    } catch (err) {
      this.log.warn(`gateway call threw: ${(err as Error).message}`);
      return { outcome: 'timeout' };
    }
  }
}
