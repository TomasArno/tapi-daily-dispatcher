/** Column list shared by every SELECT and RETURNING of the executions table. */
export const EXECUTION_COLUMNS = `business_date, record_id, provider, status, attempts_started,
  attempts, next_attempt_at, retry_enqueued_at, last_attempt_started_at, result,
  created_at, updated_at, version`;
