import { describe, expect, it } from 'vitest';
import type { Delivery, Disposition } from '../../dispatch/index.js';
import { DrainInbox } from '../../dispatch/index.js';
import { queuedMessageOf } from '../../dispatch/index.js';
import {
  CapturingLogger,
  CapturingMetrics,
  FakeClock,
} from '../../infrastructure/in-memory/index.js';
import { InMemoryFifoQueue } from '../../infrastructure/in-memory/index.js';
import { GLOBEX, message } from '../../../test/support/dispatch-world.js';
import {
  heartbeatMaxAgeMs,
  runWorkerLoop,
  runWorkerLoops,
  workerShutdownBudgetMs,
} from './worker-loop.js';

const eventually = async (condition: () => boolean, timeoutMs = 2_000): Promise<void> => {
  const start = Date.now();

  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met in time');

    await new Promise((resolve) => setTimeout(resolve, 2));
  }
};

function gate(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { promise, open };
}

describe('runWorkerLoop', () => {
  it('keeps going after an unexpected error and backs off between failures', async () => {
    const logger = new CapturingLogger();
    const controller = new AbortController();
    let calls = 0;

    await runWorkerLoop(
      {
        logger,
        concurrency: 1,
        backoff: { baseMs: 1, maxMs: 4 },
        runOnce: () => {
          calls += 1;
          if (calls < 3) return Promise.reject(new Error('database down'));
          if (calls === 5) controller.abort();

          return Promise.resolve(1);
        },
      },
      controller.signal,
    );
    expect(calls).toBe(5);
    const failures = logger.entries.filter((e) => e.message === 'worker loop failed, backing off');

    expect(failures.map((e) => e.fields.delayMs)).toEqual([1, 2]);
  });

  it('beats the heartbeat after every iteration, failed ones included', async () => {
    const controller = new AbortController();
    let calls = 0;
    const beats: number[] = [];

    await runWorkerLoop(
      {
        logger: new CapturingLogger(),
        concurrency: 1,
        backoff: { baseMs: 1, maxMs: 1 },
        heartbeat: (loop) => {
          beats.push(loop);
        },
        runOnce: () => {
          calls += 1;
          if (calls === 1) return Promise.reject(new Error('database down'));
          if (calls === 3) controller.abort();

          return Promise.resolve(1);
        },
      },
      controller.signal,
    );
    expect(beats).toEqual([0, 0, 0]);
  });

  it('allows a silent loop twice the longest normal iteration before it counts as hung', () => {
    expect(
      heartbeatMaxAgeMs({ waitMs: 20_000, requestTimeoutMs: 30_000, backoffMaxMs: 30_000 }),
    ).toBe(160_000);
  });

  it('gives shutdown the batch in hand, the long poll in flight and the closing margin', () => {
    // With the production defaults this is 55 s, which is why ECS stopTimeout is set to 60 s.
    expect(workerShutdownBudgetMs({ waitMs: 10_000, requestTimeoutMs: 30_000 })).toBe(55_000);
  });

  it('does not start another receive once aborted', async () => {
    const controller = new AbortController();

    controller.abort();
    let calls = 0;

    await runWorkerLoop(
      {
        logger: new CapturingLogger(),
        concurrency: 1,
        runOnce: () => {
          calls += 1;

          return Promise.resolve(0);
        },
      },
      controller.signal,
    );
    expect(calls).toBe(0);
  });

  it('finishes and acks the batch in flight when shutdown arrives mid-processing (R25)', async () => {
    const clock = new FakeClock(0);
    const queue = new InMemoryFifoQueue({ clock });

    // a and b are in different groups, so one receive takes both; c waits behind a.
    await queue.enqueue(
      [message('a'), message('b', { provider: GLOBEX }), message('c')].map((m) =>
        queuedMessageOf(m),
      ),
    );

    const entered = gate();
    const release = gate();
    const processed: string[] = [];
    const processor = {
      async execute(delivery: Delivery): Promise<Disposition> {
        processed.push(delivery.message.recordId);
        entered.open();
        await release.promise;

        return { kind: 'ack' };
      },
    };
    const logger = new CapturingLogger();
    const drain = new DrainInbox({
      inbox: queue,
      processor,
      logger,
      metrics: new CapturingMetrics(),
      options: { maxMessages: 10, waitMs: 0 },
    });

    const controller = new AbortController();
    let finished = false;
    const loops = runWorkerLoops(
      { runOnce: () => drain.runOnce(), concurrency: 2, logger, idleDelayMs: 1 },
      controller.signal,
    ).then(() => {
      finished = true;
    });

    await entered.promise;
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(finished).toBe(false);

    release.open();
    await loops;
    expect(finished).toBe(true);
    // What was received was processed and acked; c was never received because receiving stopped.
    expect(processed.sort()).toEqual(['a', 'b']);
    expect(queue.pendingCount()).toBe(1);
  });

  it('runs the configured number of loops in parallel', async () => {
    const controller = new AbortController();
    let active = 0;
    let peak = 0;
    const release = gate();
    const loops = runWorkerLoops(
      {
        logger: new CapturingLogger(),
        concurrency: 3,
        runOnce: async () => {
          active += 1;
          peak = Math.max(peak, active);
          await release.promise;
          active -= 1;

          return 0;
        },
      },
      controller.signal,
    );

    await eventually(() => active === 3);
    controller.abort();
    release.open();
    await loops;
    expect(peak).toBe(3);
  });
});
