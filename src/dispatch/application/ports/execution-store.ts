import type {
  BusinessDate,
  ExecutionId,
  Page,
  ProviderId,
  RecordId,
} from '../../../shared/kernel/index.js';
import type { Execution } from '../../domain/execution.js';
import type { StatusCounts } from '../../domain/types/execution-status.types.js';
import type { SAVE_RESULT_KIND } from '../constants/port-results.constants.js';

/** On success, `execution` is the persisted aggregate carrying its new version. */
export type SaveExecutionResult =
  | { readonly kind: typeof SAVE_RESULT_KIND.SAVED; readonly execution: Execution }
  | { readonly kind: typeof SAVE_RESULT_KIND.STALE };

/** Which waiting retries the pump may enqueue now. */
export interface DueRetriesQuery {
  readonly now: number;
  /** Only executions never enqueued or enqueued at or before this instant. */
  readonly enqueuedBefore: number;
  readonly limit: number;
}

/** Which open attempts the stuck recovery may take. */
export interface StuckQuery {
  /** In-progress executions whose last attempt started strictly before this instant. */
  readonly startedBefore: number;
  readonly limit: number;
}

/** The day's executions counted by status, overall and per provider. */
export interface ExecutionSummary {
  readonly total: number;
  readonly byStatus: StatusCounts;
  readonly byProvider: readonly { readonly provider: ProviderId; readonly counts: StatusCounts }[];
}

/**
 * Source of truth for executions. `save` is conditional on the version the aggregate was read
 * at (0 = must not exist yet) and bumps it by one.
 */
export interface ExecutionStore {
  /** Loads the execution of one record on one date, or null if none was ever started. */
  find(id: ExecutionId): Promise<Execution | null>;
  /** Persists the aggregate if nobody saved it since it was read; `stale` otherwise. */
  save(execution: Execution): Promise<SaveExecutionResult>;
  /** `retry_scheduled` with `nextAttemptAt ≤ now`, oldest `nextAttemptAt` first. */
  listDueRetries(query: DueRetriesQuery): Promise<readonly Execution[]>;
  /** In-progress executions whose open attempt started before the query's cutoff. */
  listStuck(query: StuckQuery): Promise<readonly Execution[]>;
  /** Non-terminal executions of one date, paged by record id. */
  listOpen(date: BusinessDate, cursor: string | null, limit: number): Promise<Page<Execution>>;
  /** Counts the date's executions by status, in total and per provider. */
  summarize(date: BusinessDate): Promise<ExecutionSummary>;
  /** The subset of `recordIds` that already has an execution on that date. */
  findExistingRecordIds(
    date: BusinessDate,
    recordIds: readonly RecordId[],
  ): Promise<ReadonlySet<RecordId>>;
}
