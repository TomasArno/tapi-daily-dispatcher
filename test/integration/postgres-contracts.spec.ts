import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/infrastructure/in-memory/index.js';
import {
  PostgresExecutionStore,
  PostgresPayloadStore,
  PostgresPlannerStateStore,
  PostgresProviderHealthStore,
  PostgresProviderLeaseStore,
  PostgresQueryCatalog,
} from '../../src/infrastructure/postgres/index.js';
import { listBySlotSql } from '../../src/infrastructure/postgres/postgres-query-catalog.js';
import { SLOT_INDEX_NAME } from '../../src/infrastructure/postgres/constants/slot-expression.constants.js';
import { executionStoreContract } from '../contracts/execution-store.contract.js';
import { payloadStoreContract } from '../contracts/payload-store.contract.js';
import { plannerStateStoreContract } from '../contracts/planner-state-store.contract.js';
import { providerHealthStoreContract } from '../contracts/provider-health-store.contract.js';
import { providerLeaseStoreContract } from '../contracts/provider-lease-store.contract.js';
import { queryCatalogContract } from '../contracts/query-catalog.contract.js';
import type { Pool } from 'pg';
import { toRecordId } from '../../src/shared/kernel/index.js';
import type { SourceRowInput } from '../contracts/query-catalog.contract.js';
import type { TestSchema } from '../support/postgres.js';
import { connectPostgres, createTestSchema } from '../support/postgres.js';

const T0 = 1_764_460_800_000;
const pool = await connectPostgres();

afterAll(async () => {
  await pool?.end();
});

/** Inserts rows in one statement, the id cast to the column's type. */
async function insertRows(
  p: Pool,
  schemaName: string,
  idType: 'bigint' | 'text',
  rows: readonly SourceRowInput[],
) {
  await p.query(
    `INSERT INTO "${schemaName}"."queries" (id, provider, endpoint, body)
     SELECT id::${idType}, provider, endpoint, body::jsonb
     FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS r(id, provider, endpoint, body)`,
    [
      rows.map((r) => r.id),
      rows.map((r) => r.provider),
      rows.map((r) => r.endpoint),
      rows.map((r) => r.body),
    ],
  );
}

for (const idType of ['bigint', 'text'] as const) {
  describe.skipIf(pool === null)(`postgres catalog over a ${idType} id`, () => {
    let testSchema: TestSchema;

    beforeAll(async () => {
      if (pool) testSchema = await createTestSchema(pool, { sourceIdType: idType });
    });
    afterAll(async () => {
      await testSchema.drop();
    });

    queryCatalogContract(async () => {
      if (!pool) throw new Error('unreachable');

      await testSchema.reset();
      const schemaName = testSchema.schema;
      // TEXT ids get a prefix so they are clearly not numbers; BIGINT ids are plain digits.
      const idFor = (n: number) => toRecordId(idType === 'bigint' ? String(n) : `rec-${n}`);

      return {
        catalog: new PostgresQueryCatalog(pool, { sourceSchema: schemaName }),
        idFor,
        seed: (records) => insertRows(pool, schemaName, idType, records),
        seedRows: (rows) => insertRows(pool, schemaName, idType, rows),
        dispose: () => Promise.resolve(),
      };
    });
  });
}

describe.skipIf(pool === null)('postgres adapters', () => {
  let testSchema: TestSchema;
  const schema = (): string => testSchema.schema;
  const noop = (): Promise<void> => Promise.resolve();

  beforeAll(async () => {
    if (pool) testSchema = await createTestSchema(pool);
  });
  afterAll(async () => {
    await testSchema.drop();
  });

  async function fresh(): Promise<NonNullable<typeof pool>> {
    if (!pool) throw new Error('unreachable');

    await testSchema.reset();

    return pool;
  }

  plannerStateStoreContract(async () => ({
    store: new PostgresPlannerStateStore(await fresh(), { schema: schema() }),
    dispose: noop,
  }));

  executionStoreContract(async () => ({
    store: new PostgresExecutionStore(await fresh(), { schema: schema() }),
    dispose: noop,
  }));

  providerLeaseStoreContract(async () => {
    const clock = new FakeClock(T0);

    return {
      leases: new PostgresProviderLeaseStore(await fresh(), clock, { schema: schema() }),
      ttlMs: 45_000,
      settleMs: 0,
      advance: (ms) => {
        clock.advance(ms);

        return Promise.resolve();
      },
      dispose: noop,
    };
  });

  providerHealthStoreContract(async () => ({
    store: new PostgresProviderHealthStore(await fresh(), { schema: schema() }),
    dispose: noop,
  }));

  payloadStoreContract(async () => ({
    store: new PostgresPayloadStore(await fresh(), { schema: schema() }),
    dispose: noop,
  }));

  describe('query plans', () => {
    it('serves the slot listing from the slot expression index', async () => {
      const p = await fresh();

      await p.query(
        `INSERT INTO "${schema()}"."queries" (id, provider, endpoint, body)
         SELECT n, 'acme', '/v1/q', '{}'::jsonb FROM generate_series(1, 5000) AS n`,
      );
      await p.query(`ANALYZE "${schema()}"."queries"`);
      const client = await p.connect();

      try {
        // Plans on tiny tables prefer a sequential scan; this only checks the index is usable.
        await client.query('SET enable_seqscan = off');
        const plan = await client.query<{ 'QUERY PLAN': string }>(
          `EXPLAIN ${listBySlotSql(schema(), true)}`,
          [7, 100, '0'],
        );
        const text = plan.rows.map((row) => row['QUERY PLAN']).join('\n');

        expect(text).toContain(SLOT_INDEX_NAME);
      } finally {
        await client.query('RESET enable_seqscan');
        client.release();
      }
    });

    it('uses the partial index for due retries', async () => {
      const p = await fresh();
      const client = await p.connect();

      try {
        await client.query('SET enable_seqscan = off');
        const plan = await client.query<{ 'QUERY PLAN': string }>(
          `EXPLAIN SELECT record_id FROM "${schema()}"."executions"
           WHERE status = 'retry_scheduled' AND next_attempt_at <= 1
           ORDER BY next_attempt_at, record_id LIMIT 10`,
        );

        expect(plan.rows.map((row) => row['QUERY PLAN']).join('\n')).toContain(
          'executions_due_retries_idx',
        );
      } finally {
        await client.query('RESET enable_seqscan');
        client.release();
      }
    });
  });
});
