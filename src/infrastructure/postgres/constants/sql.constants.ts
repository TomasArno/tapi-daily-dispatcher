/** Schema that holds every table this system owns unless the caller picks another. */
export const DEFAULT_SCHEMA = 'dispatcher';

/** Column type names used when a mapper reports a value of the wrong type. */
export const COLUMN_TYPE = {
  NUMERIC: 'numeric',
  TEXT: 'text',
  BYTEA: 'bytea',
} as const;

/** Lowercase identifiers up to 63 characters, the Postgres limit. */
export const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * statement_timeout of the queries that read a whole business day or the whole source table: the
 * day summary (one GROUP BY over every execution of the date) and the catalog count. The pool's
 * 15 s would cancel them around 10M rows. Two minutes is eight times that, enough for a sequential
 * scan of tens of millions of rows, and still bounded (R22). Every other statement keeps the
 * pool's timeout.
 */
export const SCAN_STATEMENT_TIMEOUT_MS = 120_000;

/** Postgres setting changed for one transaction by `runWithStatementTimeout`. */
export const STATEMENT_TIMEOUT_SETTING = 'statement_timeout';
