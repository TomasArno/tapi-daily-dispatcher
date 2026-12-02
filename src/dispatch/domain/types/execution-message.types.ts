import type { BusinessDate, ProviderId, RecordId } from '../../../shared/kernel/index.js';

/** Authorises starting `attempt` of the execution `(recordId, businessDate)`. */
export interface ExecutionMessage {
  readonly recordId: RecordId;
  readonly provider: ProviderId;
  readonly businessDate: BusinessDate;
  readonly attempt: number;
}

/** A message plus the keys the queue orders and deduplicates by. */
export interface QueuedMessage {
  readonly message: ExecutionMessage;
  readonly groupKey: string;
  readonly dedupKey: string;
}
