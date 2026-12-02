import type { BatchResultErrorEntry, SQSClient } from '@aws-sdk/client-sqs';
import { SendMessageBatchCommand } from '@aws-sdk/client-sqs';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import type { ExecutionQueue, QueuedMessage } from '../../dispatch/index.js';
import { encodeMessage } from './message-codec.js';
import { SETTLED_STATUS } from './constants/sqs-execution-inbox.constants.js';
import {
  SQS_BATCH_SIZE,
  SQS_SEND_CONCURRENCY,
  UNKNOWN_FAILURE_CODE,
} from './constants/sqs-execution-queue.constants.js';
import { chunk, sqsId } from './sqs-ids.js';

/** A SendMessageBatch call reported failed entries; carries how many failed per error code. */
export class SqsBatchError extends AppError<typeof ERROR_CODE.SQS_BATCH_FAILED> {
  override readonly name = 'SqsBatchError';

  constructor(readonly failures: readonly { readonly code: string; readonly count: number }[]) {
    super(ERROR_CODE.SQS_BATCH_FAILED, { failures });
  }
}

/**
 * Producer side of the FIFO queue. Batches go out in waves of `SQS_SEND_CONCURRENCY`, so messages
 * of one group can reach the queue in another order than the input. Nothing depends on that
 * order: every message is one execution, and the worker checks the attempt number against the
 * stored execution. A failure throws: the caller re-enqueues, and the dedup ids make the part that
 * did go through harmless.
 */
export class SqsExecutionQueue implements ExecutionQueue {
  constructor(
    private readonly client: SQSClient,
    private readonly queueUrl: string,
  ) {}

  /**
   * Sends the messages in batches, a wave at a time, and throws if a send fails or any entry is
   * rejected. A wave is awaited whole before throwing, so no send is still in flight when the
   * caller tries again, and the waves after a failed one are not sent.
   */
  async enqueue(messages: readonly QueuedMessage[]): Promise<void> {
    for (const wave of chunk(chunk(messages, SQS_BATCH_SIZE), SQS_SEND_CONCURRENCY)) {
      const settled = await Promise.allSettled(wave.map((batch) => this.sendBatch(batch)));
      const thrown = settled.find((result) => result.status === SETTLED_STATUS.REJECTED);

      if (thrown !== undefined) throw thrown.reason;

      const failures = failuresByCode(
        settled.flatMap((result) =>
          result.status === SETTLED_STATUS.FULFILLED ? result.value : [],
        ),
      );

      if (failures.length > 0) throw new SqsBatchError(failures);
    }
  }

  /** One SendMessageBatch call; returns the entries SQS rejected. */
  private async sendBatch(batch: readonly QueuedMessage[]): Promise<BatchResultErrorEntry[]> {
    const result = await this.client.send(
      new SendMessageBatchCommand({
        QueueUrl: this.queueUrl,
        Entries: batch.map((queued, index) => ({
          Id: String(index),
          MessageBody: encodeMessage(queued.message),
          MessageGroupId: sqsId(queued.groupKey),
          MessageDeduplicationId: sqsId(queued.dedupKey),
        })),
      }),
    );

    return result.Failed ?? [];
  }
}

/** Counts rejected entries per error code, which is all the error and the logs need of them. */
function failuresByCode(
  failed: readonly BatchResultErrorEntry[],
): { readonly code: string; readonly count: number }[] {
  const counts = failed.reduce((byCode, entry) => {
    const code = entry.Code ?? UNKNOWN_FAILURE_CODE;

    return byCode.set(code, (byCode.get(code) ?? 0) + 1);
  }, new Map<string, number>());

  return [...counts].map(([code, count]) => ({ code, count }));
}
