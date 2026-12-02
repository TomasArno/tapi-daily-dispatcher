import type { Clock, Logger, Metrics } from '../../../../shared/kernel/index.js';
import type { DispatchPolicy } from '../../../domain/types/dispatch-policy.types.js';
import type { ExecutionQueue } from '../../ports/execution-queue.js';
import type { ExecutionStore } from '../../ports/execution-store.js';

/** What `PumpDueRetries` needs; `maxBatches` bounds one run, `batchSize` bounds one query. */
export interface PumpDueRetriesDeps {
  readonly clock: Clock;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly executions: ExecutionStore;
  readonly queue: ExecutionQueue;
  readonly policy: Pick<DispatchPolicy, 'requeueGraceMs'>;
  readonly options: { readonly batchSize: number; readonly maxBatches?: number };
}
