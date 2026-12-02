/**
 * Largest request body a record may carry, in UTF-8 bytes: 256 KiB. The body travels in memory
 * through the worker and in one HTTP request, so a row loaded by mistake with megabytes in it is
 * refused instead of sent.
 */
export const MAX_BODY_BYTES = 256 * 1024;

/** Shared UTF-8 encoder; the body cap is measured in bytes. */
export const TEXT_ENCODER = new TextEncoder();

/** Why a source row is not a usable record. Only the failing column is named, never its value. */
export const RECORD_REJECTION = {
  ID_NOT_TEXT: 'id: not text',
  PROVIDER_MISSING: 'provider: missing',
  ENDPOINT_EMPTY: 'endpoint: empty',
  BODY_MISSING: 'body: missing',
  BODY_TOO_LARGE: 'body: too large',
  ROW_MALFORMED: 'row: malformed',
  /** Builds `<column>: <reason>` for a value that failed identifier parsing. */
  INVALID_COLUMN: (column: string, reason: string): string => `${column}: ${reason}`,
} as const;
