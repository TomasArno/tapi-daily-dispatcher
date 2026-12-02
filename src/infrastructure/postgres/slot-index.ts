import type { Pool, PoolClient } from 'pg';
import { SLOT_INDEX_OUTCOME } from './constants/slot-index.constants.js';
import { SLOT_INDEX_NAME } from './constants/slot-expression.constants.js';
import { slotIndexDdl } from './slot-expression.js';
import type { SlotIndexOptions, SlotIndexOutcome } from './types/slot-index.types.js';
import { quoteIdent } from './sql.js';

/**
 * Builds the slot expression index on the source table, a live table we do not own, without
 * blocking its writers: `CREATE INDEX CONCURRENTLY`, which cannot run inside a transaction, so it
 * lives outside the versioned (transactional) migrations.
 *
 * - An interrupted concurrent build leaves an INVALID index that `IF NOT EXISTS` would happily
 *   keep; it is detected through `pg_index.indisvalid`, dropped concurrently and rebuilt.
 * - Two processes are serialised by an advisory lock. It is taken with `pg_try_advisory_lock` in a
 *   loop, never a blocking `pg_advisory_lock`: a session waiting inside a statement holds an old
 *   snapshot, and a concurrent build waits for every older snapshot, so the two would wait on
 *   each other.
 */
export async function ensureSlotIndex(
  pool: Pool,
  options: SlotIndexOptions,
): Promise<SlotIndexOutcome> {
  const lockKey = `dispatcher-slot-index:${options.sourceSchema}`;
  const client = await pool.connect();

  try {
    // A concurrent build on a big table takes as long as it takes.
    await client.query('SET statement_timeout = 0');
    await lock(client, lockKey, options.lockPollMs ?? 200);

    try {
      const valid = await indexValidity(client, options.sourceSchema);

      if (valid === true) return SLOT_INDEX_OUTCOME.PRESENT;

      if (valid === false) {
        await client.query(
          `DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(options.sourceSchema)}.${quoteIdent(SLOT_INDEX_NAME)}`,
        );
      }

      await client.query(slotIndexDdl(options.sourceSchema));

      return valid === false ? SLOT_INDEX_OUTCOME.REBUILT : SLOT_INDEX_OUTCOME.CREATED;
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]);
    }
  } finally {
    await client.query('RESET statement_timeout').catch(() => undefined);
    client.release();
  }
}

/** Polls `pg_try_advisory_lock` until the lock is taken; see ensureSlotIndex for why it never blocks. */
async function lock(client: PoolClient, key: string, pollMs: number): Promise<void> {
  for (;;) {
    const { rows } = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
      [key],
    );

    if (rows[0]?.locked === true) return;

    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

/** true = valid, false = present but INVALID, null = absent. */
async function indexValidity(client: PoolClient, sourceSchema: string): Promise<boolean | null> {
  const { rows } = await client.query<{ valid: boolean }>(
    `SELECT i.indisvalid AS valid
     FROM pg_index i
     JOIN pg_class c ON c.oid = i.indexrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relname = $2`,
    [sourceSchema, SLOT_INDEX_NAME],
  );
  const row = rows[0];

  return row === undefined ? null : row.valid;
}
