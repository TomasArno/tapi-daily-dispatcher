/** How one SQS record ended. HELD postpones it and FAILED leaves it to be redelivered. */
export const RECORD_OUTCOME_KIND = { ACKED: 'acked', HELD: 'held', FAILED: 'failed' } as const;
