import type { Money } from '@afb/shared';

/**
 * Payment gateway boundary. The real gateway (decision 7, still open) is added as another
 * implementation. Card data never reaches our servers: the browser tokenises the card with the
 * gateway's hosted fields and we receive only a payment-method token.
 */
export interface PaymentGateway {
  readonly name: string;
  authorize(req: { idempotencyKey: string; amount: Money; paymentMethodToken: string; description: string }): Promise<GatewayResult>;
  capture(req: { idempotencyKey: string; gatewayPaymentId: string; amount: Money }): Promise<GatewayResult>;
  void(req: { idempotencyKey: string; gatewayPaymentId: string }): Promise<GatewayResult>;
  /** Look up the outcome of an earlier call by our idempotency key (used after timeouts). */
  lookup(idempotencyKey: string): Promise<GatewayResult | null>;
}

export type GatewayResult =
  | { outcome: 'authorized' | 'captured' | 'voided'; gatewayPaymentId: string }
  | { outcome: 'declined'; gatewayPaymentId: string | null; declineCode: string; message: string }
  | { outcome: 'error'; retriable: boolean; message: string }
  | { outcome: 'timeout' };

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');
