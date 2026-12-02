import type { Logger } from '../../../shared/kernel/index.js';

/** Settings and collaborators of the worker loops. */
export interface WorkerLoopOptions {
  /** `DrainInbox.runOnce`: receive one message, process it, ack/hold; resolves with how many it handled. */
  readonly runOnce: () => Promise<number>;
  /** How many lanes run in parallel. */
  readonly concurrency: number;
  readonly logger: Logger;
  /** Pause after an empty receive. SQS long-polls, so 0 there; in-memory queues need a pause. */
  readonly idleDelayMs?: number;
  /**
   * Called after every iteration, whether it handled messages, found none or failed: the loop is
   * not stuck. Receives the loop's index, so one hung loop among several still shows. The worker
   * process writes its heartbeat file here.
   */
  readonly heartbeat?: (loop: number) => void;
  /** Delay after an unexpected error, in milliseconds: doubles per failure up to `maxMs`. */
  readonly backoff?: { readonly baseMs: number; readonly maxMs: number };
}
