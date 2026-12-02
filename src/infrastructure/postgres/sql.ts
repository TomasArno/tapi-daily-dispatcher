import type { Pool, QueryResult } from 'pg';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import { POOL_DEFAULT } from './constants/pool.constants.js';
import { COLUMN_TYPE, IDENTIFIER, STATEMENT_TIMEOUT_SETTING } from './constants/sql.constants.js';
import type { Queryable, Row, TimedQueryConfig } from './types/sql.types.js';

/** Identifiers cannot be bound as parameters, so they are whitelisted instead (R7). */
export function quoteIdent(name: string): string {
  if (!IDENTIFIER.test(name)) throw new AppError(ERROR_CODE.INVALID_SQL_IDENTIFIER, { name });

  return `"${name}"`;
}

/** Schema-qualified, quoted table name. */
export function qualified(schema: string, table: string): string {
  return `${quoteIdent(schema)}.${quoteIdent(table)}`;
}

/** A text value as a SQL literal, for the statements that cannot take bound parameters (DDL, DO). */
export function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** `pg` types rows as `any`; this pins them to `unknown` so every column is checked on read. */
export function run(
  db: Queryable,
  text: string,
  values?: readonly unknown[],
): Promise<QueryResult<Row>> {
  return db.query<Row>(text, values === undefined ? undefined : [...values]);
}

/**
 * Runs one statement with a statement_timeout of its own, for the few that read a whole day or
 * the whole source table. `set_config(..., true)` is `SET LOCAL`: inside a transaction it scopes
 * the setting to this statement, so the connection goes back to the pool with the default. The client-side timeout moves with it, keeping the same
 * margin as the pool's. A client whose statement failed may still be busy on the server, so it is
 * discarded instead of reused.
 */
export async function runWithStatementTimeout(
  pool: Pick<Pool, 'connect'>,
  timeoutMs: number,
  text: string,
  values: readonly unknown[] = [],
): Promise<QueryResult<Row>> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', [
      STATEMENT_TIMEOUT_SETTING,
      String(Math.trunc(timeoutMs)),
    ]);
    const query: TimedQueryConfig = {
      text,
      values: [...values],
      query_timeout: timeoutMs + POOL_DEFAULT.QUERY_TIMEOUT_MARGIN_MS,
    };
    const result = await client.query<Row>(query);

    await client.query('COMMIT');
    client.release();

    return result;
  } catch (error) {
    client.release(true);
    throw error;
  }
}

/** BIGINT columns arrive as strings; epoch milliseconds fit a double exactly. */
export function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;

  if (typeof value === 'string') {
    const parsed = Number(value);

    if (Number.isFinite(parsed)) return parsed;
  }

  throw new AppError(ERROR_CODE.UNEXPECTED_COLUMN_TYPE, {
    expected: COLUMN_TYPE.NUMERIC,
    actual: typeof value,
  });
}

/** Like `toNumber`, but keeps SQL NULL as null. */
export function toNullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : toNumber(value);
}

/** A text column, checked rather than cast. */
export function toText(value: unknown): string {
  if (typeof value === 'string') return value;

  throw new AppError(ERROR_CODE.UNEXPECTED_COLUMN_TYPE, {
    expected: COLUMN_TYPE.TEXT,
    actual: typeof value,
  });
}
