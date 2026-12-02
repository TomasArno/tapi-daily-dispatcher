/** SQS allows a visibility timeout of at most 12 hours. */
export const SQS_MAX_VISIBILITY_SECONDS = 43_200;
/** Longest long poll SQS allows. */
export const SQS_MAX_WAIT_SECONDS = 20;
/** Most parallel receives one `receive` call issues. */
export const SQS_MAX_RECEIVE = 10;

/** SQS message system attributes the inbox asks for. */
export const SQS_ATTRIBUTE = {
  RECEIVE_COUNT: 'ApproximateReceiveCount',
  MESSAGE_GROUP_ID: 'MessageGroupId',
} as const;

/** Names of the SQS errors that mean the receipt is no longer valid. */
export const SQS_ERROR = {
  RECEIPT_HANDLE_INVALID: 'ReceiptHandleIsInvalid',
  MESSAGE_NOT_INFLIGHT: 'MessageNotInflight',
  MESSAGE_NOT_INFLIGHT_QUALIFIED: 'AWS.SimpleQueueService.MessageNotInflight',
} as const;

/** Errors that only say the receipt is no longer valid, so acking or holding it is a no-op. */
export const STALE_RECEIPT_ERRORS: ReadonlySet<string> = new Set([
  SQS_ERROR.RECEIPT_HANDLE_INVALID,
  SQS_ERROR.MESSAGE_NOT_INFLIGHT,
  SQS_ERROR.MESSAGE_NOT_INFLIGHT_QUALIFIED,
]);

export const SETTLED_STATUS = {
  FULFILLED: 'fulfilled',
  REJECTED: 'rejected',
} as const;

/** Name reported for a thrown value that is not an `Error`. */
export const UNKNOWN_ERROR_NAME = 'unknown';
