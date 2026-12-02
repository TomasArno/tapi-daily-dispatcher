import type { QueryCatalog } from '../../../../catalog/index.js';
import type { ExecutionStore } from '../../../../dispatch/index.js';
import type { BusinessCalendar, Clock } from '../../../../shared/kernel/index.js';

/** Collaborators of `SummarizeDay`; the picks keep it from scanning or writing. */
export interface SummarizeDayDeps {
  readonly clock: Clock;
  readonly calendar: BusinessCalendar;
  readonly catalog: Pick<QueryCatalog, 'count'>;
  readonly executions: Pick<ExecutionStore, 'summarize'>;
}
