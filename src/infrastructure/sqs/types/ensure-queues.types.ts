/** Names and limits of the local queue pair; the visibility timeout is in seconds. */
export interface EnsureQueuesOptions {
  /** Name of the FIFO queue; must end in `.fifo`. The dead-letter queue is `<base>-dlq.fifo`. */
  readonly queueName: string;
  readonly visibilityTimeoutSeconds: number;
  readonly maxReceiveCount: number;
}

/** URLs of the queue and of its dead-letter queue. */
export interface EnsuredQueues {
  readonly queueUrl: string;
  readonly deadLetterQueueUrl: string;
}
