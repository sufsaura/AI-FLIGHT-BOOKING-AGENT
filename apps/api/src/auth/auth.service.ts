import { randomUUID } from 'node:crypto';
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DB, Database } from '../database/db';
import { FIELD_CIPHER, type FieldCipher } from '../crypto/field-cipher';
import { DomainError } from '../common/errors';
import { AuditService } from '../audit/audit.service';

export type Role = 'customer' | 'support' | 'admin';

export interface AuthUser {
  customerId: string;
  role: Role;
  displayName: string | null;
}

const DevSignInSchema = z.object({
  email: z.string().trim().email().max(254),
  displayName: z.string().trim().min(1).max(60).optional(),
});

/**
 * Identity. Two modes:
 *  - dev:     email-only sign-in that issues a short-lived HS256 session token. Refused in production.
 *  - cognito: verifies Amazon Cognito ID tokens against the user pool's JWKS (production path).
 * Either way the API works with our own customer id and role from the database.
 */
@Injectable()
export class AuthService {
  private readonly devKey: Uint8Array;
  private readonly jwks: JWTVerifyGetKey | null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DB) private readonly db: Database,
    @Inject(FIELD_CIPHER) private readonly cipher: FieldCipher,
    private readonly audit: AuditService,
  ) {
    this.devKey = new TextEncoder().encode(`${config.APP_SECRET}:session`);
    this.jwks = config.AUTH_MODE === 'cognito' && config.COGNITO_ISSUER ? createRemoteJWKSet(new URL(`${config.COGNITO_ISSUER}/.well-known/jwks.json`)) : null;
  }

  async devSignIn(raw: unknown): Promise<{ token: string; user: AuthUser; expiresAt: string }> {
    if (this.config.AUTH_MODE !== 'dev' || this.config.NODE_ENV === 'production') {
      throw new DomainError('NOT_AVAILABLE', 'Development sign-in is disabled', 404);
    }
    const parsed = DevSignInSchema.safeParse(raw);
    if (!parsed.success) throw new DomainError('INVALID_EMAIL', 'Please enter a valid email address.');
    const user = await this.upsertCustomer(parsed.data.email, parsed.data.displayName ?? null);
    const expires = new Date(Date.now() + 8 * 3600 * 1000);
    const token = await new SignJWT({ role: user.role })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.customerId)
      .setIssuer('afb-dev')
      .setAudience('afb-api')
      .setIssuedAt()
      .setExpirationTime(expires)
      .sign(this.devKey);
    await this.audit.record({ actor: `customer:${user.customerId}`, action: 'auth.sign_in', detail: { mode: 'dev' } });
    return { token, user, expiresAt: expires.toISOString() };
  }

  async verify(token: string): Promise<AuthUser> {
    try {
      if (this.config.AUTH_MODE === 'cognito' && this.jwks) {
        const { payload } = await jwtVerify(token, this.jwks, { issuer: this.config.COGNITO_ISSUER, audience: this.config.COGNITO_CLIENT_ID });
        const email = typeof payload.email === 'string' ? payload.email : null;
        if (!email || payload.email_verified !== true) throw new Error('unverified email');
        return this.upsertCustomer(email, typeof payload.name === 'string' ? payload.name : null);
      }
      const { payload } = await jwtVerify(token, this.devKey, { issuer: 'afb-dev', audience: 'afb-api' });
      const row = await this.db.one<{ id: string; role: Role; display_name: string | null }>(
        'SELECT id, role, display_name FROM customers WHERE id = $1 AND deleted_at IS NULL',
        [payload.sub],
      );
      if (!row) throw new Error('unknown customer');
      return { customerId: row.id, role: row.role, displayName: row.display_name };
    } catch {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Please sign in again.' });
    }
  }

  private async upsertCustomer(email: string, displayName: string | null): Promise<AuthUser> {
    const hash = this.cipher.lookupHash(email);
    const existing = await this.db.one<{ id: string; role: Role; display_name: string | null }>(
      'SELECT id, role, display_name FROM customers WHERE email_hash = $1 AND deleted_at IS NULL',
      [hash],
    );
    if (existing) return { customerId: existing.id, role: existing.role, displayName: existing.display_name };
    const id = randomUUID();
    await this.db.query(
      'INSERT INTO customers (id, email_hash, email_enc, display_name) VALUES ($1,$2,$3,$4) ON CONFLICT (email_hash) DO NOTHING',
      [id, hash, this.cipher.encrypt(email.trim().toLowerCase(), `${id}:email`), displayName],
    );
    const row = await this.db.one<{ id: string; role: Role; display_name: string | null }>('SELECT id, role, display_name FROM customers WHERE email_hash = $1', [hash]);
    return { customerId: row!.id, role: row!.role, displayName: row!.display_name };
  }
}
