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
    options: { waitMs: 0 },
  });
}

describe('DrainInbox', () => {
  it('takes one message per step and acks it', async () => {
    const world = dispatchWorld();

    await world.queue.enqueue([
      queuedMessageOf(message('a')),
      queuedMessageOf(message('b', { provider: GLOBEX })),
    ]);
    const seen: string[] = [];
    const lane = drain(world, (d) => {
      seen.push(d.message.recordId);

      return Promise.resolve({ kind: 'ack' });
    });

    expect(await lane.runOnce()).toBe(1);
    expect(seen).toEqual(['a']);
    expect(world.queue.pendingCount()).toBe(1);
    expect(await lane.runOnce()).toBe(1);
    expect(world.queue.pendingCount()).toBe(0);
  });

  it('lets a second lane finish while the first is still in a slow call', async () => {
    const world = dispatchWorld();

    await world.queue.enqueue([
      queuedMessageOf(message('slow')),
      queuedMessageOf(message('fast-1', { provider: GLOBEX })),
      queuedMessageOf(message('fast-2', { provider: GLOBEX })),
    ]);
    let finishSlow = (): void => undefined;
    const slowCall = new Promise<void>((resolve) => {
      finishSlow = resolve;
    });
    const done: string[] = [];
    const lane = drain(world, async (d) => {
      if (d.message.recordId === 'slow') await slowCall;

      done.push(d.message.recordId);

      return { kind: 'ack' };
    });
    const first = lane.runOnce();

    // The other lane settles two messages of another provider and never waits for the slow call.
    expect(await lane.runOnce()).toBe(1);
    expect(await lane.runOnce()).toBe(1);
    expect(done).toEqual(['fast-1', 'fast-2']);

    finishSlow();
    expect(await first).toBe(1);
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
