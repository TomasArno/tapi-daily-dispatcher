import type { Clock, DependencyCheck, DependencyStatus } from '../../shared/kernel/index.js';
import { UNREACHABLE_STATUS } from './constants/dependencies.constants.js';
import { STARTUP_FAILURE, STARTUP_OUTCOME } from './constants/startup.constants.js';
import type {
  CheckedDependency,
  StartupOptions,
  StartupOutcome,
} from './types/dependencies.types.js';
import {
  backoffDelayMs,
  describeDown,
  isPermanentlyDown,
  isUp,
} from './utils/dependencies.utils.js';

/**
 * Runs one check against a timeout. A check that hangs (a half-open TCP connection) or throws
 * counts as unreachable; the work it started is left to the adapter's own timeouts.
 */
export async function checkWithin(
  dependency: DependencyCheck,
  timeoutMs: number,
  clock: Clock,
): Promise<CheckedDependency> {
  const startedAt = clock.now();
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<DependencyStatus>((resolve) => {
    timer = setTimeout(() => resolve(UNREACHABLE_STATUS), timeoutMs);
  });

  try {
    const result = await Promise.race([
      dependency.check().catch(() => UNREACHABLE_STATUS),
      timedOut,
    ]);

    return { name: dependency.name, result, latencyMs: clock.now() - startedAt };
  } finally {
    clearTimeout(timer);
  }
}

/** Every check in parallel, each against the same timeout. */
export function checkAll(
  dependencies: readonly DependencyCheck[],
  timeoutMs: number,
  clock: Clock,
): Promise<readonly CheckedDependency[]> {
  return Promise.all(dependencies.map((dependency) => checkWithin(dependency, timeoutMs, clock)));
}

/**
 * Start-up gate: a process begins work only once every dependency is up. Transient problems are
 * retried with backoff until the deadline, because at boot the database may still be failing over
 * or the network warming up; a permanent one (a missing queue, a schema behind the code, rejected
 * credentials) ends the wait at once, since retrying would only delay the same answer. This is a loop
 * because the order of awaits matters.
 */
export async function awaitDependencies(
  dependencies: readonly DependencyCheck[],
  options: StartupOptions,
  signal: AbortSignal,
): Promise<StartupOutcome> {
  const deadline = options.clock.now() + options.deadlineMs;

  for (let attempt = 1; ; attempt += 1) {
    const checked = await checkAll(dependencies, options.checkTimeoutMs, options.clock);

    if (checked.every(isUp)) return { kind: STARTUP_OUTCOME.READY, attempts: attempt };

    const down = checked.filter((entry) => !isUp(entry));

    if (down.some(isPermanentlyDown)) {
      return { kind: STARTUP_OUTCOME.FAILED, reason: STARTUP_FAILURE.PERMANENT, down };
    }

    const delayMs = backoffDelayMs(attempt, options.backoff);

    if (options.clock.now() + delayMs > deadline) {
      return { kind: STARTUP_OUTCOME.FAILED, reason: STARTUP_FAILURE.DEADLINE, down };
    }

    options.logger.warn('dependencies not ready, retrying', {
      attempt,
      delayMs,
      down: describeDown(down),
    });
    await options.sleep(delayMs, signal);
    if (signal.aborted) return { kind: STARTUP_OUTCOME.ABORTED };
  }
}
