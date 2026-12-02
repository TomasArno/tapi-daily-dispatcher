import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Execution } from '../../src/dispatch/index.js';
import { createPool, PostgresExecutionStore } from '../../src/infrastructure/postgres/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../src/shared/kernel/index.js';
import type { TestSchema } from '../support/postgres.js';
import { connectPostgres, createTestSchema, DATABASE_URL } from '../support/postgres.js';

const T0 = 1_764_460_800_000;
const LOCK_TIMEOUT_MS = 300;
/** Far above the lock timeout, far below the 15 s default statement timeout: "did not hang". */
const GENEROUS_BOUND_MS = 5_000;

const admin = await connectPostgres();

describe.skipIf(admin === null)('postgres pool timeouts', () => {
  let testSchema: TestSchema;

  beforeAll(async () => {
    if (admin) testSchema = await createTestSchema(admin);
  });
  afterAll(async () => {
    await testSchema.drop();
    await admin?.end();
  });

  it('fails a blocked save within lock_timeout instead of hanging', async () => {
    if (!admin) return;

    const pool = createPool({
      connectionString: DATABASE_URL,
      max: 2,
      lockTimeoutMs: LOCK_TIMEOUT_MS,
    });
    const store = new PostgresExecutionStore(pool, { schema: testSchema.schema });
    const holder = await admin.connect();

    try {
      const created = await store.save(
        Execution.startFirstAttempt({
          recordId: toRecordId('lock-1'),
          businessDate: toBusinessDate('2026-11-30'),
          provider: toProviderId('acme'),
          now: T0,
          maxAttempts: 5,
        }),
      );

      if (created.kind !== 'saved') throw new Error('seed failed');

      const execution = created.execution;

      execution.expire(T0 + 5);

      // Another process holds the row inside an open transaction.
      await holder.query('BEGIN');
      await holder.query(`SELECT 1 FROM "${testSchema.schema}"."executions" FOR UPDATE`);

      const startedAt = performance.now();

      await expect(store.save(execution)).rejects.toMatchObject({ code: '55P03' });
      expect(performance.now() - startedAt).toBeLessThan(GENEROUS_BOUND_MS);

      // The timed-out attempt left nothing behind: once the lock is gone the same save works.
      await holder.query('ROLLBACK');
      expect(await store.save(execution)).toMatchObject({ kind: 'saved' });
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await pool.end();
    }
  });

  it('cancels a statement that runs longer than statement_timeout', async () => {
    const pool = createPool({ connectionString: DATABASE_URL, max: 1, statementTimeoutMs: 200 });

    try {
      const startedAt = performance.now();

      await expect(pool.query('SELECT pg_sleep(30)')).rejects.toMatchObject({ code: '57014' });
      expect(performance.now() - startedAt).toBeLessThan(GENEROUS_BOUND_MS);
      // The connection survives a cancelled statement.
      expect((await pool.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
    } finally {
      await pool.end();
    }
  });

  it('discards a connection whose backend was terminated and serves the next call', async () => {
    if (!admin) return;

    let notifyDropped: () => void = () => undefined;
    const dropped = new Promise<void>((resolve) => {
      notifyDropped = resolve;
    });
    // One slot: the next call can only succeed by replacing the dead client.
    const pool = createPool({
      connectionString: DATABASE_URL,
      max: 1,
      onError: () => {
        notifyDropped();
      },
    });

    try {
      const before = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const victim = before.rows[0]?.pid;

      if (victim === undefined) throw new Error('no backend pid');

      const killed = await admin.query<{ terminated: boolean }>(
        'SELECT pg_terminate_backend($1) AS terminated',
        [victim],
      );

      expect(killed.rows).toEqual([{ terminated: true }]);
      // The pool learns about it through the idle client's error event; no sleeping needed.
      await dropped;

      const after = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');

      expect(after.rows[0]?.pid).not.toBe(victim);
      expect(pool.totalCount).toBe(1);
    } finally {
      await pool.end();
    }
  });
});
