import './env.js';
import { randomUUID } from 'node:crypto';
import type { SQSClient } from '@aws-sdk/client-sqs';
import { DeleteQueueCommand, ListQueuesCommand } from '@aws-sdk/client-sqs';
import { createSqsClient, ensureQueues } from '../../src/infrastructure/sqs/index.js';
import type { TestQueues } from './types/sqs.types.js';
import { SQS_ENDPOINT } from './constants/sqs.constants.js';

export { SQS_ENDPOINT } from './constants/sqs.constants.js';
export type { TestQueues } from './types/sqs.types.js';

/** R30: skip locally when the emulator does not answer, fail in CI. */
export async function connectSqs(): Promise<SQSClient | null> {
  const client = createSqsClient({ region: 'elasticmq', endpoint: SQS_ENDPOINT });

  try {
    await client.send(new ListQueuesCommand({}), { abortSignal: AbortSignal.timeout(3_000) });

    return client;
  } catch (error) {
    client.destroy();

    if (process.env.CI) {
      throw new Error(`SQS is required in CI but unreachable at SQS_ENDPOINT: ${String(error)}`, {
        cause: error,
      });
    }

    return null;
  }
}

/** Uniquely named FIFO queue plus dead-letter queue, deleted by `drop`. */
export async function createTestQueues(
  client: SQSClient,
  options: { visibilityTimeoutSeconds: number; maxReceiveCount: number },
): Promise<TestQueues> {
  const queues = await ensureQueues(client, {
    queueName: `t-${randomUUID().replaceAll('-', '').slice(0, 20)}.fifo`,
    ...options,
  });

  return {
    ...queues,
    drop: async () => {
      await client.send(new DeleteQueueCommand({ QueueUrl: queues.queueUrl }));
      await client.send(new DeleteQueueCommand({ QueueUrl: queues.deadLetterQueueUrl }));
    },
  };
}
