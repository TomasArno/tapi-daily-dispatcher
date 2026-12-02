import type { QueryCatalog } from '../../../../catalog/index.js';
import type { ExecutionStore } from '../../../../dispatch/index.js';
import type { PlannerStateStore } from '../../../../planning/index.js';
import type {
  BusinessCalendar,
  Clock,
  Logger,
  Metrics,
  ProviderId,
  RecordId,
} from '../../../../shared/kernel/index.js';
import type { WITHOUT_EXECUTION } from '../constants/reconcile-day.constants.js';

/** Collaborators and limits of `ReconcileDay`. */
export interface ReconcileDayDeps {
  readonly clock: Clock;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly calendar: BusinessCalendar;
  readonly catalog: QueryCatalog;
  readonly executions: ExecutionStore;
  /** Read only: the mark tells planned records from those the planner never reached. */
  readonly plannerState: Pick<PlannerStateStore, 'get'>;
  /**
   * `pageSize`: rows per page; `missingSampleSize`: how many ids each list of records without an
   * execution samples; `leaseTtlMs`: an attempt younger than this may still answer, so it is not
   * expired yet.
   */
  readonly options: {
    readonly pageSize: number;
    readonly missingSampleSize: number;
    readonly leaseTtlMs: number;
  };
}

/** Why a record has no execution: never planned, or planned and not processed. */
export type WithoutExecutionKind = (typeof WITHOUT_EXECUTION)[keyof typeof WITHOUT_EXECUTION];

/** A running count with a bounded sample of ids. */
export interface SampledCount {
  count: number;
  sample: RecordId[];
}

/** Per-provider running totals while the catalog is scanned. */
export type ProviderTally = { records: number } & Record<WithoutExecutionKind, number>;

/** Running totals while the catalog is scanned page by page. */
export type CatalogTally = {
  total: number;
  invalid: number;
  perProvider: Map<ProviderId, ProviderTally>;
} & Record<WithoutExecutionKind, SampledCount>;
