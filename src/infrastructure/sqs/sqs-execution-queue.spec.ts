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

/**
 * A hand-written stub of the one SDK method the adapter uses; no module is mocked. Each send
 * answers a turn later, so `peak` shows how many were in flight at once.
 */
function stubClient(
  failIds: readonly string[] = [],
  throwOnBatch: number | null = null,
): {
  client: SQSClient;
  batches: Entry[][];
  peak: () => number;
} {
  const batches: Entry[][] = [];
  let inFlight = 0;
  let peak = 0;
  const stub = {
    send: async (command: { input: { Entries: Entry[] } }) => {
      const position = batches.push(command.input.Entries);

      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;

      if (position === throwOnBatch) throw new Error('socket hang up');

      return {
        Failed: command.input.Entries.filter((e) => failIds.includes(e.Id)).map((e) => ({
          Id: e.Id,
          Code: 'InternalError',
          SenderFault: false,
        })),
      };
    },
  };

  // The stub only needs `send`; SQSClient has many other members the adapter never touches.
  return { client: stub as unknown as SQSClient, batches, peak: () => peak };
}

const many = (count: number) => Array.from({ length: count }, (_, i) => queued(i));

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
  it('sends 25 messages as batches of 10, 10 and 5', async () => {
    const { client, batches } = stubClient();

    await new SqsExecutionQueue(client, 'http://q').enqueue(many(25));
    expect(batches.map((b) => b.length)).toEqual([10, 10, 5]);
    expect(batches.flat().map((e) => recordIdOf(e.MessageBody))).toEqual(
      Array.from({ length: 25 }, (_, i) => `rec-${i}`),
    );
  });

  it('keeps at most 8 batches in flight', async () => {
    const { client, batches, peak } = stubClient();

    await new SqsExecutionQueue(client, 'http://q').enqueue(many(200));
    expect(batches).toHaveLength(20);
    expect(peak()).toBe(8);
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

  it('reports rejected entries of a whole wave and sends no later wave', async () => {
    const { client, batches } = stubClient(['3']);
    const queue = new SqsExecutionQueue(client, 'http://q');
    const error: unknown = await queue.enqueue(many(200)).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(SqsBatchError);
    expect(error).toMatchObject({ failures: [{ code: 'InternalError', count: 8 }] });
    expect(batches).toHaveLength(8);
  });

  it('rethrows a failed send after the rest of its wave settled', async () => {
    const { client, batches, peak } = stubClient([], 2);
    const queue = new SqsExecutionQueue(client, 'http://q');

    await expect(queue.enqueue(many(200))).rejects.toThrow('socket hang up');
    expect(batches).toHaveLength(8);
    expect(peak()).toBe(8);
  });
});
