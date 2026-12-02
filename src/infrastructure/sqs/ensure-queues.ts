import type { SQSClient } from '@aws-sdk/client-sqs';
import { CreateQueueCommand, GetQueueAttributesCommand } from '@aws-sdk/client-sqs';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import {
  ATTRIBUTE_FALSE,
  ATTRIBUTE_TRUE,
  DEAD_LETTER_SUFFIX,
  FIFO_SUFFIX,
  QUEUE_ATTRIBUTE,
  QUEUE_LABEL,
  REDRIVE_KEY,
} from './constants/ensure-queues.constants.js';
import type { EnsureQueuesOptions, EnsuredQueues } from './types/ensure-queues.types.js';

/** Name of the dead-letter queue paired with a FIFO queue: `a.fifo` becomes `a-dlq.fifo`. */
export function deadLetterQueueName(queueName: string): string {
  return queueName.endsWith(FIFO_SUFFIX)
    ? `${queueName.slice(0, -FIFO_SUFFIX.length)}${DEAD_LETTER_SUFFIX}${FIFO_SUFFIX}`
    : queueName;
}

/**
 * Creates (or finds) the FIFO queue and its FIFO dead-letter queue with a redrive policy. For
 * local and dev stacks; production queues come from infrastructure code. Safe to call twice.
 */
export async function ensureQueues(
  client: SQSClient,
  options: EnsureQueuesOptions,
): Promise<EnsuredQueues> {
  if (!options.queueName.endsWith(FIFO_SUFFIX)) {
    throw new AppError(ERROR_CODE.INVALID_FIFO_QUEUE_NAME, { queueName: options.queueName });
  }

  const dlq = await client.send(
    new CreateQueueCommand({
      QueueName: deadLetterQueueName(options.queueName),
      Attributes: { [QUEUE_ATTRIBUTE.FIFO_QUEUE]: ATTRIBUTE_TRUE },
    }),
  );

  if (dlq.QueueUrl === undefined)
    throw new AppError(ERROR_CODE.QUEUE_URL_MISSING, { queue: QUEUE_LABEL.DEAD_LETTER });

  const attributes = await client.send(
    new GetQueueAttributesCommand({
      QueueUrl: dlq.QueueUrl,
      AttributeNames: [QUEUE_ATTRIBUTE.QUEUE_ARN],
    }),
  );
  const dlqArn = attributes.Attributes?.[QUEUE_ATTRIBUTE.QUEUE_ARN];

  if (dlqArn === undefined)
    throw new AppError(ERROR_CODE.QUEUE_ARN_MISSING, { queue: QUEUE_LABEL.DEAD_LETTER });

  const main = await client.send(
    new CreateQueueCommand({
      QueueName: options.queueName,
      Attributes: {
        [QUEUE_ATTRIBUTE.FIFO_QUEUE]: ATTRIBUTE_TRUE,
        [QUEUE_ATTRIBUTE.CONTENT_BASED_DEDUPLICATION]: ATTRIBUTE_FALSE,
        [QUEUE_ATTRIBUTE.VISIBILITY_TIMEOUT]: String(options.visibilityTimeoutSeconds),
        [QUEUE_ATTRIBUTE.REDRIVE_POLICY]: JSON.stringify({
          [REDRIVE_KEY.DEAD_LETTER_TARGET_ARN]: dlqArn,
          [REDRIVE_KEY.MAX_RECEIVE_COUNT]: options.maxReceiveCount,
        }),
      },
    }),
  );

  if (main.QueueUrl === undefined)
    throw new AppError(ERROR_CODE.QUEUE_URL_MISSING, { queue: QUEUE_LABEL.MAIN });

  return { queueUrl: main.QueueUrl, deadLetterQueueUrl: dlq.QueueUrl };
}
