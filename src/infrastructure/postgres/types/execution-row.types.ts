import type { ExecutionResult, ResultBody, RESULT_BODY_KIND } from '../../../dispatch/index.js';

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

/** An inline body whose text contained NUL characters, kept as the pieces between them. */
export interface SplitInlineBody {
  readonly kind: typeof RESULT_BODY_KIND.INLINE;
  readonly textParts: readonly string[];
}

/** A result body as the `result` JSONB column holds it. */
export type StoredResultBody = ResultBody | SplitInlineBody;

/** A result as the `result` JSONB column holds it. */
export interface StoredResult extends Omit<ExecutionResult, 'body'> {
  readonly body: StoredResultBody;
}
