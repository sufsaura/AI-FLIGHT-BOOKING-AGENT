import { randomUUID } from 'node:crypto';
import type { Money } from '@afb/shared';
import type { GatewayResult, PaymentGateway } from './gateway';

/**
 * In-memory gateway for Phase 1. No real money moves. Test payment-method tokens select outcomes,
 * mirroring how real gateways publish test card numbers:
 *
 *   sim_card_ok              authorises and captures normally
 *   sim_card_declined        authorisation declined (insufficient funds)
 *   sim_card_3ds_failed      authorisation declined (authentication failed)
 *   sim_card_auth_timeout    authorisation succeeds at the gateway but the response is lost
 *   sim_card_capture_fails   authorises, but every capture attempt errors
 */
export const SIMULATED_CARDS = ['sim_card_ok', 'sim_card_declined', 'sim_card_3ds_failed', 'sim_card_auth_timeout', 'sim_card_capture_fails', 'sim_card_capture_recovers'] as const;

interface SimPayment {
  id: string;
  token: string;
  amount: Money;
  state: 'authorized' | 'captured' | 'voided' | 'declined';
}

export class SimulatedPaymentGateway implements PaymentGateway {
  readonly name = 'simulated';
  private readonly payments = new Map<string, SimPayment>();
  private readonly byKey = new Map<string, GatewayResult>();
  private timedOutOnce = new Set<string>();

  async authorize(req: { idempotencyKey: string; amount: Money; paymentMethodToken: string }): Promise<GatewayResult> {
    const prior = this.byKey.get(req.idempotencyKey);
    if (prior && !this.timedOutOnce.has(req.idempotencyKey)) return prior;
    if (!SIMULATED_CARDS.includes(req.paymentMethodToken as (typeof SIMULATED_CARDS)[number])) {
      return { outcome: 'declined', gatewayPaymentId: null, declineCode: 'invalid_payment_method', message: 'Unknown test payment method' };
    }
    if (req.paymentMethodToken === 'sim_card_declined') {
      const r: GatewayResult = { outcome: 'declined', gatewayPaymentId: `simpay_${randomUUID().slice(0, 8)}`, declineCode: 'insufficient_funds', message: 'The card was declined.' };
      this.byKey.set(req.idempotencyKey, r);
      return r;
    }
    if (req.paymentMethodToken === 'sim_card_3ds_failed') {
      const r: GatewayResult = { outcome: 'declined', gatewayPaymentId: null, declineCode: 'authentication_failed', message: 'Card authentication (3-D Secure) failed.' };
      this.byKey.set(req.idempotencyKey, r);
      return r;
    }
    const p: SimPayment = { id: `simpay_${randomUUID().replace(/-/g, '').slice(0, 16)}`, token: req.paymentMethodToken, amount: req.amount, state: 'authorized' };
    this.payments.set(p.id, p);
    const result: GatewayResult = { outcome: 'authorized', gatewayPaymentId: p.id };
    this.byKey.set(req.idempotencyKey, result);
    if (req.paymentMethodToken === 'sim_card_auth_timeout' && !this.timedOutOnce.has(req.idempotencyKey)) {
      this.timedOutOnce.add(req.idempotencyKey);
      return { outcome: 'timeout' };
    }
    this.timedOutOnce.delete(req.idempotencyKey);
    return result;
  }

  private readonly captureCalls = new Map<string, number>();

  async capture(req: { idempotencyKey: string; gatewayPaymentId: string; amount: Money }): Promise<GatewayResult> {
    const p = this.payments.get(req.gatewayPaymentId);
    if (!p) return { outcome: 'error', retriable: false, message: 'No such payment' };
    if (p.token === 'sim_card_capture_fails') return { outcome: 'error', retriable: true, message: 'Gateway error during capture' };
    // Fails the first 3 capture calls (the in-request attempts), then works on the first automatic retry.
    if (p.token === 'sim_card_capture_recovers' && (this.captureCalls.set(p.id, (this.captureCalls.get(p.id) ?? 0) + 1).get(p.id) ?? 0) <= 3) {
      return { outcome: 'error', retriable: true, message: 'Gateway error during capture' };
    }
    if (p.state === 'captured') return { outcome: 'captured', gatewayPaymentId: p.id };
    if (p.state !== 'authorized') return { outcome: 'error', retriable: false, message: `Cannot capture a ${p.state} payment` };
    if (req.amount.amountMinor > p.amount.amountMinor || req.amount.currency !== p.amount.currency) {
      return { outcome: 'error', retriable: false, message: 'Capture amount exceeds authorisation' };
    }
    p.state = 'captured';
    const r: GatewayResult = { outcome: 'captured', gatewayPaymentId: p.id };
    this.byKey.set(req.idempotencyKey, r);
    return r;
  }

  async void(req: { idempotencyKey: string; gatewayPaymentId: string }): Promise<GatewayResult> {
    const p = this.payments.get(req.gatewayPaymentId);
    if (!p) return { outcome: 'error', retriable: false, message: 'No such payment' };
    if (p.state === 'voided') return { outcome: 'voided', gatewayPaymentId: p.id };
    if (p.state !== 'authorized') return { outcome: 'error', retriable: false, message: `Cannot void a ${p.state} payment` };
    p.state = 'voided';
    return { outcome: 'voided', gatewayPaymentId: p.id };
  }

  async lookup(idempotencyKey: string): Promise<GatewayResult | null> {
    return this.byKey.get(idempotencyKey) ?? null;
  }
}
