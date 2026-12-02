import type { DeliveryProcessor, ExecutionInbox } from '../../../dispatch/index.js';
import type { Logger, Metrics } from '../../../shared/kernel/index.js';
import type { RECORD_OUTCOME_KIND } from '../constants/worker-handler.constants.js';

/** What the Lambda worker handler depends on. */
export interface WorkerHandlerDeps {
  readonly processor: DeliveryProcessor;
  /** Only `hold` is used: Lambda's event source deletes the records that are not reported failed. */
  readonly visibility: Pick<ExecutionInbox, 'hold'>;
  readonly logger: Logger;
  readonly metrics: Metrics;
}

/** How one SQS record ended: done, postponed for `forMs`, or to be redelivered. */
export type RecordOutcome =
  | { readonly kind: typeof RECORD_OUTCOME_KIND.ACKED }
  | { readonly kind: typeof RECORD_OUTCOME_KIND.HELD; readonly forMs: number }
  | { readonly kind: typeof RECORD_OUTCOME_KIND.FAILED };
