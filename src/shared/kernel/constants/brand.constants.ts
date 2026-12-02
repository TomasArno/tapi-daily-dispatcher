/** Phantom key that makes `Brand` nominal; it exists only at the type level and has no runtime value. */
export declare const brandTag: unique symbol;

/** Discriminant of an `InvalidValue`, returned when a raw value fails its parser. */
export const INVALID_VALUE_KIND = 'invalid_value';

/** Names of the branded types, as they appear in an `InvalidValue` and its error message. */
export const VALUE_TYPE = {
  BUSINESS_DATE: 'BusinessDate',
  RECORD_ID: 'RecordId',
  PROVIDER_ID: 'ProviderId',
  EXECUTION_ID: 'ExecutionId',
} as const;

/** Why a parser rejected a raw value; the reason goes into the `InvalidValue` it returns. */
export const INVALID_VALUE_REASON = {
  EXPECTED_DATE_SHAPE: 'expected YYYY-MM-DD',
  MALFORMED: 'malformed',
  NOT_A_CALENDAR_DATE: 'not a calendar date',
  EMPTY: 'empty',
  TOO_LONG: 'longer than',
  CONTROL_CHARACTERS: 'contains control characters',
  EXPECTED_EXECUTION_ID_SHAPE: 'expected "<recordId>:<businessDate>"',
} as const;
