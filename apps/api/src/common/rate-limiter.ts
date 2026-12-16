import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainError } from './errors';

/**
 * Fixed-window, per-key limiter for expensive endpoints (AI, search). In-memory is enough for a
 * single Phase 1 instance; production adds AWS WAF rate rules in front and a shared store.
 */
@Injectable()
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  check(key: string, limit: number, windowMs = 60_000): void {
    const now = Date.now();
    const w = this.windows.get(key);
    if (!w || now - w.start >= windowMs) {
      this.windows.set(key, { start: now, count: 1 });
      return;
    }
    w.count++;
    if (w.count > limit) {
      throw new DomainError('RATE_LIMITED', 'Too many requests. Please wait a moment and try again.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
