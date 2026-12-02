import type { QueryResult } from 'pg';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import { COLUMN_TYPE, IDENTIFIER } from './constants/sql.constants.js';
import type { Queryable, Row } from './types/sql.types.js';

/** Identifiers cannot be bound as parameters, so they are whitelisted instead (R7). */
export function quoteIdent(name: string): string {
  if (!IDENTIFIER.test(name)) throw new AppError(ERROR_CODE.INVALID_SQL_IDENTIFIER, { name });

  return `"${name}"`;
}

/** Schema-qualified, quoted table name. */
export function qualified(schema: string, table: string): string {
  return `${quoteIdent(schema)}.${quoteIdent(table)}`;
}

/** `pg` types rows as `any`; this pins them to `unknown` so every column is checked on read. */
export function run(
  db: Queryable,
  text: string,
  values?: readonly unknown[],
): Promise<QueryResult<Row>> {
  return db.query<Row>(text, values === undefined ? undefined : [...values]);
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
