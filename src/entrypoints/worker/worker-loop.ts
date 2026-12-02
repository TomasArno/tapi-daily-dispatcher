import { describeError } from '../../shared/kernel/index.js';
import { sleep } from '../shared/sleep.js';
import { HEARTBEAT_AGE_FACTOR } from '../shared/constants/heartbeat.constants.js';
import { SHUTDOWN_MARGIN_MS } from '../shared/constants/shutdown.constants.js';
import { DEFAULT_BACKOFF } from './constants/worker-loop.constants.js';
import type { WorkerLoopOptions } from './types/worker-loop.types.js';

/**
 * One lane: receive a message, process it and settle it, until the signal aborts. The signal is
 * only checked between iterations, never passed into `runOnce`, so a message already received is
 * always finished and acked (R25). Stopping only means no further receives.
 * Unexpected errors back off exponentially (reset by the next success) so a dead database does not
 * turn into a hot loop. Every iteration, failed or not, ends with a heartbeat.
 */
export async function runWorkerLoop(
  options: WorkerLoopOptions,
  signal: AbortSignal,
  loop = 0,
): Promise<void> {
  const backoff = options.backoff ?? DEFAULT_BACKOFF;
  let failures = 0;

  while (!signal.aborted) {
    try {
      const handled = await options.runOnce();

      failures = 0;
      options.heartbeat?.(loop);

      if (handled === 0 && (options.idleDelayMs ?? 0) > 0) {
        await sleep(options.idleDelayMs ?? 0, signal);
      }
    } catch (error) {
      failures += 1;
      options.heartbeat?.(loop);
      const delay = Math.min(backoff.maxMs, backoff.baseMs * 2 ** (failures - 1));

      options.logger.error('worker loop failed, backing off', {
        failures,
        delayMs: delay,
        ...describeError(error),
      });
      await sleep(delay, signal);
    }
  }
}

/**
 * `concurrency` lanes in parallel, each with its own long poll, so none waits for another's call.
 * Resolves when every one has finished the message it had.
 */
export async function runWorkerLoops(
  options: WorkerLoopOptions,
  signal: AbortSignal,
): Promise<void> {
  await Promise.all(
    Array.from({ length: options.concurrency }, (_, loop) => runWorkerLoop(options, signal, loop)),
  );
}

/**
 * Oldest a lane's heartbeat may get before the worker counts as hung. One iteration is at most a
 * long poll plus a message bounded by the request timeout, and a failed one adds the longest
 * backoff sleep; twice that leaves room for a slow database without hiding a hang.
 */
export function heartbeatMaxAgeMs(timing: {
  readonly waitMs: number;
  readonly requestTimeoutMs: number;
  readonly backoffMaxMs?: number;
}): number {
  const backoff = timing.backoffMaxMs ?? DEFAULT_BACKOFF.maxMs;

  return HEARTBEAT_AGE_FACTOR * (timing.waitMs + timing.requestTimeoutMs + backoff);
}

/**
 * How long the worker may take to stop after SIGTERM before it forces its own exit: the message
 * in hand (bounded by the request timeout), the long poll already in flight, then closing the pools.
 * The orchestrator's stop timeout must be larger (ECS `stopTimeout`), or a deploy kills attempts.
 */
export function workerShutdownBudgetMs(timing: {
  readonly waitMs: number;
  readonly requestTimeoutMs: number;
}): number {
  return timing.requestTimeoutMs + timing.waitMs + SHUTDOWN_MARGIN_MS;
}
