import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DB, Database } from '../database/db';
import { conflict, DomainError } from './errors';

/**
 * Request-level idempotency for money-moving endpoints. The first request with a key runs; any
 * repeat with the same key gets the stored response; a repeat while the first is still running
 * gets 409 (the browser then polls the booking instead of retrying).
 */
@Injectable()
export class IdempotencyService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async run<T>(customerId: string, key: string | undefined, requestBody: unknown, fn: () => Promise<T>): Promise<T> {
    if (!key || !/^[A-Za-z0-9_-]{16,100}$/.test(key)) {
      throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Missing or invalid Idempotency-Key header', 400);
    }
    const hash = createHash('sha256').update(JSON.stringify(requestBody ?? null)).digest('hex');
    const inserted = await this.db.query(
      'INSERT INTO idempotency_keys (key, customer_id, request_hash) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [key, customerId, hash],
    );
    if (inserted.rowCount === 0) {
      const prior = await this.db.one<{ request_hash: string; response_code: number | null; response_body: T | null }>(
        'SELECT request_hash, response_code, response_body FROM idempotency_keys WHERE key = $1 AND customer_id = $2',
        [key, customerId],
      );
      if (prior?.request_hash !== hash) throw conflict('IDEMPOTENCY_KEY_REUSED', 'This request key was already used for a different request.');
      if (prior.response_code === null) throw conflict('REQUEST_IN_PROGRESS', 'This request is already being processed.');
      if (prior.response_code >= 400) throw new DomainError('REPLAYED_ERROR', 'The original request failed.', prior.response_code, prior.response_body);
      return prior.response_body as T;
    }
    try {
      const result = await fn();
      await this.db.query('UPDATE idempotency_keys SET response_code = 200, response_body = $3 WHERE key = $1 AND customer_id = $2', [key, customerId, JSON.stringify(result)]);
      return result;
    } catch (err) {
      const status = err instanceof DomainError ? err.getStatus() : 500;
      const body = err instanceof DomainError ? err.getResponse() : { code: 'INTERNAL', message: 'Unexpected error' };
      if (status >= 500) {
        // Unknown outcome: let the client retry with the same key after checking the booking.
        await this.db.query('DELETE FROM idempotency_keys WHERE key = $1 AND customer_id = $2', [key, customerId]);
      } else {
        await this.db.query('UPDATE idempotency_keys SET response_code = $3, response_body = $4 WHERE key = $1 AND customer_id = $2', [key, customerId, status, JSON.stringify(body)]);
      }
      throw err;
    }
  }
}
