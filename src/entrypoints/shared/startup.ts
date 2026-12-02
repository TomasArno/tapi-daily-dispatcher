import { assertNever } from '../../shared/kernel/index.js';
import type { Clock, DependencyCheck, Logger } from '../../shared/kernel/index.js';
import {
  EXIT_STARTUP_FAILED,
  EXIT_STOPPED,
  STARTUP,
  STARTUP_OUTCOME,
} from './constants/startup.constants.js';
import { awaitDependencies } from './dependencies.js';
import { describeDown } from './utils/dependencies.utils.js';
import { sleep } from './sleep.js';

/**
 * Long-running processes call this before they start working or listening. It returns once every
 * dependency is up; otherwise it logs why and exits, so a broken deployment shows one clear line
 * (`queue:queue_not_found`) instead of a stream of errors from the first real request. Lambda
 * handlers skip it: the init phase is capped at 10 s and the first event surfaces the same error.
 */
export async function awaitDependenciesOrExit(
  dependencies: readonly DependencyCheck[],
  runtime: { readonly clock: Clock; readonly logger: Logger },
  signal: AbortSignal,
): Promise<void> {
  const outcome = await awaitDependencies(
    dependencies,
    {
      deadlineMs: STARTUP.DEADLINE_MS,
      checkTimeoutMs: STARTUP.CHECK_TIMEOUT_MS,
      backoff: STARTUP.BACKOFF,
      clock: runtime.clock,
      logger: runtime.logger,
      sleep,
    },
    signal,
  );

  switch (outcome.kind) {
    case STARTUP_OUTCOME.READY:
      runtime.logger.info('dependencies ready', { attempts: outcome.attempts });

      return;
    case STARTUP_OUTCOME.FAILED:
      runtime.logger.error('start-up checks failed, exiting', {
        reason: outcome.reason,
        down: describeDown(outcome.down),
      });
      process.exit(EXIT_STARTUP_FAILED);

      return;
    case STARTUP_OUTCOME.ABORTED:
      runtime.logger.info('stopped during start-up');
      process.exit(EXIT_STOPPED);

      return;
    default:
      assertNever(outcome);
  }
}
