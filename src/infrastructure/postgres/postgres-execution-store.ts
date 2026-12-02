import type { Pool } from 'pg';
import { ZodError, z } from 'zod';
import type {
  DueRetriesQuery,
  ExecutionStore,
  ExecutionSummary,
  SaveExecutionResult,
  StatusCounts,
  StuckQuery,
} from '../../dispatch/index.js';
import {
  EXECUTION_STATUS,
  EXECUTION_STATUSES,
  Execution,
  OPEN_STATUSES,
  SAVE_RESULT_KIND,
  emptyStatusCounts,
} from '../../dispatch/index.js';
import type {
  BusinessDate,
  ExecutionId,
  Logger,
  Metrics,
  Page,
  ProviderId,
  RecordId,
} from '../../shared/kernel/index.js';
import {
  AppError,
  METRIC,
  describeError,
  parseExecutionId,
  toProviderId,
  toRecordId,
} from '../../shared/kernel/index.js';
import { decodeCursor, encodeCursor } from './cursor.js';
import { EXECUTION_COLUMNS } from './constants/execution-row.constants.js';
import { rowToSnapshot, snapshotToParams } from './execution-row.js';
import { DEFAULT_SCHEMA, SCAN_STATEMENT_TIMEOUT_MS } from './constants/sql.constants.js';
import { qualified, toNumber, toText, run, runWithStatementTimeout } from './sql.js';
import type { PostgresExecutionStoreOptions } from './types/postgres-execution-store.types.js';
import type { Row } from './types/sql.types.js';

/**
 * Optimistic concurrency lives in the statements: a new execution is an INSERT that yields to an
 * existing row, and every later save is one UPDATE ... WHERE version = $n (R13). No read before
 * write, so there is no window to lose. Statuses are bound as parameters from EXECUTION_STATUS;
 * `pg` sends unnamed statements, which Postgres plans with the values, so the partial indexes
 * still match.
 *
 * The sweeps (`listDueRetries`, `listStuck`, `listOpen`) leave out a row that does not make a
 * valid execution and report it. `find` and `save` throw on such a row, because their caller
 * asked for that execution.
 */
export class PostgresExecutionStore implements ExecutionStore {
  private readonly table: string;
  private readonly logger: Logger | undefined;
  private readonly metrics: Metrics | undefined;

  constructor(
    private readonly pool: Pool,
    options: PostgresExecutionStoreOptions = {},
  ) {
    this.table = qualified(options.schema ?? DEFAULT_SCHEMA, 'executions');
    this.logger = options.logger;
    this.metrics = options.metrics;
  }

  /** Reads one execution by its composite id; an id that does not parse is simply not found. */
  async find(id: ExecutionId): Promise<Execution | null> {
    const key = parseExecutionId(id);

    if (!key.ok) return null;

    const { rows } = await run(
      this.pool,
      `SELECT ${EXECUTION_COLUMNS} FROM ${this.table} WHERE business_date = $1 AND record_id = $2`,
      [key.value.businessDate, key.value.recordId],
    );
    const row = rows[0];

    return row ? Execution.fromSnapshot(rowToSnapshot(row)) : null;
  }

  /** INSERT for a new execution, version-checked UPDATE for a later one; no match means stale. */
  async save(execution: Execution): Promise<SaveExecutionResult> {
    const snapshot = execution.toSnapshot();
    const params = snapshotToParams(snapshot);
    const nextVersion = snapshot.version + 1;
    const result =
      snapshot.version === 0
        ? await run(
            this.pool,
            `INSERT INTO ${this.table} (business_date, record_id, provider, status, attempts_started,
               attempts, next_attempt_at, retry_enqueued_at, last_attempt_started_at, result,
               created_at, updated_at, version)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb, $11, $12, $13)
             ON CONFLICT (business_date, record_id) DO NOTHING`,
            [...params, nextVersion],
          )
        : await run(
            this.pool,
            `UPDATE ${this.table}
             SET provider = $3, status = $4, attempts_started = $5, attempts = $6::jsonb,
                 next_attempt_at = $7, retry_enqueued_at = $8, last_attempt_started_at = $9,
                 result = $10::jsonb, created_at = $11, updated_at = $12, version = $13
             WHERE business_date = $1 AND record_id = $2 AND version = $14`,
            [...params, nextVersion, snapshot.version],
          );

    if (result.rowCount !== 1) return { kind: SAVE_RESULT_KIND.STALE };

    return {
      kind: SAVE_RESULT_KIND.SAVED,
      execution: Execution.fromSnapshot({ ...snapshot, version: nextVersion }),
    };
  }

  /** Scheduled retries that are due and not enqueued recently, oldest first. */
  async listDueRetries(query: DueRetriesQuery): Promise<readonly Execution[]> {
    const { rows } = await run(
      this.pool,
      `SELECT ${EXECUTION_COLUMNS} FROM ${this.table}
       WHERE status = $1 AND next_attempt_at <= $2
         AND (retry_enqueued_at IS NULL OR retry_enqueued_at <= $3)
       ORDER BY next_attempt_at, record_id
       LIMIT $4`,
      [EXECUTION_STATUS.RETRY_SCHEDULED, query.now, query.enqueuedBefore, query.limit],
    );

    return this.readable(rows);
  }

