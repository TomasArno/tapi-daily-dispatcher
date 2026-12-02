import type { Context } from 'aws-lambda';
import type { DeliveryProcessor, DispatchPolicy, ExecutionInbox } from '../../../dispatch/index.js';
import type { Clock, Logger, Metrics } from '../../../shared/kernel/index.js';
import type { RECORD_OUTCOME_KIND } from '../constants/worker-handler.constants.js';

/** What the Lambda worker handler depends on. */
export interface WorkerHandlerDeps {
  readonly processor: DeliveryProcessor;
  /** Only `hold` is used: Lambda's event source deletes the records that are not reported failed. */
  readonly visibility: Pick<ExecutionInbox, 'hold'>;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly clock: Clock;
  /** The timeout of one call and how long the batch's messages stay invisible. */
  readonly policy: Pick<DispatchPolicy, 'requestTimeoutMs' | 'queueVisibilityTimeoutMs'>;
}

/** The part of the Lambda context the handler reads: how long until the runtime kills it. */
export type InvocationContext = Pick<Context, 'getRemainingTimeInMillis'>;

/** Milliseconds the invocation can still spend on a record, read when it is about to start one. */
export type TimeLeft = () => number;

/** How one SQS record ended: done, postponed for `forMs`, or to be redelivered. */
export type RecordOutcome =
  | { readonly kind: typeof RECORD_OUTCOME_KIND.ACKED }
  | { readonly kind: typeof RECORD_OUTCOME_KIND.HELD; readonly forMs: number }
  | { readonly kind: typeof RECORD_OUTCOME_KIND.FAILED };
