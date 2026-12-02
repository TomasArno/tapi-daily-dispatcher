/**
 * A thrown value as bounded, scrubbed log fields. Scalars only, declared as a type alias so it is
 * assignable to `LogFields` as is.
 */
export type ErrorLogFields = {
  /** The error class (`AppError`, `TypeError`...) or `NonError`. */
  readonly errorName: string;
  /** The `ERROR_CODE` of an `AppError`, or the `code` a library attached (`ECONNREFUSED`). */
  readonly errorCode: string | null;
  /** The message, cut and scrubbed. */
  readonly error: string;
  /** The cause's message, cut and scrubbed, when the error wraps one. */
  readonly cause?: string;
  /** The first frames of the stack, without the message line. */
  readonly stack?: string;
};
