import type { Pool } from 'pg';
import {
  DEPENDENCY_NAME,
  DEPENDENCY_PROBLEM,
  DEPENDENCY_STATUS,
} from '../../shared/kernel/index.js';
import type { DependencyCheck, DependencyStatus } from '../../shared/kernel/index.js';
import {
  PERMANENT_SQLSTATE,
  SCHEMA_MIGRATIONS_TABLE,
} from './constants/postgres-dependency-check.constants.js';
import { DEFAULT_SCHEMA } from './constants/sql.constants.js';
import { MIGRATIONS } from './migrations/index.js';
import type { PostgresOptions } from './types/sql.types.js';
import { qualified, toNumber } from './sql.js';

/**
 * The database is up when it answers and its schema has every migration this release ships. One
 * query does both, so readiness costs the same as a bare `SELECT 1` and a process never starts
 * against a database the migrator has not caught up. A schema ahead of the code is fine: migrations
 * only add (expand now, remove in a later release, R19), so the release being replaced keeps
 * working while a deploy rolls out.
 */
export class PostgresDependencyCheck implements DependencyCheck {
  readonly name = DEPENDENCY_NAME.DATABASE;
  private readonly table: string;
  private readonly requiredVersion = Math.max(...MIGRATIONS.map((m) => m.version));

  constructor(
    private readonly pool: Pool,
    options: PostgresOptions = {},
  ) {
    this.table = qualified(options.schema ?? DEFAULT_SCHEMA, SCHEMA_MIGRATIONS_TABLE);
  }

  /** Reads the latest applied migration; any failure becomes a down status. */
  async check(): Promise<DependencyStatus> {
    try {
      const result = await this.pool.query<{ version: unknown }>(
        `SELECT coalesce(max(version), 0) AS version FROM ${this.table}`,
      );
      const applied = toNumber(result.rows[0]?.version ?? 0);

      return applied >= this.requiredVersion
        ? { status: DEPENDENCY_STATUS.UP }
        : {
            status: DEPENDENCY_STATUS.DOWN,
            problem: DEPENDENCY_PROBLEM.SCHEMA_BEHIND,
            permanent: true,
          };
    } catch (error) {
      return statusOfError(error);
    }
  }
}

/** A permanent problem when the SQLSTATE says so; anything else is unreachable and may recover. */
function statusOfError(error: unknown): DependencyStatus {
  const code = sqlStateOf(error);
  const problem = code === undefined ? undefined : PERMANENT_SQLSTATE[code];

  return problem === undefined
    ? { status: DEPENDENCY_STATUS.DOWN, problem: DEPENDENCY_PROBLEM.UNREACHABLE, permanent: false }
    : { status: DEPENDENCY_STATUS.DOWN, problem, permanent: true };
}

/** The SQLSTATE `pg` attaches as `code`; network errors carry an errno name there instead. */
function sqlStateOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;

  return typeof error.code === 'string' ? error.code : undefined;
}
