import type { EnsuredQueues } from '../../../src/infrastructure/sqs/index.js';

export interface TestQueues extends EnsuredQueues {
  /** Deletes the main queue and its dead-letter queue. */
  drop(): Promise<void>;
}
