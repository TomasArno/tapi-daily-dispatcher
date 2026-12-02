import type { SQSClient } from '@aws-sdk/client-sqs';
import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  ReceiveMessageCommand,
} from '@aws-sdk/client-sqs';
import type { Delivery, ExecutionInbox } from '../../dispatch/index.js';
import type { Logger } from '../../shared/kernel/index.js';
import { decodeMessage } from './message-codec.js';
import {
  SETTLED_STATUS,
  SQS_ATTRIBUTE,
  SQS_MAX_RECEIVE,
  SQS_MAX_VISIBILITY_SECONDS,
  SQS_MAX_WAIT_SECONDS,
  STALE_RECEIPT_ERRORS,
  UNKNOWN_ERROR_NAME,
} from './constants/sqs-execution-inbox.constants.js';

/** Converts a hold in milliseconds to whole SQS seconds: rounded up, never negative, capped at 12 hours. */
export function visibilitySeconds(forMs: number): number {
  if (Number.isNaN(forMs) || forMs <= 0) return 0;

  return Math.min(SQS_MAX_VISIBILITY_SECONDS, Math.ceil(forMs / 1_000));
}

/** Consumer side of the FIFO queue: receives, acknowledges and holds messages. */
export class SqsExecutionInbox implements ExecutionInbox {
  constructor(
    private readonly client: SQSClient,
    private readonly queueUrl: string,
    private readonly logger: Logger,
  ) {}

  /**
   * Issues up to `maxMessages` parallel ReceiveMessage calls with MaxNumberOfMessages=1.
   * FIFO group blocking then guarantees at most one in-flight message per group, with no
   * artificial receives: batch receives can return several messages of one group, and giving the
   * surplus back would inflate ApproximateReceiveCount, which feeds the dead-letter redrive
   * threshold and `maxHoldsPerMessage`.
   * Only the first call long-polls; the others are short polls, so a message found by one call does
   * not wait for the rest to time out on an otherwise empty queue.
   *
   * If some calls fail, what the others received is still returned: those messages are already
   * invisible, and dropping them would block their FIFO groups for the whole visibility timeout.
   * Only when every call failed does it throw (the worker loop then backs off).
   */
  async receive(maxMessages: number, waitMs: number): Promise<readonly Delivery[]> {
    const calls = Math.max(1, Math.min(SQS_MAX_RECEIVE, Math.floor(maxMessages)));
    const longWait = Math.min(SQS_MAX_WAIT_SECONDS, Math.ceil(Math.max(0, waitMs) / 1_000));
    const settled = await Promise.allSettled(
      Array.from({ length: calls }, (_unused, index) =>
        this.receiveOne(index === 0 ? longWait : 0),
      ),
    );
    const deliveries = settled.flatMap((result) =>
      result.status === SETTLED_STATUS.FULFILLED ? result.value : [],
    );
    const failures = settled.flatMap((result) =>
      result.status === SETTLED_STATUS.REJECTED ? [result.reason as unknown] : [],
    );

    if (failures.length === settled.length) throw failures[0];

    if (failures.length > 0) {
      this.logger.warn('some queue receives failed', {
        failed: failures.length,
        calls: settled.length,
        received: deliveries.length,
        error: errorName(failures[0]),
      });
    }

    return deliveries;
  }

  /** One ReceiveMessage call for a single message; unparseable bodies are logged and left to the dead-letter queue. */
  private async receiveOne(waitSeconds: number): Promise<Delivery[]> {
    const response = await this.client.send(
      new ReceiveMessageCommand({
        QueueUrl: this.queueUrl,
        MaxNumberOfMessages: 1,
        WaitTimeSeconds: waitSeconds,
        MessageSystemAttributeNames: [SQS_ATTRIBUTE.RECEIVE_COUNT, SQS_ATTRIBUTE.MESSAGE_GROUP_ID],
      }),
    );

    return (response.Messages ?? []).flatMap((raw): Delivery[] => {
      if (raw.ReceiptHandle === undefined) return [];

      const decoded = decodeMessage(raw.Body ?? '');

      if (!decoded.ok) {
        // The body is never logged. Left alone, the message returns after the visibility timeout
        // and reaches the dead-letter queue by itself.
        this.logger.error('discarding unparseable queue message', {
          messageId: raw.MessageId ?? null,
          reason: decoded.error,
        });

        return [];
      }

      return [
        {
          message: decoded.value,
          deliveryCount: Math.max(
            1,
            Number(raw.Attributes?.[SQS_ATTRIBUTE.RECEIVE_COUNT] ?? '1') || 1,
          ),
          receipt: raw.ReceiptHandle,
        },
      ];
    });
  }

  /** Deletes the message; a receipt that went stale is not an error. */
  async ack(delivery: Delivery): Promise<void> {
    await this.ignoringStaleReceipt(() =>
      this.client.send(
        new DeleteMessageCommand({ QueueUrl: this.queueUrl, ReceiptHandle: delivery.receipt }),
      ),
    );
  }

  /** Changes the visibility timeout so the message comes back after `forMs`; a stale receipt is ignored. */
  async hold(delivery: Delivery, forMs: number): Promise<void> {
    await this.ignoringStaleReceipt(() =>
      this.client.send(
        new ChangeMessageVisibilityCommand({
          QueueUrl: this.queueUrl,
          ReceiptHandle: delivery.receipt,
          VisibilityTimeout: visibilitySeconds(forMs),
        }),
      ),
    );
  }

  /** Runs an SQS call and swallows only the errors that mean the receipt is no longer valid. */
  private async ignoringStaleReceipt(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (error) {
      if (!STALE_RECEIPT_ERRORS.has(errorName(error))) throw error;
    }
  }
}

/** Error class name only, so logs and comparisons never carry messages with payload details. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : UNKNOWN_ERROR_NAME;
}
