import type {
  ExecutionInbox,
  ExecutionMessage,
  ExecutionQueue,
} from '../../../src/dispatch/index.js';

/** Queue surface the simulator needs beyond the ports. */
export interface SimQueue extends ExecutionQueue, ExecutionInbox {
  /** Messages that ran out of deliveries and were set aside. */
  deadLetters(): readonly ExecutionMessage[];
  /** Messages still waiting in the queue, visible or not. */
  pendingCount(): number;
}

/** A message in the unordered queue with its delivery bookkeeping. */
export interface Stored {
  readonly message: ExecutionMessage;
  receiveCount: number;
  invisibleUntil: number;
  receipt: string | null;
}
