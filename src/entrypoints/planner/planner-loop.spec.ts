import { describe, expect, it } from 'vitest';
import { SystemClock } from '../../infrastructure/system/index.js';
import { CapturingLogger } from '../../infrastructure/in-memory/index.js';
import {
  plannerHeartbeatMaxAgeMs,
  plannerShutdownBudgetMs,
  runPlannerLoop,
  runTick,
} from './planner-loop.js';

describe('runTick', () => {
  it('runs every step in order even when one fails, and logs the failure', async () => {
    const logger = new CapturingLogger();
    const ran: string[] = [];

    await runTick(
      [
        { name: 'plan', run: () => Promise.reject(new Error('queue unreachable')) },
        {
          name: 'pump',
          run: () => {
            ran.push('pump');

            return Promise.resolve(1);
          },
        },
        {
          name: 'recover',
          run: () => {
            ran.push('recover');

            return Promise.resolve(0);
          },
        },
      ],
      logger,
    );
    expect(ran).toEqual(['pump', 'recover']);
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.fields).toMatchObject({ step: 'plan', error: 'queue unreachable' });
  });
});

describe('runPlannerLoop', () => {
  it('never overlaps ticks, even when a tick takes longer than the interval', async () => {
    const controller = new AbortController();
    let running = 0;
    let peak = 0;
    let ticks = 0;

    await runPlannerLoop(
      {
        tickMs: 1,
        clock: new SystemClock(),
        logger: new CapturingLogger(),
        steps: [
          {
            name: 'slow',
            run: async () => {
              running += 1;
              peak = Math.max(peak, running);
              await new Promise((resolve) => setTimeout(resolve, 10));
              running -= 1;
              ticks += 1;
              if (ticks === 3) controller.abort();
            },
          },
        ],
      },
      controller.signal,
    );
    expect(ticks).toBe(3);
    expect(peak).toBe(1);
  });

  it('stops promptly when aborted while waiting for the next tick', async () => {
    const controller = new AbortController();
    const loop = runPlannerLoop(
      {
        tickMs: 60_000,
        clock: new SystemClock(),
        logger: new CapturingLogger(),
        steps: [{ name: 'noop', run: () => Promise.resolve() }],
      },
      controller.signal,
    );

    setTimeout(() => controller.abort(), 10);
    await loop;
    expect(controller.signal.aborted).toBe(true);
  });

  it('beats after every tick, a failed step included', async () => {
    const controller = new AbortController();
    let beats = 0;

    await runPlannerLoop(
      {
        tickMs: 0,
        clock: new SystemClock(),
        logger: new CapturingLogger(),
        heartbeat: () => {
          beats += 1;
          if (beats === 2) controller.abort();
        },
        steps: [{ name: 'plan', run: () => Promise.reject(new Error('database down')) }],
      },
      controller.signal,
    );
    expect(beats).toBe(2);
  });
});

describe('planner timing', () => {
  it('lets the heartbeat age twice a full tick before the planner counts as hung', () => {
    expect(plannerHeartbeatMaxAgeMs({ tickMs: 15_000, maxRunMs: 50_000 })).toBe(130_000);
  });

  it('gives shutdown the planning run budget plus the closing margin', () => {
    expect(plannerShutdownBudgetMs({ maxRunMs: 50_000 })).toBe(65_000);
  });
});
