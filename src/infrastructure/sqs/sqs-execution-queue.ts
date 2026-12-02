import type { SQSClient } from '@aws-sdk/client-sqs';
import { SendMessageBatchCommand } from '@aws-sdk/client-sqs';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import type { ExecutionQueue, QueuedMessage } from '../../dispatch/index.js';
import { encodeMessage } from './message-codec.js';
import { SQS_BATCH_SIZE, UNKNOWN_FAILURE_CODE } from './constants/sqs-execution-queue.constants.js';
import { chunk, sqsId } from './sqs-ids.js';

/** A SendMessageBatch call reported failed entries; carries how many failed per error code. */
export class SqsBatchError extends AppError<typeof ERROR_CODE.SQS_BATCH_FAILED> {
  override readonly name = 'SqsBatchError';

  constructor(readonly failures: readonly { readonly code: string; readonly count: number }[]) {
    super(ERROR_CODE.SQS_BATCH_FAILED, { failures });
  }
}

/**
 * Producer side of the FIFO queue. Batches go out one after another, so the order of messages of
 * a group is the order of the input. A partial failure throws: the caller re-enqueues, and the
 * dedup ids make the part that did go through harmless.
 */
export class SqsExecutionQueue implements ExecutionQueue {
  constructor(
    private readonly client: SQSClient,
    private readonly queueUrl: string,
  ) {}

  /** Sends the messages in batches, in order, and throws if any entry is rejected. */
  async enqueue(messages: readonly QueuedMessage[]): Promise<void> {
    for (const batch of chunk(messages, SQS_BATCH_SIZE)) {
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
      const failed = result.Failed ?? [];

      if (failed.length > 0) {
        const byCode = new Map<string, number>();

        for (const entry of failed) {
          const code = entry.Code ?? UNKNOWN_FAILURE_CODE;

          byCode.set(code, (byCode.get(code) ?? 0) + 1);
        }

        throw new SqsBatchError([...byCode].map(([code, count]) => ({ code, count })));
      }
    }
  }
}
