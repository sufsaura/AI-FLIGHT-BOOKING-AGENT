import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Pool } from 'pg';
import { AppModule } from '../app.module';
import { configureApp } from '../bootstrap';
import { CLOCK, type Clock } from '../common/clock';
import { FLIGHT_PROVIDER } from '../flights/provider';
import { MockFlightProvider } from '../flights/mock.provider';
import { PAYMENT_GATEWAY } from '../payments/gateway';
import { SimulatedPaymentGateway } from '../payments/simulated.gateway';
import { LLM_CLIENT, type LlmClient, UnconfiguredLlmClient } from '../ai/llm-client';
import { EMAIL_SENDER, LogOnlyEmailSender } from '../notifications/notifications.service';
import { migrate } from '../database/migrate';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://afb:afb_local_only@localhost:5432/afb_test';

export class TestClock implements Clock {
  offsetMs = 0;
  now() {
    return new Date(Date.now() + this.offsetMs);
  }
  advance(seconds: number) {
    this.offsetMs += seconds * 1000;
  }
}

export interface Harness {
  app: INestApplication;
  provider: MockFlightProvider;
  gateway: SimulatedPaymentGateway;
  clock: TestClock;
  email: LogOnlyEmailSender;
  pool: Pool;
  close(): Promise<void>;
}

export async function resetDatabase() {
  await migrate(TEST_DB, () => undefined);
  const pool = new Pool({ connectionString: TEST_DB });
  await pool.query('TRUNCATE customers, conversations, conversation_messages, offers, searches, bookings, booking_events, passengers, approval_tokens, payments, idempotency_keys, audit_log, outbox CASCADE');
  await pool.end();
}

export async function createHarness(opts: { llm?: LlmClient } = {}): Promise<Harness> {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = TEST_DB;
  process.env.WORKER_INTERVAL_MS = '0';
  process.env.FLIGHT_PROVIDER = 'mock';
  await resetDatabase();
  const provider = new MockFlightProvider(0);
  const gateway = new SimulatedPaymentGateway();
  const clock = new TestClock();
  const email = new LogOnlyEmailSender();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FLIGHT_PROVIDER).useValue(provider)
    .overrideProvider(PAYMENT_GATEWAY).useValue(gateway)
    .overrideProvider(CLOCK).useValue(clock)
    .overrideProvider(LLM_CLIENT).useValue(opts.llm ?? new UnconfiguredLlmClient())
    .overrideProvider(EMAIL_SENDER).useValue(email)
    .compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  const pool = new Pool({ connectionString: TEST_DB });
  return {
    app, provider, gateway, clock, email, pool,
    close: async () => {
      await pool.end();
      await app.close();
    },
  };
}

/** A signed-in API client for one test customer. */
export async function signIn(app: INestApplication, email = `cust_${Math.random().toString(36).slice(2)}@example.com`) {
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/api/auth/dev/sign-in').set('x-afb-csrf', '1').send({ email });
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  const call = (method: 'get' | 'post' | 'put', url: string, body?: unknown, headers: Record<string, string> = {}) => {
    let r = agent[method](`/api${url}`).set('x-afb-csrf', '1');
    for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
    return body === undefined ? r : r.send(body as object);
  };
  return { agent, call, customerId: res.body.user.customerId as string };
}

export const TEST_PASSENGER = {
  type: 'adult', title: 'ms', givenName: 'Testa', familyName: 'Sandboxova', gender: 'f', bornOn: '1988-02-29',
  email: 'testa.sandbox@example.com', phoneNumber: '+971500000002',
  passport: { number: 'K7654321', issuingCountry: 'IN', expiresOn: '2031-06-30' },
};

export const SEARCH = { origin: 'DXB', destination: 'MAA', departureDate: '2027-01-20', passengers: { adults: 1 } };

let keyCounter = 0;
export const idemKey = () => `test_key_${Date.now()}_${keyCounter++}_abcdef`;

/** Search → draft → passengers → quote. Returns ids and the approval token. */
export async function readyToPay(c: Awaited<ReturnType<typeof signIn>>, pick = 0) {
  const s = await c.call('post', '/flights/search', SEARCH);
  const offerId = s.body.results[pick].offer.id as string;
  const providerOfferId = s.body.results[pick].offer.providerOfferId as string;
  const b = await c.call('post', '/bookings', { offerId });
  const bookingId = b.body.id as string;
  const p = await c.call('put', `/bookings/${bookingId}/passengers`, { passengers: [TEST_PASSENGER] });
  if (p.status !== 200) throw new Error(`passengers: ${JSON.stringify(p.body)}`);
  const q = await c.call('post', `/bookings/${bookingId}/quote`);
  if (q.status !== 201) throw new Error(`quote: ${JSON.stringify(q.body)}`);
  return { offerId, providerOfferId, bookingId, token: q.body.approvalToken as string, quote: q.body };
}
