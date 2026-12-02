import type { Pool } from 'pg';
import { qualified } from '../../infrastructure/postgres/sql.js';
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_SOURCE_SCHEMA,
  ID_TYPE,
  SOURCE_TABLE,
} from './constants/seed-db.constants.js';
import type { InsertOptions } from './types/seed-db.types.js';
import type { SeedPlan } from './types/seed-plan.types.js';
import { seedRows } from './seed-plan.js';

/**
 * Inserts the plan's rows into the source table in batches, one UNNEST statement per batch
 * (parameterised). Ids continue after the current maximum unless the table was truncated.
 * Returns how many rows were inserted.
 */
export async function insertQueries(
  pool: Pool,
  plan: Omit<SeedPlan, 'firstId'>,
  options: InsertOptions = {},
): Promise<number> {
  const table = qualified(options.sourceSchema ?? DEFAULT_SOURCE_SCHEMA, SOURCE_TABLE);
  const idType = options.idType ?? ID_TYPE.BIGINT;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;

  if (options.truncate) await pool.query(`TRUNCATE ${table}`);

  const max = await pool.query<{ max: string | null }>(
    idType === ID_TYPE.BIGINT
      ? `SELECT max(id)::text AS max FROM ${table}`
      : `SELECT count(*)::text AS max FROM ${table}`,
  );
  const firstId = Number(max.rows[0]?.max ?? 0) + 1;

  let inserted = 0;
  let batch: { id: number; provider: string; endpoint: string; body: string }[] = [];

  /** Writes the pending batch with one statement and empties it. */
  const flush = async (): Promise<void> => {
    if (batch.length === 0) return;

    const result = await pool.query(
      `INSERT INTO ${table} (id, provider, endpoint, body)
       SELECT * FROM unnest($1::${idType}[], $2::text[], $3::text[], $4::jsonb[])
       ON CONFLICT (id) DO NOTHING`,
      [
        batch.map((row) =>
          idType === ID_TYPE.BIGINT ? row.id : `q-${String(row.id).padStart(7, '0')}`,
        ),
        batch.map((row) => row.provider),
        batch.map((row) => row.endpoint),
        batch.map((row) => row.body),
      ],
    );

    inserted += result.rowCount ?? 0;
    batch = [];
  };

  for (const row of seedRows({ ...plan, firstId })) {
    batch.push(row);
    if (batch.length >= batchSize) await flush();
  }

  await flush();

  return inserted;
}
