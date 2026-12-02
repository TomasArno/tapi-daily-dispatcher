import type { Pool } from 'pg';
import { z } from 'zod';
import type {
  DueRetriesQuery,
  ExecutionStore,
  ExecutionSummary,
  SaveExecutionResult,
  StatusCounts,
  StuckQuery,
} from '../../dispatch/index.js';
import {
  EXECUTION_STATUSES,
  Execution,
  SAVE_RESULT_KIND,
  emptyStatusCounts,
} from '../../dispatch/index.js';
import type {
  BusinessDate,
  ExecutionId,
  Page,
  ProviderId,
  RecordId,
} from '../../shared/kernel/index.js';
import { parseExecutionId, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import { decodeCursor, encodeCursor } from './cursor.js';
import { EXECUTION_COLUMNS } from './constants/execution-row.constants.js';
import { rowToSnapshot, snapshotToParams } from './execution-row.js';
import { OPEN } from './constants/postgres-execution-store.constants.js';
import { DEFAULT_SCHEMA } from './constants/sql.constants.js';
import { qualified, toNumber, toText, run } from './sql.js';
import type { PostgresOptions } from './types/sql.types.js';

/**
 * Optimistic concurrency lives in the statements: a new execution is an INSERT that yields to an
 * existing row, and every later save is one UPDATE ... WHERE version = $n (R13). No read before
 * write, so there is no window to lose.
 */
export class PostgresExecutionStore implements ExecutionStore {
  private readonly table: string;

  constructor(
    private readonly pool: Pool,
    options: PostgresOptions = {},
  ) {
    this.table = qualified(options.schema ?? DEFAULT_SCHEMA, 'executions');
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
       WHERE status = 'retry_scheduled' AND next_attempt_at <= $1
         AND (retry_enqueued_at IS NULL OR retry_enqueued_at <= $2)
       ORDER BY next_attempt_at, record_id
       LIMIT $3`,
      [query.now, query.enqueuedBefore, query.limit],
    );

    return rows.map((row) => Execution.fromSnapshot(rowToSnapshot(row)));
  }

  /** In-progress executions whose last attempt started before the cut-off, oldest first. */
  async listStuck(query: StuckQuery): Promise<readonly Execution[]> {
    const { rows } = await run(
      this.pool,
      `SELECT ${EXECUTION_COLUMNS} FROM ${this.table}
       WHERE status = 'in_progress' AND last_attempt_started_at < $1
       ORDER BY last_attempt_started_at, record_id
       LIMIT $2`,
      [query.startedBefore, query.limit],
    );

    return rows.map((row) => Execution.fromSnapshot(rowToSnapshot(row)));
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
             WHERE business_date = $1 AND ${OPEN}
             ORDER BY record_id LIMIT $2`,
            [date, limit + 1],
          )
        : await run(
            this.pool,
            `SELECT ${EXECUTION_COLUMNS} FROM ${this.table}
             WHERE business_date = $1 AND ${OPEN} AND record_id > $2
             ORDER BY record_id LIMIT $3`,
            [date, after, limit + 1],
          );
    const items = rows.slice(0, limit).map((row) => Execution.fromSnapshot(rowToSnapshot(row)));
    const last = items.at(-1);

    return {
      items,
      nextCursor: rows.length > limit && last ? encodeCursor(last.recordId) : null,
    };
  }

  /** Counts the executions of a day by status, overall and per provider, in one grouped query. */
  async summarize(date: BusinessDate): Promise<ExecutionSummary> {
    const { rows } = await run(
      this.pool,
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
