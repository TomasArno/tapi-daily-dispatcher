import type {
  ExecutionInbox,
  ExecutionMessage,
  ExecutionQueue,
} from '../../../src/dispatch/index.js';

/** One queue seen from both sides (producer and consumer), empty for every test. */
export interface ExecutionQueueHarness {
  readonly queue: ExecutionQueue;
  readonly inbox: ExecutionInbox;
  /** Visibility timeout the queue was created with; short for real services (SQS: ≥ 1 s). */
  readonly visibilityTimeoutMs: number;
  readonly maxReceiveCount: number;
  /** A hold the service can represent exactly (SQS: whole seconds). */
  readonly holdMs: number;
  /** Extra wait past a timeout for services on real time (0 if virtual). */
  readonly settleMs: number;
  /** waitMs passed to receive calls that expect messages. */
  readonly receiveWaitMs: number;
  /** Dedup window, when the harness can move past it cheaply; null skips that test. */
  readonly dedupWindowMs: number | null;
  /** Lets `ms` pass for the queue: virtual time for fakes, a real wait for services. */
  advance(ms: number): Promise<void>;
  /** Messages the queue moved to its dead-letter queue so far. */
  deadLetters(): Promise<readonly ExecutionMessage[]>;
  /** Releases the connections and deletes the queues the harness created. */
  dispose(): Promise<void>;
}
