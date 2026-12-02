import type { Message, SQSClient } from '@aws-sdk/client-sqs';
import { describe, expect, it } from 'vitest';
import { CapturingLogger } from '../in-memory/index.js';
import { SQS_MAX_VISIBILITY_SECONDS } from './constants/sqs-execution-inbox.constants.js';
import { SqsExecutionInbox, visibilitySeconds } from './sqs-execution-inbox.js';

describe('visibilitySeconds', () => {
  it('rounds up to whole seconds', () => {
    expect(visibilitySeconds(1)).toBe(1);
    expect(visibilitySeconds(1_000)).toBe(1);
    expect(visibilitySeconds(1_001)).toBe(2);
  });

  it('maps zero, negative and non-finite to zero', () => {
    expect(visibilitySeconds(0)).toBe(0);
    expect(visibilitySeconds(-5)).toBe(0);
    expect(visibilitySeconds(Number.NaN)).toBe(0);
  });

  it('caps at the 12 hour SQS maximum', () => {
    expect(visibilitySeconds(24 * 3_600_000)).toBe(SQS_MAX_VISIBILITY_SECONDS);
    expect(visibilitySeconds(Number.POSITIVE_INFINITY)).toBe(SQS_MAX_VISIBILITY_SECONDS);
  });
});

const body = (recordId: string): string =>
  JSON.stringify({ recordId, provider: 'acme', businessDate: '2026-11-30', attempt: 1 });

interface SentCommand {
  name: string;
  input: { MaxNumberOfMessages?: number; WaitTimeSeconds?: number };
}

/** Each ReceiveMessage call hands out one queued message, like a FIFO queue with one group per call. */
function stubClient(messages: Message[]): { client: SQSClient; sent: SentCommand[] } {
  const sent: SentCommand[] = [];
  const pending = [...messages];
  const stub = {
    send: (command: { constructor: { name: string }; input: SentCommand['input'] }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      if (command.constructor.name !== 'ReceiveMessageCommand') return Promise.resolve({});

      const next = pending.shift();

      return Promise.resolve({ Messages: next === undefined ? [] : [next] });
    },
  };

  // The stub only needs `send`; SQSClient has many other members the adapter never touches.
  return { client: stub as unknown as SQSClient, sent };
}

const raw = (id: string, content: string, group = 'acme'): Message => ({
  MessageId: id,
  ReceiptHandle: `rh-${id}`,
  Body: content,
  Attributes: { ApproximateReceiveCount: '3', MessageGroupId: group },
});

describe('SqsExecutionInbox.receive', () => {
  it('maps the receive count to deliveryCount and the handle to receipt', async () => {
    const { client } = stubClient([raw('1', body('rec-1'))]);
    const [delivery] = await new SqsExecutionInbox(client, 'q', new CapturingLogger()).receive(
      10,
      0,
    );

    expect(delivery).toMatchObject({ deliveryCount: 3, receipt: 'rh-1' });
    expect(delivery?.message.recordId).toBe('rec-1');
  });

  it('skips an unparseable body without throwing and logs without the body', async () => {
    const logger = new CapturingLogger();
    const secret = '{"customer":"Jane Doe","card":"4111"}';
    const { client } = stubClient([raw('1', secret), raw('2', body('rec-2'), 'globex')]);
    const deliveries = await new SqsExecutionInbox(client, 'q', logger).receive(10, 0);

    expect(deliveries.map((d) => d.message.recordId)).toEqual(['rec-2']);
    expect(JSON.stringify(logger.entries)).not.toContain('Jane Doe');
    expect(logger.entries).toHaveLength(1);
  });

  it('issues one single-message receive per requested slot and never releases messages', async () => {
    const { client, sent } = stubClient([raw('1', body('a')), raw('2', body('b'), 'globex')]);
    const deliveries = await new SqsExecutionInbox(client, 'q', new CapturingLogger()).receive(
      3,
      5_000,
    );

    expect(deliveries.map((d) => d.message.recordId).sort()).toEqual(['a', 'b']);
    expect(sent.map((c) => c.name)).toEqual(Array(3).fill('ReceiveMessageCommand'));
    expect(sent.every((c) => c.input.MaxNumberOfMessages === 1)).toBe(true);
    expect(sent.map((c) => c.input.WaitTimeSeconds)).toEqual([5, 0, 0]);
  });

  it('caps parallel receives at the SQS batch maximum', async () => {
    const { client, sent } = stubClient([]);

    await new SqsExecutionInbox(client, 'q', new CapturingLogger()).receive(50, 0);
    expect(sent).toHaveLength(10);
  });

  it('returns the other receives and logs the one that failed', async () => {
    const logger = new CapturingLogger();
    let calls = 0;
    const stub = {
      send: () => {
        calls += 1;
        if (calls === 2) return Promise.reject(new Error('throttled'));

        return Promise.resolve({ Messages: [raw(String(calls), body(`rec-${calls}`))] });
      },
    };
    const deliveries = await new SqsExecutionInbox(
      stub as unknown as SQSClient,
      'q',
      logger,
    ).receive(3, 0);

    // Dropping these would leave them invisible and block their FIFO groups for the timeout.
    expect(deliveries.map((d) => d.message.recordId).sort()).toEqual(['rec-1', 'rec-3']);
    expect(logger.entries.filter((e) => e.level === 'warn')).toHaveLength(1);
  });

  it('throws when every receive fails, so the worker backs off', async () => {
    const stub = { send: () => Promise.reject(new Error('unreachable endpoint')) };

    await expect(
      new SqsExecutionInbox(stub as unknown as SQSClient, 'q', new CapturingLogger()).receive(3, 0),
    ).rejects.toThrow('unreachable endpoint');
  });
});
