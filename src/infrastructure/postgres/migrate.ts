import type { Pool } from 'pg';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import { SOURCE_ID_TYPE } from './migrations/constants/migration.constants.js';
import { MIGRATIONS } from './migrations/index.js';
import { ensureSlotIndex } from './slot-index.js';
import type { MigrateOptions, MigrateResult, RecordedMigration } from './types/migrate.types.js';
import type { MigrationContext } from './migrations/types/migration.types.js';
import { SCHEMA_MIGRATIONS_TABLE } from './constants/postgres-dependency-check.constants.js';
import { DEFAULT_SCHEMA } from './constants/sql.constants.js';
import { qualified, quoteIdent, toNumber } from './sql.js';

/**
 * Two steps: the versioned migrations (transactional), then the slot index on the source table
 * (non-transactional, CONCURRENTLY, see ensureSlotIndex). The second runs only after the first
 * released its lock, so a process waiting to migrate never blocks the concurrent build.
 */
export async function migrate(pool: Pool, options: MigrateOptions = {}): Promise<MigrateResult> {
  const applied = await applyMigrations(pool, options);
  const slotIndex = await ensureSlotIndex(pool, { sourceSchema: options.sourceSchema ?? 'public' });

  return { applied, slotIndex };
}

/**
 * Forward-only, idempotent, serialised by a session advisory lock (R19). The lock key depends on
 * the schema so unrelated schemas (tests) never wait for each other.
 */
async function applyMigrations(pool: Pool, options: MigrateOptions): Promise<readonly number[]> {
  const schema = options.schema ?? DEFAULT_SCHEMA;
  const context: MigrationContext = {
    schema,
    sourceSchema: options.sourceSchema ?? 'public',
    sourceIdType: options.sourceIdType ?? SOURCE_ID_TYPE.BIGINT,
  };
  const table = qualified(schema, SCHEMA_MIGRATIONS_TABLE);
  const lockKey = `dispatcher-migrate:${schema}`;
  const client = await pool.connect();
  const applied: number[] = [];
  // An object instead of a `let`, because TypeScript does not see a write in a catch that rethrows
  // from a finally block and would treat the session as always reusable there.
  const session = { reusable: true };

  try {
    // Waiting for the lock may take as long as another process' migration.
    await client.query('SET statement_timeout = 0');
    await client.query('SET lock_timeout = 0');
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [lockKey]);

    try {
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema)}`);
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${table} (
           version INTEGER PRIMARY KEY,
           name TEXT NOT NULL,
           applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
         )`,
      );
      const recorded = await client.query<{ version: number; name: string }>(
        `SELECT version, name FROM ${table}`,
      );
      const history: RecordedMigration[] = recorded.rows.map((row) => ({
        version: toNumber(row.version),
        name: row.name,
      }));
      const doneVersions = new Set(history.map((entry) => entry.version));
      const mismatch = describeHistoryMismatch(history, MIGRATIONS);

      if (mismatch !== null)
        throw new AppError(ERROR_CODE.MIGRATION_HISTORY_MISMATCH, { detail: mismatch });

      for (const migration of MIGRATIONS) {
        if (doneVersions.has(migration.version)) continue;

        await client.query('BEGIN');

        try {
          for (const statement of migration.statements(context)) await client.query(statement);
          await client.query(`INSERT INTO ${table} (version, name) VALUES ($1, $2)`, [
            migration.version,
            migration.name,
          ]);
          await client.query('COMMIT');
        } catch (error) {
          // Best effort: when the connection is gone ROLLBACK fails too, and that must not
          // replace the error that explains why the migration did not apply.
          try {
            await client.query('ROLLBACK');
          } catch {
            session.reusable = false;
          }

          throw error;
        }

        applied.push(migration.version);
      }
    } finally {
      // A session that failed to roll back is not reusable; the server drops its advisory lock
      // when the connection closes.
      if (session.reusable)
        await client.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]);
    }
  } finally {
    if (session.reusable) {
      // Do not hand a client with disabled timeouts back to the pool.
      await client.query('RESET statement_timeout').catch(() => undefined);
      await client.query('RESET lock_timeout').catch(() => undefined);
      client.release();
    } else {
      client.release(true);
    }
  }

  return applied;
}

/**
 * The migrator only moves forward over a history it recognises. A recorded version this
 * release does not ship means a newer release already migrated the database; a recorded name that
 * differs from the code's means a shipped migration was edited or renumbered. Either way applying
 * "the rest" would run against a schema nobody here has seen, so it refuses before changing anything.
 */
function describeHistoryMismatch(
  recorded: readonly RecordedMigration[],
  known: readonly RecordedMigration[],
): string | null {
  const byVersion = new Map(known.map((migration) => [migration.version, migration.name]));
  const problems: string[] = [];

  for (const { version, name } of [...recorded].sort((a, b) => a.version - b.version)) {
    const expected = byVersion.get(version);

    if (expected === undefined) {
      problems.push(
        `database has migration ${String(version)} '${name}' that this release does not know: ` +
          'deploy the newer release or restore the database from a backup taken before it',
      );
    } else if (expected !== name) {
      problems.push(
        `migration ${String(version)} is recorded as '${name}' but this release ships '${expected}': ` +
          'a shipped migration was edited or renumbered; restore its original name and version ' +
          'and add a new migration instead',
      );
    }
  }

  return problems.length === 0 ? null : `Refusing to migrate: ${problems.join('; ')}.`;
}
