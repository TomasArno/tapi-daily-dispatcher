/** Columns written by an INSERT or UPDATE, in a fixed order shared with the SQL text. */
export type ExecutionParams = readonly [
  businessDate: string,
  recordId: string,
  provider: string,
  status: string,
  attemptsStarted: number,
  attemptsJson: string,
  nextAttemptAt: number | null,
  retryEnqueuedAt: number | null,
  lastAttemptStartedAt: number | null,
  resultJson: string | null,
  createdAt: number,
  updatedAt: number,
];
