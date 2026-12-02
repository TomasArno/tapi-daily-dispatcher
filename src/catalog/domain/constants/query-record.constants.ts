/** Why a source row is not a usable record. Only the failing column is named, never its value. */
export const RECORD_REJECTION = {
  ID_NOT_TEXT: 'id: not text',
  PROVIDER_MISSING: 'provider: missing',
  ENDPOINT_EMPTY: 'endpoint: empty',
  BODY_MISSING: 'body: missing',
  ROW_MALFORMED: 'row: malformed',
  /** Builds `<column>: <reason>` for a value that failed identifier parsing. */
  INVALID_COLUMN: (column: string, reason: string): string => `${column}: ${reason}`,
} as const;
