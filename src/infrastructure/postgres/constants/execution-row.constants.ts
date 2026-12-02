/** Column list shared by every SELECT and RETURNING of the executions table. */
export const EXECUTION_COLUMNS = `business_date, record_id, provider, status, attempts_started,
  attempts, next_attempt_at, retry_enqueued_at, last_attempt_started_at, result,
  created_at, updated_at, version`;

/**
 * The NUL character. Postgres text and jsonb cannot hold it (SQLSTATE 22P05), so an inline body
 * that contains it is stored split around it.
 */
export const NUL = '\u0000';

/** Field that marks a stored inline body as split around its NUL characters. */
export const SPLIT_BODY_FIELD = 'textParts';
