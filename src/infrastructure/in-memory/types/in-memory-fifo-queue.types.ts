import type { ExecutionMessage } from '../../../dispatch/index.js';
import type { Clock } from '../../../shared/kernel/index.js';

/** Clock and SQS-like limits; times are in milliseconds. */
export interface InMemoryFifoQueueOptions {
  readonly clock: Clock;
  readonly visibilityTimeoutMs?: number;
  readonly maxReceiveCount?: number;
  readonly dedupWindowMs?: number;
}

/** A message as the queue keeps it, with its delivery bookkeeping. */
export interface StoredMessage {
  readonly seq: number;
  readonly message: ExecutionMessage;
  receiveCount: number;
  invisibleUntil: number;
  receipt: string | null;
}
