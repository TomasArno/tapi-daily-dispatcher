import type { SQSClient } from '@aws-sdk/client-sqs';
import { describe, expect, it } from 'vitest';
import { queuedMessageOf } from '../../dispatch/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import { SqsBatchError, SqsExecutionQueue } from './sqs-execution-queue.js';

interface Entry {
  Id: string;
  MessageBody: string;
  MessageGroupId: string;
  MessageDeduplicationId: string;
}

/** A hand-written stub of the one SDK method the adapter uses; no module is mocked. */
function stubClient(failIds: readonly string[] = []): {
  client: SQSClient;
  batches: Entry[][];
} {
  const batches: Entry[][] = [];
  const stub = {
    send: (command: { input: { Entries: Entry[] } }) => {
      batches.push(command.input.Entries);

      return Promise.resolve({
        Failed: command.input.Entries.filter((e) => failIds.includes(e.Id)).map((e) => ({
          Id: e.Id,
          Code: 'InternalError',
          SenderFault: false,
        })),
      });
    },
  };

  // The stub only needs `send`; SQSClient has many other members the adapter never touches.
  return { client: stub as unknown as SQSClient, batches };
}

const queued = (n: number) =>
  queuedMessageOf({
    recordId: toRecordId(`rec-${n}`),
    provider: toProviderId(n % 2 === 0 ? 'acme' : 'globex'),
    businessDate: toBusinessDate('2026-11-30'),
    attempt: 1,
  });

const recordIdOf = (body: string): unknown => {
  const parsed: unknown = JSON.parse(body);

  return typeof parsed === 'object' && parsed !== null && 'recordId' in parsed
    ? parsed.recordId
    : undefined;
};

describe('SqsExecutionQueue', () => {
  it('sends 25 messages as batches of 10, 10 and 5 in order', async () => {
    const { client, batches } = stubClient();

    await new SqsExecutionQueue(client, 'http://q').enqueue(
      Array.from({ length: 25 }, (_, i) => queued(i)),
    );
    expect(batches.map((b) => b.length)).toEqual([10, 10, 5]);
    expect(batches.flat().map((e) => recordIdOf(e.MessageBody))).toEqual(
      Array.from({ length: 25 }, (_, i) => `rec-${i}`),
    );
  });

  it('uses the group key as group id and a valid dedup id', async () => {
    const { client, batches } = stubClient();

    await new SqsExecutionQueue(client, 'http://q').enqueue([queued(1)]);
    expect(batches[0]?.[0]).toMatchObject({
      MessageGroupId: 'globex',
      MessageDeduplicationId: 'rec-1:2026-11-30:1:globex',
    });
  });

  it('sends nothing for an empty list', async () => {
    const { client, batches } = stubClient();

    await new SqsExecutionQueue(client, 'http://q').enqueue([]);
    expect(batches).toEqual([]);
  });

  it('surfaces a partial batch failure as an error and stops sending', async () => {
    const { client, batches } = stubClient(['3']);
    const queue = new SqsExecutionQueue(client, 'http://q');

    await expect(queue.enqueue(Array.from({ length: 25 }, (_, i) => queued(i)))).rejects.toThrow(
      SqsBatchError,
    );
    expect(batches).toHaveLength(1);
  });
});
