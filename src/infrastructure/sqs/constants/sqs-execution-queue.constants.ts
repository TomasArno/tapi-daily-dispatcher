/** SendMessageBatch accepts at most 10 entries. */
export const SQS_BATCH_SIZE = 10;

/**
 * SendMessageBatch calls in flight at once. One after another, a planner tick with thousands of
 * records spends its whole run on round trips; unbounded, it would exhaust the SDK's sockets.
 */
export const SQS_SEND_CONCURRENCY = 8;

/** Error code reported when SQS rejects an entry without one. */
export const UNKNOWN_FAILURE_CODE = 'Unknown';