  /** In-progress executions whose last attempt started before the cut-off, oldest first. */
  async listStuck(query: StuckQuery): Promise<readonly Execution[]> {
    const { rows } = await run(
      this.pool,
      `SELECT ${EXECUTION_COLUMNS} FROM ${this.table}
       WHERE status = $1 AND last_attempt_started_at < $2
       ORDER BY last_attempt_started_at, record_id
       LIMIT $3`,
      [EXECUTION_STATUS.IN_PROGRESS, query.startedBefore, query.limit],
    );

    return this.readable(rows);
  }

  /** One keyset page of the open executions of a day; fetches one extra row to know if more follow. */
  async listOpen(
    date: BusinessDate,
    cursor: string | null,
    limit: number,
  ): Promise<Page<Execution>> {
    const after = cursor === null ? null : decodeCursor(cursor);
    const { rows } =
      after === null
        ? await run(
            this.pool,
            `SELECT ${EXECUTION_COLUMNS} FROM ${this.table}
             WHERE business_date = $1 AND status = ANY($2::text[])
             ORDER BY record_id LIMIT $3`,
            [date, [...OPEN_STATUSES], limit + 1],
          )
        : await run(
            this.pool,
            `SELECT ${EXECUTION_COLUMNS} FROM ${this.table}
             WHERE business_date = $1 AND status = ANY($2::text[]) AND record_id > $3
             ORDER BY record_id LIMIT $4`,
            [date, [...OPEN_STATUSES], after, limit + 1],
          );
    const window = rows.slice(0, limit);
    const last = window.at(-1)?.record_id;

    return {
      items: this.readable(window),
      // The last row looked at, readable or not, so paging moves past a bad row.
      nextCursor: rows.length > limit && typeof last === 'string' ? encodeCursor(last) : null,
    };
  }

  /**
   * Rebuilds the executions of a sweep and leaves out the rows that cannot be rebuilt. One row
   * edited by hand would otherwise stop the retry pump, the stuck recovery and the day close for
   * every other execution.
   */
  private readable(rows: readonly Row[]): Execution[] {
    return rows.flatMap((row) => this.rebuilt(row));
  }

  /** The execution of a row, or nothing after reporting why the row cannot be rebuilt. */
  private rebuilt(row: Row): Execution[] {
    try {
      return [Execution.fromSnapshot(rowToSnapshot(row))];
    } catch (error) {
      if (!isUnreadableRow(error)) throw error;

      this.metrics?.increment(METRIC.DISPATCH_UNREADABLE_EXECUTION);
      this.logger?.error('skipping stored execution that cannot be rebuilt', {
        businessDate: textOrNull(row.business_date),
        recordId: textOrNull(row.record_id),
        ...describeError(error),
      });

      return [];
    }
  }

  /**
   * Counts the executions of a day by status, overall and per provider, in one grouped query. It
   * reads every row of the date, so it runs with the longer scan timeout.
   */
  async summarize(date: BusinessDate): Promise<ExecutionSummary> {
    const { rows } = await runWithStatementTimeout(
      this.pool,
      SCAN_STATEMENT_TIMEOUT_MS,
      `SELECT provider, status, count(*) AS n FROM ${this.table}
       WHERE business_date = $1
       GROUP BY provider, status
       ORDER BY provider`,
      [date],
    );
    const byStatus = emptyStatusCounts();
    const byProvider = new Map<ProviderId, ReturnType<typeof emptyStatusCounts>>();
    let total = 0;

    for (const row of rows) {
      const status = z.enum(EXECUTION_STATUSES).parse(row.status);
      const provider = toProviderId(toText(row.provider));
      const n = toNumber(row.n);

      total += n;
      byStatus[status] += n;
      const counts = byProvider.get(provider) ?? emptyStatusCounts();

      counts[status] += n;
      byProvider.set(provider, counts);
    }

    return {
      total,
      byStatus,
      byProvider: [...byProvider.entries()].map(
        ([provider, counts]): { provider: ProviderId; counts: StatusCounts } => ({
          provider,
          counts,
        }),
      ),
    };
  }

  /** Which of the given records already have an execution on that day. */
  async findExistingRecordIds(
    date: BusinessDate,
    recordIds: readonly RecordId[],
  ): Promise<ReadonlySet<RecordId>> {
    if (recordIds.length === 0) return new Set();

    const { rows } = await run(
      this.pool,
      `SELECT record_id FROM ${this.table} WHERE business_date = $1 AND record_id = ANY($2::text[])`,
      [date, [...recordIds]],
    );

    return new Set(rows.map((row) => toRecordId(toText(row.record_id))));
  }
}

/**
 * True for the errors the row mapping raises about the row itself: a column of the wrong type, a
 * JSON column of another shape, or a state that contradicts its status.
 */
function isUnreadableRow(error: unknown): boolean {
  return error instanceof AppError || error instanceof ZodError;
}

/** A key column for a log line, or null when the driver returned something else. */
function textOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
