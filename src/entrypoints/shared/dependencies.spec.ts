import { describe, expect, it } from 'vitest';
import { CapturingLogger, FakeClock } from '../../infrastructure/in-memory/index.js';
import { DEPENDENCY_PROBLEM, DEPENDENCY_STATUS } from '../../shared/kernel/index.js';
import type { DependencyCheck, DependencyStatus } from '../../shared/kernel/index.js';
import { awaitDependencies, checkWithin } from './dependencies.js';
import type { StartupOptions } from './types/dependencies.types.js';
import { backoffDelayMs, describeDown } from './utils/dependencies.utils.js';

const UP: DependencyStatus = { status: DEPENDENCY_STATUS.UP };
const UNREACHABLE: DependencyStatus = {
  status: DEPENDENCY_STATUS.DOWN,
  problem: DEPENDENCY_PROBLEM.UNREACHABLE,
  permanent: false,
};
const QUEUE_MISSING: DependencyStatus = {
  status: DEPENDENCY_STATUS.DOWN,
  problem: DEPENDENCY_PROBLEM.QUEUE_NOT_FOUND,
  permanent: true,
};

/** A check that answers each call with the next status of the script, repeating the last one. */
function scripted(
  name: string,
  ...script: DependencyStatus[]
): DependencyCheck & { calls: number } {
  return {
    name,
    calls: 0,
    check() {
      const answer = script[Math.min(this.calls, script.length - 1)] ?? UP;

      this.calls += 1;

      return Promise.resolve(answer);
    },
  };
}

/** Start-up options over a fake clock whose sleep only moves time forward. */
function options(overrides: Partial<StartupOptions> = {}) {
  const clock = new FakeClock(0);
  const logger = new CapturingLogger();
  const slept: number[] = [];
  const startup: StartupOptions = {
    deadlineMs: 30_000,
    checkTimeoutMs: 1_000,
    backoff: { baseMs: 500, maxMs: 5_000 },
    clock,
    logger,
    sleep: (ms) => {
      slept.push(ms);
      clock.advance(ms);

      return Promise.resolve();
    },
    ...overrides,
  };

  return { startup, logger, slept };
}

describe('awaitDependencies', () => {
  it('is ready on the first attempt when every dependency is up', async () => {
    const { startup, slept } = options();
    const outcome = await awaitDependencies(
      [scripted('database', UP), scripted('queue', UP)],
      startup,
      new AbortController().signal,
    );

    expect(outcome).toEqual({ kind: 'ready', attempts: 1 });
    expect(slept).toEqual([]);
  });

  it('retries a transient problem with backoff until the dependency comes up', async () => {
    const { startup, slept, logger } = options();
    const database = scripted('database', UNREACHABLE, UNREACHABLE, UP);
    const outcome = await awaitDependencies([database], startup, new AbortController().signal);

    expect(outcome).toEqual({ kind: 'ready', attempts: 3 });
    expect(slept).toEqual([500, 1_000]);
    expect(logger.find('dependencies not ready, retrying')?.fields).toEqual({
      attempt: 1,
      delayMs: 500,
      down: 'database:unreachable',
    });
  });

  it('gives up at once on a permanent problem, whatever the others report', async () => {
    const { startup, slept } = options();
    const outcome = await awaitDependencies(
      [scripted('database', UNREACHABLE), scripted('queue', QUEUE_MISSING)],
      startup,
      new AbortController().signal,
    );

    expect(outcome).toMatchObject({ kind: 'failed', reason: 'permanent' });
    expect(outcome.kind === 'failed' && describeDown(outcome.down)).toBe(
      'database:unreachable,queue:queue_not_found',
    );
    expect(slept).toEqual([]);
  });

  it('gives up when the next wait would pass the deadline', async () => {
    const { startup, slept } = options({ deadlineMs: 4_000 });
    const outcome = await awaitDependencies(
      [scripted('database', UNREACHABLE)],
      startup,
      new AbortController().signal,
    );

    expect(outcome).toMatchObject({ kind: 'failed', reason: 'deadline' });
    // 500 + 1,000 + 2,000 = 3,500 ms waited; another 4,000 would end past the 4 s deadline.
    expect(slept).toEqual([500, 1_000, 2_000]);
  });

  it('stops waiting when a stop signal arrives', async () => {
    const controller = new AbortController();
    const { startup } = options({
      sleep: () => {
        controller.abort();

        return Promise.resolve();
      },
    });
    const outcome = await awaitDependencies(
      [scripted('database', UNREACHABLE)],
      startup,
      controller.signal,
    );

    expect(outcome).toEqual({ kind: 'aborted' });
  });
});

describe('checkWithin', () => {
  const clock = new FakeClock(0);

  it('counts a check that never answers as unreachable after the timeout', async () => {
    const hung: DependencyCheck = { name: 'database', check: () => new Promise(() => undefined) };

    expect((await checkWithin(hung, 5, clock)).result).toEqual(UNREACHABLE);
  });

  it('counts a check that throws as unreachable instead of rejecting', async () => {
    const broken: DependencyCheck = {
      name: 'queue',
      check: () => Promise.reject(new Error('boom')),
    };

    expect((await checkWithin(broken, 1_000, clock)).result).toEqual(UNREACHABLE);
  });
});

describe('backoffDelayMs', () => {
  it('doubles from the base and stops at the cap', () => {
    const backoff = { baseMs: 500, maxMs: 5_000 };

    expect([1, 2, 3, 4, 5, 6].map((attempt) => backoffDelayMs(attempt, backoff))).toEqual([
      500, 1_000, 2_000, 4_000, 5_000, 5_000,
    ]);
  });
});
