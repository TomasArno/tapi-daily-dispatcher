import type { QueuedMessage } from '../../domain/types/execution-message.types.js';

/**
 * Producer side of the dispatch queue. Messages of one `groupKey` are delivered in order;
 * a `dedupKey` already sent within the service's window is accepted and silently dropped.
 * Adapters split into service-sized batches.
 */
export interface ExecutionQueue {
  /** Sends the messages to the queue; a duplicate within the dedup window is not an error. */
  enqueue(messages: readonly QueuedMessage[]): Promise<void>;
}
