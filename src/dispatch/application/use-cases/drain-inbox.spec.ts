import { describe, expect, it } from 'vitest';
import { GLOBEX, dispatchWorld, message } from '../../../../test/support/dispatch-world.js';
import { queuedMessageOf } from '../../domain/execution-message.js';
import type { Delivery, Disposition } from '../ports/execution-inbox.js';
import { DrainInbox } from './drain-inbox.js';

function drain(
  world: ReturnType<typeof dispatchWorld>,
  decide: (d: Delivery) => Promise<Disposition>,
) {
  return new DrainInbox({
    inbox: world.queue,
    processor: { execute: decide },
    logger: world.logger,
    metrics: world.metrics,
    options: { maxMessages: 10, waitMs: 0 },
  });
}

describe('DrainInbox', () => {
  it('processes every received message in parallel and acks the ones marked ack', async () => {
    const world = dispatchWorld();

    await world.queue.enqueue([
      queuedMessageOf(message('a')),
      queuedMessageOf(message('b', { provider: GLOBEX })),
    ]);
    const seen: string[] = [];
    const count = await drain(world, (d) => {
      seen.push(d.message.recordId);

      return Promise.resolve({ kind: 'ack' });
    }).runOnce();

    expect(count).toBe(2);
    expect(seen.sort()).toEqual(['a', 'b']);
    expect(world.queue.pendingCount()).toBe(0);
  });

  it('holds a message for the requested time, blocking its group meanwhile', async () => {
    const world = dispatchWorld();

    await world.queue.enqueue([queuedMessageOf(message('a')), queuedMessageOf(message('b'))]);
    await drain(world, () => Promise.resolve({ kind: 'hold', forMs: 5_000 })).runOnce();

    expect(await world.queue.receive(10)).toEqual([]);
    world.clock.advance(5_000);
    const [again] = await world.queue.receive(10);

    expect(again?.message.recordId).toBe('a');
    expect(again?.deliveryCount).toBe(2);
  });

  it('does not ack when processing throws, so redelivery takes over', async () => {
    const world = dispatchWorld();

    await world.queue.enqueue([queuedMessageOf(message('a'))]);
    const count = await drain(world, () => Promise.reject(new Error('db down'))).runOnce();

    expect(count).toBe(1);
    expect(world.queue.pendingCount()).toBe(1);
    expect(world.logger.find('processing failed')?.fields).toMatchObject({
      executionId: 'a:2026-11-30',
      error: 'db down',
      errorName: 'Error',
      stack: expect.stringContaining('at ') as string,
    });
    world.clock.advance(world.policy.queueVisibilityTimeoutMs);
    expect(await world.queue.receive(10)).toHaveLength(1);
  });

  it('returns 0 when the inbox is empty', async () => {
    const world = dispatchWorld();

    expect(await drain(world, () => Promise.resolve({ kind: 'ack' })).runOnce()).toBe(0);
  });
});
