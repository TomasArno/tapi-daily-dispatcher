/** Every state of the execution state machine (spec §4), by name. */
export const EXECUTION_STATUS = {
  IN_PROGRESS: 'in_progress',
  /** A retryable attempt ended; the next one waits for `nextAttemptAt`. */
  RETRY_SCHEDULED: 'retry_scheduled',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  EXHAUSTED: 'exhausted',
  /** The business day ended before the execution did. */
  EXPIRED: 'expired',
  /** Stopped on purpose (the record left the catalog). */
  CANCELLED: 'cancelled',
} as const;

/** All statuses, open ones first. */
export const EXECUTION_STATUSES = [
  EXECUTION_STATUS.IN_PROGRESS,
  EXECUTION_STATUS.RETRY_SCHEDULED,
  EXECUTION_STATUS.SUCCEEDED,
  EXECUTION_STATUS.FAILED,
  EXECUTION_STATUS.EXHAUSTED,
  EXECUTION_STATUS.EXPIRED,
  EXECUTION_STATUS.CANCELLED,
] as const;

/** Statuses an execution can still leave (an attempt is running or a retry is waiting). */
export const OPEN_STATUSES = [
  EXECUTION_STATUS.IN_PROGRESS,
  EXECUTION_STATUS.RETRY_SCHEDULED,
] as const;
