import type { Logger, Metrics } from '../../../../shared/kernel/index.js';
import type { Delivery, Disposition, ExecutionInbox } from '../../ports/execution-inbox.js';

/** Whatever turns one delivery into a disposition; `ProcessExecution` in production. */
export interface DeliveryProcessor {
  /** Handles the delivery and says whether to ack or hold it. May throw; the drain absorbs it. */
  execute(delivery: Delivery): Promise<Disposition>;
}

/** What `DrainInbox` needs: the queue, the processor, observability and the receive limits. */
export interface DrainInboxDeps {
  readonly inbox: ExecutionInbox;
  readonly processor: DeliveryProcessor;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly options: { readonly maxMessages: number; readonly waitMs: number };
}
