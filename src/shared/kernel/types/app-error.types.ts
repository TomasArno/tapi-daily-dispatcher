import type { ERROR_CATALOG } from '../constants/error-catalog.constants.js';
import type { ERROR_CATEGORY, ERROR_CODE } from '../constants/error-code.constants.js';

/** Stable machine-readable code of a thrown error. */
export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];

/** What kind of failure an error reports: invariant, validation, configuration, usage... */
export type ErrorCategory = (typeof ERROR_CATEGORY)[keyof typeof ERROR_CATEGORY];

/** One catalog entry: the category of the code and how to word its message from the details. */
export interface ErrorDefinition<Details> {
  readonly category: ErrorCategory;
  /** Words the message from the error's details; the text is for people, never parsed. */
  readonly message: (details: Details) => string;
}

/** The details an error code needs to build its message, as declared in the catalog. */
export type ErrorDetails<C extends ErrorCode> = Parameters<(typeof ERROR_CATALOG)[C]['message']>[0];

/** Extra options of an `AppError`: the lower-level failure it wraps, if any. */
export interface AppErrorOptions {
  readonly cause?: unknown;
}
