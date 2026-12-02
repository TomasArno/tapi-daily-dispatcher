export const FIFO_SUFFIX = '.fifo';

/** Suffix of the dead-letter queue name, in front of the FIFO suffix. */
export const DEAD_LETTER_SUFFIX = '-dlq';

/** How the queues are called in error messages. */
export const QUEUE_LABEL = {
  MAIN: 'queue',
  DEAD_LETTER: 'dead-letter queue',
} as const;

/** SQS queue attribute names `ensureQueues` sets or reads. */
export const QUEUE_ATTRIBUTE = {
  FIFO_QUEUE: 'FifoQueue',
  CONTENT_BASED_DEDUPLICATION: 'ContentBasedDeduplication',
  VISIBILITY_TIMEOUT: 'VisibilityTimeout',
  REDRIVE_POLICY: 'RedrivePolicy',
  QUEUE_ARN: 'QueueArn',
} as const;

/** SQS expects boolean attributes as text. */
export const ATTRIBUTE_TRUE = 'true';
export const ATTRIBUTE_FALSE = 'false';

export const REDRIVE_KEY = {
  DEAD_LETTER_TARGET_ARN: 'deadLetterTargetArn',
  MAX_RECEIVE_COUNT: 'maxReceiveCount',
} as const;
