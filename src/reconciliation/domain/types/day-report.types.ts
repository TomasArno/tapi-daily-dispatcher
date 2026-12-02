import type { StatusCounts } from '../../../dispatch/index.js';
import type { BusinessDate, ProviderId, RecordId } from '../../../shared/kernel/index.js';

/** Records with no execution for the day, counted, with a bounded sample of their ids. */
export interface RecordsWithoutExecution {
  readonly count: number;
  /** Bounded sample, for investigation without dumping the table. */
  readonly sampleIds: readonly RecordId[];
}

/** One provider's share of the day: its records, executions by status and records without one. */
export interface ProviderBreakdown {
  readonly provider: ProviderId;
  readonly records: number;
  readonly byStatus: StatusCounts;
  /** Records of this provider the planner never reached. */
  readonly missing: number;
  /** Records of this provider that were planned and have no execution. */
  readonly unprocessed: number;
}

/** Closing picture of one business date (I5: whatever did not finish is reported here). */
export interface DayReport {
  readonly date: BusinessDate;
  readonly generatedAt: number;
  /** False while the day is still running: nothing was expired. */
  readonly dayClosed: boolean;
  readonly expiredNow: number;
  /** Rows of the catalog, valid or not. */
  readonly totalRecords: number;
  /** Rows that are not valid records (empty provider or endpoint...): never planned. */
  readonly invalidRecords: number;
  readonly totalExecutions: number;
  readonly byStatus: StatusCounts;
  /**
   * Records without an execution whose slot is past the planner's mark: never planned, or lost
   * planning. While the day runs it also holds the slots not due yet.
   */
  readonly missing: RecordsWithoutExecution;
  /**
   * Records without an execution whose slot the planner reached: still queued behind their
   * provider, lost by the queue, or added to the catalog after their slot.
   */
  readonly unprocessed: RecordsWithoutExecution;
  /**
   * Completed executions (terminal, not expired) over everything that should have finished
   * (executions + missing + unprocessed); null when nothing was expected (empty catalog, wrong
   * schema), never a misleading 100%.
   */
  readonly completionRate: number | null;
  readonly byProvider: readonly ProviderBreakdown[];
}

/**
 * A cheap, read-only picture of one business date: counts only, no catalog scan and no expiry.
 * `withoutExecution` is estimated as records minus executions (invalid rows and executions of
 * since-deleted records blur it); the exact lists come from the full reconciliation.
 */
export interface DaySummary {
  readonly date: BusinessDate;
  readonly generatedAt: number;
  readonly dayClosed: boolean;
  /** Rows of the catalog, valid or not. */
  readonly totalRecords: number;
  readonly totalExecutions: number;
  readonly withoutExecution: number;
  readonly byStatus: StatusCounts;
  /** Completed executions (terminal, not expired) over the larger of records and executions; null when that is 0. */
  readonly completionRate: number | null;
  readonly byProvider: readonly {
    readonly provider: ProviderId;
    readonly byStatus: StatusCounts;
  }[];
}
