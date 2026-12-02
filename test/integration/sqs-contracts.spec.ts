import { ReceiveMessageCommand } from '@aws-sdk/client-sqs';
import { afterAll, describe } from 'vitest';
import type { ExecutionMessage } from '../../src/dispatch/index.js';
import { CapturingLogger } from '../../src/infrastructure/in-memory/index.js';
import { SqsExecutionInbox, SqsExecutionQueue } from '../../src/infrastructure/sqs/index.js';
import { decodeMessage } from '../../src/infrastructure/sqs/message-codec.js';
import { executionQueueContract } from '../contracts/execution-queue.contract.js';
import { connectSqs, createTestQueues } from '../support/sqs.js';

const client = await connectSqs();
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(client === null)('sqs adapters', () => {
  afterAll(() => {
    client?.destroy();
  });

  executionQueueContract(async () => {
    if (!client) throw new Error('unreachable');

    const maxReceiveCount = 4;
    const queues = await createTestQueues(client, { visibilityTimeoutSeconds: 3, maxReceiveCount });

    return {
      queue: new SqsExecutionQueue(client, queues.queueUrl),
      inbox: new SqsExecutionInbox(client, queues.queueUrl, new CapturingLogger()),
      visibilityTimeoutMs: 3_000,
      maxReceiveCount,
      holdMs: 1_000,
      settleMs: 500,
      // Long polls must end before a received message turns visible again (SQS waits whole seconds).
      receiveWaitMs: 1_000,
      // SQS deduplicates for five minutes of real time: not worth waiting for.
      dedupWindowMs: null,
      advance: sleep,
      deadLetters: async () => {
        const response = await client.send(
          new ReceiveMessageCommand({
            QueueUrl: queues.deadLetterQueueUrl,
            MaxNumberOfMessages: 10,
            WaitTimeSeconds: 2,
          }),
        );
        const messages: ExecutionMessage[] = [];

        for (const raw of response.Messages ?? []) {
          const decoded = decodeMessage(raw.Body ?? '');

          if (decoded.ok) messages.push(decoded.value);
        }

        return messages;
      },
      dispose: () => queues.drop(),
    };
  });
});
