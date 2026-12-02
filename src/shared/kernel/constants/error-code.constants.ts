/**
 * What kind of failure an `AppError` reports. Callers use it to pick an exit code, an HTTP status
 * or an alarm.
 */
export const ERROR_CATEGORY = {
  /** A domain rule was broken by the caller. A bug; expected outcomes are values (R15). */
  INVARIANT: 'invariant',
  VALIDATION: 'validation',
  CONFIGURATION: 'configuration',
  USAGE: 'usage',
  INFRASTRUCTURE: 'infrastructure',
} as const;

/**
 * Stable, machine-readable code of every thrown error. Each one has an entry in `ERROR_CATALOG`
 * with its category and message; tests and handlers compare codes.
 */
export const ERROR_CODE = {
  // Invariants of the execution aggregate and the type system.
  EXECUTION_ALREADY_TERMINAL: 'EXECUTION_ALREADY_TERMINAL',
  INVALID_EXECUTION_TRANSITION: 'INVALID_EXECUTION_TRANSITION',
  ATTEMPT_OUT_OF_ORDER: 'ATTEMPT_OUT_OF_ORDER',
  UNEXPECTED_VALUE: 'UNEXPECTED_VALUE',
  CLOCK_MOVED_BACKWARDS: 'CLOCK_MOVED_BACKWARDS',

  // Validation of values that come from outside.
  INVALID_VALUE: 'INVALID_VALUE',
  INVALID_RECONCILE_DATE: 'INVALID_RECONCILE_DATE',

  // Configuration the process cannot run with.
  INVALID_UTC_OFFSET: 'INVALID_UTC_OFFSET',
  INVALID_BASE_URL_PROTOCOL: 'INVALID_BASE_URL_PROTOCOL',
  INVALID_DISPATCH_POLICY: 'INVALID_DISPATCH_POLICY',
  INVALID_FIFO_QUEUE_NAME: 'INVALID_FIFO_QUEUE_NAME',
  INVALID_CHUNK_SIZE: 'INVALID_CHUNK_SIZE',
  INVALID_SQL_IDENTIFIER: 'INVALID_SQL_IDENTIFIER',
  INVALID_SEED_PLAN: 'INVALID_SEED_PLAN',
  INVALID_SKEW: 'INVALID_SKEW',

  // Command-line usage.
  CLI_USAGE: 'CLI_USAGE',
  CLI_POSITIVE_INTEGER_EXPECTED: 'CLI_POSITIVE_INTEGER_EXPECTED',
  CLI_INVALID_DATE: 'CLI_INVALID_DATE',
  CLI_DATABASE_NOT_LOCAL: 'CLI_DATABASE_NOT_LOCAL',

  // Databases, queues and remote services.
  UNEXPECTED_COLUMN_TYPE: 'UNEXPECTED_COLUMN_TYPE',
  MIGRATION_HISTORY_MISMATCH: 'MIGRATION_HISTORY_MISMATCH',
  QUEUE_URL_MISSING: 'QUEUE_URL_MISSING',
  QUEUE_ARN_MISSING: 'QUEUE_ARN_MISSING',
  SQS_BATCH_FAILED: 'SQS_BATCH_FAILED',
  UNEXPECTED_HTTP_STATUS: 'UNEXPECTED_HTTP_STATUS',
  SIMULATION_FAILED: 'SIMULATION_FAILED',
} as const;
