import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureSlotIndex, migrate } from '../../src/infrastructure/postgres/index.js';
import { MIGRATIONS } from '../../src/infrastructure/postgres/migrations/index.js';
import { SLOT_INDEX_NAME } from '../../src/infrastructure/postgres/constants/slot-expression.constants.js';
import { connectPostgres } from '../support/postgres.js';

const pool = await connectPostgres();

describe.skipIf(pool === null)('postgres migrations', () => {
  const schema = `t_${randomUUID().replaceAll('-', '')}`;
  const options = { schema, sourceSchema: schema } as const;

  afterAll(async () => {
    await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool?.end();
  });

  async function slotIndex(): Promise<{ valid: boolean; definition: string } | null> {
    const { rows } = await (pool ?? never()).query<{ valid: boolean; definition: string }>(
      `SELECT i.indisvalid AS valid, pg_get_indexdef(i.indexrelid) AS definition
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relname = $2`,
      [schema, SLOT_INDEX_NAME],
    );

    return rows[0] ?? null;
  }

  it('applies each migration once when several processes migrate together', async () => {
    if (!pool) return;

    const runs = await Promise.all(Array.from({ length: 6 }, () => migrate(pool, options)));
    const applied = runs.flatMap((run) => run.applied);

    expect(applied.sort()).toEqual(MIGRATIONS.map((m) => m.version));
    // The slot index is built once; the other processes find it there.
    expect(runs.filter((run) => run.slotIndex === 'created')).toHaveLength(1);
    expect(runs.filter((run) => run.slotIndex === 'present')).toHaveLength(5);

    const { rows } = await pool.query(`SELECT version FROM "${schema}"."schema_migrations"`);

    expect(rows).toHaveLength(MIGRATIONS.length);
  });

  it('does nothing when migrated again', async () => {
    if (!pool) return;

    expect(await migrate(pool, options)).toEqual({ applied: [], slotIndex: 'present' });
  });

  it('creates a valid slot expression index on the source table', async () => {
    if (!pool) return;

    expect(await slotIndex()).toMatchObject({
      valid: true,
      definition: expect.stringContaining('hashtext') as unknown,
    });
  });

  it('repairs an INVALID index left behind by an interrupted concurrent build', async () => {
    if (!pool) return;

    await pool.query(`DROP INDEX "${schema}"."${SLOT_INDEX_NAME}"`);
    await pool.query(
      `INSERT INTO "${schema}"."queries" (id, provider, endpoint, body)
       VALUES (1, 'acme', '/v1/q', '{}'), (2, 'acme', '/v1/q', '{}')`,
    );
    // A failed CONCURRENTLY build keeps its index, marked invalid: exactly what a crash leaves.
    await expect(
      pool.query(
        `CREATE UNIQUE INDEX CONCURRENTLY "${SLOT_INDEX_NAME}" ON "${schema}"."queries" (provider)`,
      ),
    ).rejects.toThrow();
    expect(await slotIndex()).toMatchObject({ valid: false });

    expect(await ensureSlotIndex(pool, { sourceSchema: schema })).toBe('rebuilt');
    expect(await slotIndex()).toMatchObject({
      valid: true,
      definition: expect.stringContaining('hashtext') as unknown,
    });
  });

  it('is safe when several processes build it at the same time', async () => {
    if (!pool) return;

    await pool.query(`DROP INDEX "${schema}"."${SLOT_INDEX_NAME}"`);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => ensureSlotIndex(pool, { sourceSchema: schema })),
    );

    expect(results.filter((r) => r === 'created')).toHaveLength(1);
    expect(results.filter((r) => r === 'present')).toHaveLength(3);
    expect(await slotIndex()).toMatchObject({ valid: true });
  });
  describe('history it does not understand', () => {
    const own = `t_${randomUUID().replaceAll('-', '')}`;
    const ownOptions = { schema: own, sourceSchema: own } as const;
    const table = `"${own}"."schema_migrations"`;
    const [first] = MIGRATIONS;

    async function recorded(): Promise<{ version: number; name: string }[]> {
      const { rows } = await (pool ?? never()).query<{ version: number; name: string }>(
        `SELECT version, name FROM ${table} ORDER BY version`,
      );

      return rows;
    }

    beforeAll(async () => {
      if (pool) await migrate(pool, ownOptions);
    });
    afterEach(async () => {
      await pool?.query(`DELETE FROM ${table} WHERE version <> $1`, [first?.version ?? 1]);
      await pool?.query(`UPDATE ${table} SET name = $2 WHERE version = $1`, [
        first?.version ?? 1,
        first?.name ?? '',
      ]);
    });
    afterAll(async () => {
      await pool?.query(`DROP SCHEMA IF EXISTS "${own}" CASCADE`);
    });

    it('refuses a database migrated by a newer release, naming the version', async () => {
      if (!pool) return;

      await pool.query(`INSERT INTO ${table} (version, name) VALUES (7, 'add_widgets')`);
      await expect(migrate(pool, ownOptions)).rejects.toThrow(
        /migration 7 'add_widgets' that this release does not know: deploy the newer release or restore/,
      );
      // Nothing was touched and the advisory lock was released: the next call fails the same way
      // instead of hanging.
      expect(await recorded()).toHaveLength(MIGRATIONS.length + 1);
      await expect(migrate(pool, ownOptions)).rejects.toThrow(/migration 7/);
    });

    it('refuses a recorded name that differs from the shipped one', async () => {
      if (!pool || !first) return;

      await pool.query(`UPDATE ${table} SET name = 'renamed' WHERE version = $1`, [first.version]);
      const failure = migrate(pool, ownOptions);

      await expect(failure).rejects.toThrow(
        new RegExp(
          `migration ${String(first.version)} is recorded as 'renamed' but this release ships '${first.name}'`,
        ),
      );
      await expect(failure).rejects.toThrow(/edited or renumbered/);
    });

    it('reports every offending version at once', async () => {
      if (!pool) return;

      await pool.query(`INSERT INTO ${table} (version, name) VALUES (8, 'b'), (9, 'c')`);
      const failure = migrate(pool, ownOptions);

      await expect(failure).rejects.toThrow(/migration 8 'b'.*migration 9 'c'/);
    });

    it('fails before applying anything when an older version is missing from the history', async () => {
      if (!pool) return;

      const fresh = `t_${randomUUID().replaceAll('-', '')}`;

      try {
        await pool.query(`CREATE SCHEMA "${fresh}"`);
        await pool.query(
          `CREATE TABLE "${fresh}"."schema_migrations" (
             version INTEGER PRIMARY KEY, name TEXT NOT NULL,
             applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
        );
        await pool.query(
          `INSERT INTO "${fresh}"."schema_migrations" (version, name) VALUES (50, 'future')`,
        );
        await expect(migrate(pool, { schema: fresh, sourceSchema: fresh })).rejects.toThrow(
          /migration 50 'future'/,
        );
        // The pending migration 1 was not applied behind the unknown one.
        const { rows } = await pool.query(
          `SELECT count(*)::int AS n FROM "${fresh}"."schema_migrations"`,
        );

        expect(rows).toEqual([{ n: 1 }]);
        const tables = await pool.query(
          `SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'executions'`,
          [fresh],
        );

        expect(tables.rowCount).toBe(0);
      } finally {
        await pool.query(`DROP SCHEMA IF EXISTS "${fresh}" CASCADE`);
      }
    });
  });
});

function never(): never {
  throw new Error('unreachable');
}
