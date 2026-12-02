import { CALL_OUTCOME_KIND } from './call-outcome.constants.js';

/** How an attempt ended. Any call outcome, or `interrupted` when the worker died mid-call. */
export const ATTEMPT_OUTCOME_KIND = {
  ...CALL_OUTCOME_KIND,
  /** Consumes the attempt without an answer. */
  INTERRUPTED: 'interrupted',
} as const;

/** Where a result body lives: on the row (inline) or in the payload store by reference (stored). */
export const RESULT_BODY_KIND = {
  INLINE: 'inline',
  STORED: 'stored',
} as const;

/** How a stored execution can contradict its own status; reported by `Execution.fromSnapshot`. */
export const SNAPSHOT_PROBLEM = {
  ATTEMPT_COUNT_MISMATCH: 'attemptsStarted differs from the number of attempts',
  ATTEMPTS_NOT_CONSECUTIVE: 'attempts are not numbered 1..n',
  EARLIER_ATTEMPT_OPEN: 'an attempt before the last one is still open',
  NO_OPEN_ATTEMPT: 'no attempt is open',
  OPEN_ATTEMPT: 'an attempt is still open',
  MISSING_NEXT_ATTEMPT: 'nextAttemptAt is missing',
  UNEXPECTED_NEXT_ATTEMPT: 'nextAttemptAt is set',
  UNEXPECTED_RETRY_ENQUEUED: 'retryEnqueuedAt is set',
  MISSING_RESULT: 'result is missing',
  UNEXPECTED_RESULT: 'result is set',
} as const;
