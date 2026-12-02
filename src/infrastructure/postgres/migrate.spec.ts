import type { Pool, PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { migrate } from './migrate.js';

/** A pool whose connection breaks as soon as the first migration starts, ROLLBACK included. */
function brokenConnectionPool(): { pool: Pool; statements: string[]; released: boolean[] } {
  const statements: string[] = [];
  const released: boolean[] = [];
  let inTransaction = false;
  const client = {
    query: (text: string) => {
      statements.push(text);

      if (text === 'BEGIN') {
        inTransaction = true;

        return Promise.resolve({ rows: [] });
      }

      if (text === 'ROLLBACK') return Promise.reject(new Error('connection terminated'));
      if (inTransaction) return Promise.reject(new Error('migration statement failed'));

      return Promise.resolve({ rows: [] });
    },
    release: (destroy?: boolean) => {
      released.push(destroy === true);
    },
  };
  // A fake pool: the test needs ROLLBACK itself to fail, which a real server will not do on demand.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  const pool = { connect: () => Promise.resolve(client as PoolClient) } as Pool;

  return { pool, statements, released };
}

describe('migrate', () => {
  it('rethrows the original error if ROLLBACK fails and discards the connection', async () => {
    const { pool, statements, released } = brokenConnectionPool();

    await expect(migrate(pool, { schema: 'unit' })).rejects.toThrow('migration statement failed');
    expect(statements).toContain('ROLLBACK');
    // The dead session is destroyed instead of being handed back to the pool.
    expect(released).toEqual([true]);
  });
});
