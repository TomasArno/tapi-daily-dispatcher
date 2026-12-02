import { describeError } from '../../shared/kernel/index.js';
import type { Logger } from '../../shared/kernel/index.js';
import { HEARTBEAT_AGE_FACTOR } from '../shared/constants/heartbeat.constants.js';
import { SHUTDOWN_MARGIN_MS } from '../shared/constants/shutdown.constants.js';
import { sleep } from '../shared/sleep.js';
import type { PlannerLoopOptions, TickStep } from './types/planner-loop.types.js';

/**
 * One tick: every step runs, in order. A failing step is logged and does not stop the next one
 * (retries still get pumped when planning fails), nor the loop.
 */
export async function runTick(steps: readonly TickStep[], logger: Logger): Promise<void> {
  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      logger.error('planner step failed', {
        step: step.name,
        ...describeError(error),
      });
    }
  }
}

/**
 * Ticks every `tickMs`, measured start to start, but never overlaps: the next tick begins only
 * after the previous one finished, however long it took. Every tick ends with a heartbeat. Resolves
 * once the signal aborts and the running tick (if any) is done.
 */
export async function runPlannerLoop(
  options: PlannerLoopOptions,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    const startedAt = options.clock.now();

    await runTick(options.steps, options.logger);
    options.heartbeat?.();
    const remaining = options.tickMs - (options.clock.now() - startedAt);

    await sleep(Math.max(0, remaining), signal);
  }
}

/**
 * Oldest the planner's heartbeat may get before it counts as hung. A tick is at most the planning
 * run budget plus the wait to the next tick; twice that leaves room for the retry pump and the
 * stuck-execution recovery that run after planning in the same tick.
 */
export function plannerHeartbeatMaxAgeMs(timing: {
  readonly tickMs: number;
  readonly maxRunMs: number;
}): number {
  return HEARTBEAT_AGE_FACTOR * (timing.tickMs + timing.maxRunMs);
}

/**
 * How long the planner may take to stop after SIGTERM: the tick in progress (planning is bounded
 * by its run budget) and then closing the pool. A forced exit mid-tick is safe, since planning
 * resumes from the stored cursor, but a clean stop avoids replanning the same page.
 */
export function plannerShutdownBudgetMs(timing: { readonly maxRunMs: number }): number {
  return timing.maxRunMs + SHUTDOWN_MARGIN_MS;
}
