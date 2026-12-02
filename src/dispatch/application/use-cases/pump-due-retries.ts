import { METRIC } from '../../../shared/kernel/index.js';
import { queuedMessageOf } from '../../domain/execution-message.js';
import type { Execution } from '../../domain/execution.js';
import { DEFAULT_MAX_BATCHES } from './constants/pump-due-retries.constants.js';
import type { PumpDueRetriesDeps } from './types/pump-due-retries.types.js';

/**
 * Spec §7.4. SQS FIFO has no per-message delay, so backoff lives in the execution and this pump
 * turns due retries into messages. Enqueue first, mark second: a crash in between duplicates
 * (harmless, I6) instead of losing the retry.
 */
export class PumpDueRetries {
  constructor(private readonly deps: PumpDueRetriesDeps) {}

  /** Enqueues every due retry, batch by batch, and returns how many it enqueued. */
  async execute(): Promise<number> {
    const { batchSize, maxBatches = DEFAULT_MAX_BATCHES } = this.deps.options;
    const now = this.deps.clock.now();
    let enqueued = 0;

    for (let batch = 0; batch < maxBatches; batch++) {
      const due = await this.deps.executions.listDueRetries({
        now,
        enqueuedBefore: now - this.deps.policy.requeueGraceMs,
        limit: batchSize,
      });

      if (due.length === 0) break;

      await this.deps.queue.enqueue(due.map((execution) => this.retryMessage(execution, now)));

      // One save at a time, inline: a conflict on one execution never hides another.
      for (const execution of due) {
        execution.markRetryEnqueued(now);
        // A stale save means the execution moved on (started, parked): nothing left to mark.
        await this.deps.executions.save(execution);
        this.deps.metrics.increment(METRIC.DISPATCH_RETRY_ENQUEUED, {
          provider: execution.provider,
        });
      }

      enqueued += due.length;
      if (due.length < batchSize) break;
    }

    if (enqueued > 0) this.deps.logger.info('due retries enqueued', { count: enqueued });

    return enqueued;
  }

  /** The queue message that starts the execution's next attempt, keyed by its schedule. */
  private retryMessage(execution: Execution, now: number) {
    return queuedMessageOf(
      {
        recordId: execution.recordId,
        provider: execution.provider,
        businessDate: execution.businessDate,
        attempt: execution.attemptsStarted + 1,
      },
      execution.nextAttemptAt ?? now,
    );
  }
}
