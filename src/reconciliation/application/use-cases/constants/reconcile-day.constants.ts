/** Save attempts to expire one execution before leaving it to the next reconciliation run. */
export const MAX_EXPIRE_TRIES = 3;

/** The two ways a record can end the day without an execution, named as the report fields. */
export const WITHOUT_EXECUTION = {
  /** Its slot is past the planner's mark: never planned. */
  MISSING: 'missing',
  /** Its slot was planned, but no worker started it. */
  UNPROCESSED: 'unprocessed',
} as const;
