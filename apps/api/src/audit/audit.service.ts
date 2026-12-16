import { Inject, Injectable } from '@nestjs/common';
import { DB, Database, type Queryable } from '../database/db';
import { redactObject } from '../common/redact';

export interface AuditEntry {
  actor: string;
  action: string;
  subject?: string;
  purpose?: string;
  detail?: Record<string, unknown>;
}

/** Append-only audit trail. Detail is passed through the redactor so PII never lands here. */
@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async record(entry: AuditEntry, client: Queryable = this.db.pool): Promise<void> {
    await client.query(
      'INSERT INTO audit_log (actor, action, subject, purpose, detail) VALUES ($1, $2, $3, $4, $5)',
      [entry.actor, entry.action, entry.subject ?? null, entry.purpose ?? null, entry.detail ? redactObject(entry.detail) : null],
    );
  }
}
