import type { Logger } from '../../shared/kernel/index.js';

/**
 * Turns SIGTERM/SIGINT into an abort. A second signal, or `forceAfterMs` of waiting, exits the
 * process so a stuck dependency cannot keep a container alive forever.
 */
export function shutdownSignal(logger: Logger, forceAfterMs: number): AbortController {
  const controller = new AbortController();

  /** First signal: stop gracefully and arm the force-exit timer. Second signal: exit now. */
  const onSignal = (name: string): void => {
    if (controller.signal.aborted) {
      logger.warn('second signal, exiting now', { signal: name });
      process.exit(1);
    }

    logger.info('shutting down', { signal: name });
    controller.abort();
    setTimeout(() => {
      logger.error('graceful shutdown timed out, exiting', { forceAfterMs });
      process.exit(1);
    }, forceAfterMs).unref();
  };

  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));

  return controller;
}
