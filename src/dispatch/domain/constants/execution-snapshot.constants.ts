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
