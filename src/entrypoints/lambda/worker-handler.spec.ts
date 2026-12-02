import type { SQSEvent, SQSRecord } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import type { Delivery, Disposition } from '../../dispatch/index.js';
import { ProcessExecution } from '../../dispatch/index.js';
import { encodeMessage } from '../../infrastructure/sqs/index.js';
import {
  ACME,
  GLOBEX,
  dispatchWorld,
  message,
  record,
  throttleProvider,
} from '../../../test/support/dispatch-world.js';
import { createWorkerHandler } from './worker-handler.js';

function sqsRecord(id: string, body: string, group: string, receiveCount = 1): SQSRecord {
  return {
    messageId: id,
    receiptHandle: `rh-${id}`,
    body,
    attributes: {
      ApproximateReceiveCount: String(receiveCount),
      SentTimestamp: '0',
      SenderId: 'sender',
      ApproximateFirstReceiveTimestamp: '0',
      MessageGroupId: group,
    },
    messageAttributes: {},
    md5OfBody: '',
    eventSource: 'aws:sqs',
    eventSourceARN: 'arn:aws:sqs:us-east-1:000000000000:dispatch.fifo',
    awsRegion: 'us-east-1',
  };
}

const forRecord = (recordId: string, provider = ACME, receiveCount = 1): SQSRecord =>
  sqsRecord(
    `m-${recordId}`,
    encodeMessage(message(recordId, { provider })),
    provider,
    receiveCount,
  );

const event = (...records: SQSRecord[]): SQSEvent => ({ Records: records });

/** A Lambda context with plenty of time, or with the remaining time a test scripts. */
const invocation = (remainingMs: () => number = () => 900_000) => ({
  getRemainingTimeInMillis: remainingMs,
});

class FakeVisibility {
  readonly holds: { receipt: string; forMs: number }[] = [];
  hold(delivery: Delivery, forMs: number): Promise<void> {
    this.holds.push({ receipt: delivery.receipt, forMs });

    return Promise.resolve();
  }
}

/** Scripted processor that also records start/end order to prove sequencing and parallelism. */
function scripted(script: (delivery: Delivery) => Disposition | Error, delayMs = 0) {
  const trace: string[] = [];

  return {
    trace,
    async execute(delivery: Delivery): Promise<Disposition> {
      const id = delivery.message.recordId;

      trace.push(`start:${id}`);
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));

      trace.push(`end:${id}`);
      const result = script(delivery);

      if (result instanceof Error) throw result;

      return result;
    },
  };
}

const deps = (
  processor: { execute(d: Delivery): Promise<Disposition> },
  visibility = new FakeVisibility(),
) => {
  const world = dispatchWorld();
  const handle = createWorkerHandler({
    processor,
    visibility,
    logger: world.logger,
    metrics: world.metrics,
    clock: world.clock,
    policy: world.policy,
  });

  return {
    visibility,
    handle,
    handler: (batch: SQSEvent) => handle(batch, invocation()),
    world,
  };
};

