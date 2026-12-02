/**
 * Columns of the listings. The id is selected under another name on purpose: `ORDER BY id` must
 * sort by the real column (numerically for a BIGINT id), not by a text alias, or keyset pages
 * skip and repeat rows. The body is not listed, only whether it exists and how many bytes its text
 * takes, which is what the size cap of a record needs.
 */
export const LIST_COLUMNS =
  'id::text AS record_id, provider, endpoint, (body IS NOT NULL) AS has_body, ' +
  'octet_length(body::text) AS body_bytes';

/** SQLSTATE codes meaning the id text cannot be a value of the id column's type. */
export const NOT_AN_ID_SQLSTATES: readonly string[] = [
  /** Invalid text representation, such as a non-number for a numeric id. */
  '22P02',
  /** Numeric value out of range for the id type. */
  '22003',
];
