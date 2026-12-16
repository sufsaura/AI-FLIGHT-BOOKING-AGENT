import { Pool, type PoolClient, types } from 'pg';

// DATE columns are calendar dates: keep them as 'YYYY-MM-DD' strings, never shift through time zones.
types.setTypeParser(1082, (v: string) => v);
// bigint (int8) money columns arrive as strings; callers convert explicitly with Number().

/**
 * Thin data-access layer over node-postgres. Queries are written as parameterised SQL in each
 * module's repository code (no string concatenation of values, ever).
 */
export const DB = Symbol('DB');

export type Queryable = Pick<PoolClient, 'query'>;

export class Database {
  constructor(readonly pool: Pool) {}

  static connect(url: string): Database {
    return new Database(new Pool({ connectionString: url, max: 10 }));
  }

  query<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, params: unknown[] = []) {
    return this.pool.query<T>(sql, params);
  }

  async one<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const r = await this.pool.query<T>(sql, params);
    return r.rows[0];
  }

  /** Run fn inside a transaction; rolls back on any error. */
  async tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  close(): Promise<void> {
    return this.pool.end();
  }
}