describe('worker handler', () => {
  it('reports no failures when every record is acked', async () => {
    const { handler } = deps(scripted(() => ({ kind: 'ack' })));
    const result = await handler(event(forRecord('a1'), forRecord('b1', GLOBEX)));

    expect(result.batchItemFailures).toEqual([]);
  });

  it('processes a group in order and different groups in parallel', async () => {
    const processor = scripted(() => ({ kind: 'ack' }), 10);
    const { handler } = deps(processor);

    await handler(event(forRecord('a1'), forRecord('a2'), forRecord('b1', GLOBEX)));
    const { trace } = processor;

    expect(trace.indexOf('end:a1')).toBeLessThan(trace.indexOf('start:a2'));
    expect(trace.indexOf('start:b1')).toBeLessThan(trace.indexOf('end:a1'));
  });

  it('on a hold, reports the record and its group and holds them for the same time', async () => {
    const processor = scripted((d) =>
      d.message.recordId === 'a2' ? { kind: 'hold', forMs: 12_345 } : { kind: 'ack' },
    );
    const { handler, visibility } = deps(processor);
    const result = await handler(
      event(forRecord('a1'), forRecord('a2'), forRecord('a3'), forRecord('b1', GLOBEX)),
    );

    expect(result.batchItemFailures).toEqual([
      { itemIdentifier: 'm-a2' },
      { itemIdentifier: 'm-a3' },
    ]);
    // The later records would otherwise stay invisible for the whole queue visibility timeout,
    // stalling the provider long after the hold ended.
    expect(visibility.holds).toEqual([
      { receipt: 'rh-m-a2', forMs: 12_345 },
      { receipt: 'rh-m-a3', forMs: 12_345 },
    ]);
    expect(processor.trace).not.toContain('start:a3');
    expect(processor.trace).toContain('end:b1');
  });

  it('on an unexpected error fails that record and the rest of its group without a hold', async () => {
    const { handler, visibility, world } = deps(
      scripted((d) => (d.message.recordId === 'a1' ? new Error('database down') : { kind: 'ack' })),
    );
    const result = await handler(event(forRecord('a1'), forRecord('a2'), forRecord('b1', GLOBEX)));

    expect(result.batchItemFailures.map((f) => f.itemIdentifier)).toEqual(['m-a1', 'm-a2']);
    expect(visibility.holds).toEqual([]);
    const failed = world.logger.entries.find((e) => e.message === 'processing failed');

    expect(failed?.fields).toMatchObject({
      error: 'database down',
      errorName: 'Error',
      stack: expect.stringContaining('at ') as string,
    });
  });

  it('fails an unparseable record and its successors without logging the body', async () => {
    const { handler, world } = deps(scripted(() => ({ kind: 'ack' })));
    const secret = '{"customer":"Jane Doe"}';
    const result = await handler(
      event(sqsRecord('bad', secret, ACME), forRecord('a2'), forRecord('b1', GLOBEX)),
    );

    expect(result.batchItemFailures.map((f) => f.itemIdentifier)).toEqual(['bad', 'm-a2']);
    expect(JSON.stringify(world.logger.entries)).not.toContain('Jane Doe');
  });

  describe('time budget', () => {
    it('gives back the rest of a group when the invocation cannot fit another call', async () => {
      const processor = scripted(() => ({ kind: 'ack' }));
      const { handle, visibility, world } = deps(processor);
      // Enough for one call when the group starts, too little once the first record is done.
      const remaining = () => (processor.trace.includes('end:a1') ? 20_000 : 60_000);
      const result = await handle(
        event(forRecord('a1'), forRecord('a2'), forRecord('a3')),
        invocation(remaining),
      );

      expect(result.batchItemFailures.map((f) => f.itemIdentifier)).toEqual(['m-a2', 'm-a3']);
      expect(visibility.holds).toEqual([
        { receipt: 'rh-m-a2', forMs: 0 },
        { receipt: 'rh-m-a3', forMs: 0 },
      ]);
      expect(processor.trace).toEqual(['start:a1', 'end:a1']);
      expect(world.logger.find('batch cut short, no time left for another call')?.fields).toEqual({
        group: ACME,
        records: 2,
      });
    });

    it('gives back the rest of a group when the messages are about to be visible again', async () => {
      const { handle, world } = deps({
        execute: () => {
          world.clock.advance(world.policy.queueVisibilityTimeoutMs - 30_000);

          return Promise.resolve({ kind: 'ack' });
        },
      });
      const result = await handle(event(forRecord('a1'), forRecord('a2')), invocation());

      expect(result.batchItemFailures.map((f) => f.itemIdentifier)).toEqual(['m-a2']);
    });

    it('starts a record when exactly one call fits', async () => {
      const processor = scripted(() => ({ kind: 'ack' }));
      const { handle, world } = deps(processor);
      const result = await handle(
        event(forRecord('a1')),
        invocation(() => world.policy.requestTimeoutMs + 5_000),
      );

      expect(result.batchItemFailures).toEqual([]);
      expect(processor.trace).toContain('end:a1');
    });

    it('logs an error when the invocation starts without room for one call', async () => {
      const processor = scripted(() => ({ kind: 'ack' }));
      const { handle, world } = deps(processor);
      const result = await handle(
        event(forRecord('a1')),
        invocation(() => 10_000),
      );

      expect(result.batchItemFailures.map((f) => f.itemIdentifier)).toEqual(['m-a1']);
      expect(processor.trace).toEqual([]);
      expect(
        world.logger.find('invocation too short for one call, raise the function timeout')?.fields,
      ).toEqual({
        remainingMs: 10_000,
        callBudgetMs: world.policy.requestTimeoutMs + 5_000,
        records: 1,
      });
    });
  });

  it('passes the receive count as deliveryCount and the handle as receipt', async () => {
    const seen: Delivery[] = [];
    const { handler } = deps({
      execute: (delivery) => {
        seen.push(delivery);

        return Promise.resolve({ kind: 'ack' });
      },
    });

    await handler(event(forRecord('a1', ACME, 4)));
    expect(seen[0]).toMatchObject({ deliveryCount: 4, receipt: 'rh-m-a1' });
  });

  it('holds records of a paused provider through the real ProcessExecution', async () => {
    const world = dispatchWorld();

    world.catalog.upsert(record('a1'));
    world.catalog.upsert(record('a2'));
    world.catalog.upsert(record('b1', GLOBEX));
    await throttleProvider(world.health, ACME, world.clock.now() + 60_000);

    const visibility = new FakeVisibility();
    const handler = createWorkerHandler({
      processor: new ProcessExecution(world),
      visibility,
      logger: world.logger,
      metrics: world.metrics,
      clock: world.clock,
      policy: world.policy,
    });
    const result = await handler(
      event(forRecord('a1'), forRecord('a2'), forRecord('b1', GLOBEX)),
      invocation(),
    );

    expect(result.batchItemFailures.map((f) => f.itemIdentifier)).toEqual(['m-a1', 'm-a2']);
    expect(visibility.holds.map((h) => h.receipt)).toEqual(['rh-m-a1', 'rh-m-a2']);
    expect(visibility.holds[0]?.forMs).toBeGreaterThan(0);
    expect(visibility.holds[1]?.forMs).toBe(visibility.holds[0]?.forMs);
    // The other provider's record was processed and is not reported.
    expect(world.api.calls.map((c) => c.request.provider)).toEqual([GLOBEX]);
  });
});
