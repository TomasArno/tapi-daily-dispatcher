/** How one SQS record ended. HELD postpones it and FAILED leaves it to be redelivered. */
export const RECORD_OUTCOME_KIND = { ACKED: 'acked', HELD: 'held', FAILED: 'failed' } as const;

/**
 * Time one record takes around its API call: the reads, the lease and the saves. With the request
 * timeout it is what the handler needs to be sure a record it starts will also finish.
 */
export const CALL_OVERHEAD_MS = 5_000;

/** Hold of a record given back for lack of time: visible at once, for another invocation. */
export const GIVE_BACK_HOLD_MS = 0;
