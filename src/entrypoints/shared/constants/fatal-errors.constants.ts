/** Process events that mean a failure escaped every handler, so the process state is unknown. */
export const FATAL_EVENT = {
  UNHANDLED_REJECTION: 'unhandledRejection',
  UNCAUGHT_EXCEPTION: 'uncaughtException',
} as const;

/** Exit code after a fatal error. Non-zero so the orchestrator restarts the container. */
export const FATAL_EXIT_CODE = 1;
