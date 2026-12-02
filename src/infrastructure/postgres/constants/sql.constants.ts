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
