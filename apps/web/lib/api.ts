'use client';
import type { Money, Offer, MaskedPassenger, PassengerInput, BookingStatus } from '@afb/shared';

export type { Money, Offer, MaskedPassenger, PassengerInput, BookingStatus };

export interface RankedOffer { offer: Offer; rank: number; tags: string[] }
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
  passengersRequired: PassengerInput['type'][];
  airlineReference: string | null;
  tickets: Array<{ passengerIndex: number; number: string }>;
  failureReason: string | null;
  payment: { status: string; amount: Money } | null;
  timeline: Array<{ status: string; reason: string | null; at: string }>;
  createdAt: string;
}
export interface QuoteResult { booking: BookingView; approvalToken: string; approvalExpiresAt: string; priceChanged: { from: Money; to: Money } | null }
export interface ApproveResult { booking: BookingView; outcome: 'confirmed' | 'ticketing_pending' | 'checking' | 'payment_declined' | 'failed' | 'manual_review'; message: string }
export interface AssistantReply { conversationId: string; reply: string; offers: Array<{ offer: Offer; tags: string[] }>; searchId: string | null; bookingId: string | null; redacted: string[]; aiAvailable: boolean; ai: AiInfo }
export interface AiInfo { id: 'offline' | 'anthropic' | 'none' | 'scripted'; live: boolean; label: string }
export interface AiStatus extends AiInfo { toolCount: number; tools: string[] }
export interface User { customerId: string; role: string; displayName: string | null }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export async function api<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-afb-csrf': '1', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? 'Something went wrong. Please try again.', data?.details);
  return data as T;
}

export function newIdempotencyKey(): string {
  return `web_${crypto.randomUUID().replace(/-/g, '')}`;
}
