import type { QueryCatalog } from '../../../../catalog/index.js';
import type { ExecutionStore } from '../../../../dispatch/index.js';
import type {
  BusinessCalendar,
  Clock,
  Logger,
  Metrics,
  ProviderId,
  RecordId,
} from '../../../../shared/kernel/index.js';

/** Collaborators and limits of `ReconcileDay`. */
export interface ReconcileDayDeps {
  readonly clock: Clock;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly calendar: BusinessCalendar;
  readonly catalog: QueryCatalog;
  readonly executions: ExecutionStore;
  /** `pageSize`: rows per page; `missingSampleSize`: how many missing ids the report samples. */
  readonly options: { readonly pageSize: number; readonly missingSampleSize: number };
}

/** Running totals while the catalog is scanned page by page. */
export interface CatalogTally {
  total: number;
  invalid: number;
  missing: number;
  sample: RecordId[];
  perProvider: Map<ProviderId, { records: number; missing: number }>;
}
