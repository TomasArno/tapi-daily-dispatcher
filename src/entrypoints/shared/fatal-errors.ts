import { describeError } from '../../shared/kernel/index.js';
import type { Logger } from '../../shared/kernel/index.js';
import { FATAL_EVENT, FATAL_EXIT_CODE } from './constants/fatal-errors.constants.js';
import type { FatalErrorTarget } from './types/fatal-errors.types.js';

/**
 * Makes a failure that escaped every handler visible and final. It writes one structured error
 * line and exits with code 1. Node would otherwise print a plain-text stack (or, for a rejection
 * in an older runtime, keep going in an unknown state). The orchestrator restarts the container
 * and the line can be alarmed on.
 */
export function exitOnFatalErrors(logger: Logger, target: FatalErrorTarget = process): void {
  /** Logs the failure under the event's name and ends the process. */
  const fail =
    (event: string) =>
    (error: unknown): void => {
      logger.error('fatal error, exiting', { event, ...describeError(error) });
      target.exit(FATAL_EXIT_CODE);
    };

  Object.values(FATAL_EVENT).forEach((event) => target.on(event, fail(event)));
}
