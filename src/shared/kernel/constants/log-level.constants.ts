/** Severity of a log entry, in ascending order; the `Logger` port has one method per level. */
export const LOG_LEVEL = {
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warn',
  ERROR: 'error',
} as const;
