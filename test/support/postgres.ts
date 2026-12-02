import './env.js';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { SOURCE_ID_TYPE } from '../../src/infrastructure/postgres/index.js';
import type { SourceIdType } from '../../src/infrastructure/postgres/index.js';
import { createPool } from '../../src/infrastructure/postgres/index.js';
import { migrate } from '../../src/infrastructure/postgres/index.js';
import { DATABASE_URL, OWN_TABLES } from './constants/postgres.constants.js';
import type { TestSchema } from './types/postgres.types.js';

export { DATABASE_URL } from './constants/postgres.constants.js';
export type { TestSchema } from './types/postgres.types.js';

/**
 * R30: without the service, local runs skip and CI fails. Returns null to skip; throws in CI so
 * a green pipeline can never mean "nothing ran".
 */
export async function connectPostgres(): Promise<Pool | null> {
  const pool = createPool({ connectionString: DATABASE_URL, max: 10 });

  try {
    await pool.query('SELECT 1');

    return pool;
  } catch (error) {
    await pool.end().catch(() => undefined);

    if (process.env.CI) {
      throw new Error(
        `Postgres is required in CI but unreachable at DATABASE_URL: ${String(error)}`,
        { cause: error },
      );
    }

    return null;
  }
}

/**
 * A throwaway schema holding our tables and its own copy of the source table `queries`. The id is
 * BIGINT by default, like the production table; TEXT is there to prove the catalog serves both.
 */
export async function createTestSchema(
  pool: Pool,
  options: { readonly sourceIdType?: SourceIdType } = {},
): Promise<TestSchema> {
  const schema = `t_${randomUUID().replaceAll('-', '')}`;

  await migrate(pool, {
    schema,
    sourceSchema: schema,
    sourceIdType: options.sourceIdType ?? SOURCE_ID_TYPE.BIGINT,
  });

  return {
    schema,
    reset: async () => {
      await pool.query(
        `TRUNCATE ${OWN_TABLES.map((table) => `"${schema}"."${table}"`).join(', ')}`,
      );
    },
    drop: async () => {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    },
  };
}
