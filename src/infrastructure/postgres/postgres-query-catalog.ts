import type { Pool } from 'pg';
import type { CatalogPage, QueryCatalog, QueryRecord, RecordRef } from '../../catalog/index.js';
import { queryRecordOf, recordRefOf } from '../../catalog/index.js';
import type { Logger, RecordId } from '../../shared/kernel/index.js';
import { decodeCursor, encodeCursor } from './cursor.js';
import { slotExpression, sourceTable } from './slot-expression.js';
import { LIST_COLUMNS, NOT_AN_ID_SQLSTATES } from './constants/postgres-query-catalog.constants.js';
import type { PostgresCatalogOptions } from './types/postgres-query-catalog.types.js';
import { SCAN_STATEMENT_TIMEOUT_MS } from './constants/sql.constants.js';
import { run, runWithStatementTimeout, toNumber } from './sql.js';
import type { Row } from './types/sql.types.js';

/** SQL of the slot listing, exported so a test can EXPLAIN exactly what runs. */
export function listBySlotSql(sourceSchema: string, withCursor: boolean): string {
  return `SELECT ${LIST_COLUMNS} FROM ${sourceTable(sourceSchema)}
    WHERE ${slotExpression()} = $1${withCursor ? ' AND id > $3' : ''}
    ORDER BY id LIMIT $2`;
}

/** SQL of the full listing, with or without the keyset cursor. */
function listAllSql(sourceSchema: string, withCursor: boolean): string {
  return `SELECT ${LIST_COLUMNS} FROM ${sourceTable(sourceSchema)}
    ${withCursor ? 'WHERE id > $2' : ''}
    ORDER BY id LIMIT $1`;
}

/**
 * Read-only view of a table we do not own. Listings page by key (R20): the cursor is the last id
 * looked at, so a page costs an index range scan however deep it is. Ordering and `id > $n` both
 * use the column itself, and Postgres coerces the text cursor to the column's type, so the same
 * SQL serves a BIGINT id (numeric order) or a TEXT id (collation order) consistently.
 *
 * The table is untrusted input: a row that is not a valid record is skipped and counted, and the
 * cursor still moves past it. Bodies are read as `body::text`, so the JSON text reaches the API
 * as stored, without a parse/serialise round trip that would round big numbers.
 */
export class PostgresQueryCatalog implements QueryCatalog {
  private readonly sourceSchema: string;
  private readonly logger: Logger | undefined;

  constructor(
    private readonly pool: Pool,
    options: PostgresCatalogOptions = {},
  ) {
    this.sourceSchema = options.sourceSchema ?? 'public';
    this.logger = options.logger;
  }

  /** The record when the row exists and validates; invalid rows are logged and read as missing. */
  async findById(id: RecordId): Promise<QueryRecord | null> {
    const row = await this.selectById(id);

    if (!row) return null;

    const record = queryRecordOf({
      id: row.record_id,
      provider: row.provider,
      endpoint: row.endpoint,
      body: row.body,
    });

    if (!record.ok) this.logInvalid(row.record_id, record.error);

    return record.ok ? record.value : null;
  }

  /** `id = $1` keeps the primary key usable; a BIGINT id cannot equal a non-numeric string. */
  private async selectById(id: RecordId): Promise<Row | undefined> {
    try {
      const { rows } = await run(
        this.pool,
        `SELECT id::text AS record_id, provider, endpoint, body::text AS body
         FROM ${sourceTable(this.sourceSchema)}
         WHERE id = $1`,
        [id],
      );

      return rows[0];
    } catch (error) {
      if (isNotAnId(error)) return undefined;

      throw error;
    }
  }

  /** One keyset page of the records of a slot, after `cursor`. */
  async listBySlot(slot: number, cursor: string | null, limit: number): Promise<CatalogPage> {
    const after = cursor === null ? null : decodeCursor(cursor);
    const { rows } = await run(
      this.pool,
      listBySlotSql(this.sourceSchema, after !== null),
      after === null ? [slot, limit + 1] : [slot, limit + 1, after],
    );

    return this.toPage(rows, limit);
  }

  /** One keyset page of every record, after `cursor`. */
  async listAll(cursor: string | null, limit: number): Promise<CatalogPage> {
    const after = cursor === null ? null : decodeCursor(cursor);
    const { rows } = await run(
      this.pool,
      listAllSql(this.sourceSchema, after !== null),
      after === null ? [limit + 1] : [limit + 1, after],
    );

    return this.toPage(rows, limit);
  }

  /** Number of rows in the source table, valid or not. A full count, so it gets the longer scan timeout. */
  async count(): Promise<number> {
    const { rows } = await runWithStatementTimeout(
      this.pool,
      SCAN_STATEMENT_TIMEOUT_MS,
      `SELECT count(*) AS n FROM ${sourceTable(this.sourceSchema)}`,
    );

    return toNumber(rows[0]?.n);
  }

  /** Validates one window of rows into a page, dropping and counting the invalid ones. */
  private toPage(rows: readonly Row[], limit: number): CatalogPage {
    const window = rows.slice(0, limit);
    const parsed = window.map((row) => ({
      row,
      ref: recordRefOf({
        id: row.record_id,
        provider: row.provider,
        endpoint: row.endpoint,
        hasBody: row.has_body === true,
        bodyBytes: typeof row.body_bytes === 'number' ? row.body_bytes : undefined,
      }),
    }));
    const invalid = parsed.filter(({ ref }) => !ref.ok);

    invalid.forEach(({ row, ref }) => {
      if (!ref.ok) this.logInvalid(row.record_id, ref.error);
    });
    const items: RecordRef[] = parsed.flatMap(({ ref }) => (ref.ok ? [ref.value] : []));
    const invalidRows = invalid.length;
    const last = window.at(-1)?.record_id;

    return {
      items,
      // The last row looked at, valid or not: paging moves past bad rows.
      nextCursor: rows.length > limit && typeof last === 'string' ? encodeCursor(last) : null,
      invalidRows,
    };
  }

  /** Warns about a skipped row by id and reason only, never its contents. */
  private logInvalid(id: unknown, reason: string): void {
    this.logger?.warn('skipping invalid catalog row', {
      recordId: typeof id === 'string' ? id : null,
      reason,
    });
  }
}

/** 22P02: not a number for a numeric id; 22003: a number out of the id type's range. */
function isNotAnId(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    NOT_AN_ID_SQLSTATES.includes(error.code)
  );
}
