import type { StatusCounts } from '../../../dispatch/index.js';
import type { BusinessDate, ProviderId, RecordId } from '../../../shared/kernel/index.js';

/** Records that have no execution for the day: never planned or lost. */
export interface MissingRecords {
  readonly count: number;
  /** Bounded sample, for investigation without dumping the table. */
  readonly sampleIds: readonly RecordId[];
}

/** One provider's share of the day: its records, executions by status and missing records. */
export interface ProviderBreakdown {
  readonly provider: ProviderId;
  readonly records: number;
  readonly byStatus: StatusCounts;
  readonly missing: number;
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
  readonly missing: MissingRecords;
  /**
   * Terminal executions over everything that should have finished (executions + missing);
   * null when nothing was expected (empty catalog, wrong schema), never a misleading 100%.
   */
  readonly completionRate: number | null;
  readonly byProvider: readonly ProviderBreakdown[];
}

/**
 * A cheap, read-only picture of one business date: counts only, no catalog scan and no expiry.
 * `withoutExecution` is estimated as records minus executions (invalid rows and executions of
 * since-deleted records blur it); the exact "missing" list comes from the full reconciliation.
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
  /** Terminal executions over the larger of records and executions; null when that is 0. */
  readonly completionRate: number | null;
  readonly byProvider: readonly {
    readonly provider: ProviderId;
    readonly byStatus: StatusCounts;
  }[];
}
