/** Names of the `Execution` commands, as reported in transition errors. */
export const EXECUTION_COMMAND = {
  START_ATTEMPT: 'startAttempt',
  PARK: 'park',
  COMPLETE_ATTEMPT: 'completeAttempt',
  RECOVER_INTERRUPTED: 'recoverInterrupted',
  EXPIRE: 'expire',
  CANCEL: 'cancel',
  MARK_RETRY_ENQUEUED: 'markRetryEnqueued',
} as const;
