import type {
  AppErrorOptions,
  ErrorCategory,
  ErrorCode,
  ErrorDetails,
} from './types/app-error.types.js';
import { ERROR_CATALOG } from './constants/error-catalog.constants.js';

/**
 * The one error type the service throws on purpose. Its code picks the catalog entry, which gives
 * the category and words the message from `details`, so every failure is classified the same way
 * and no message text is written at the throw site. Expected failures stay values (R15), so this is
 * for bugs, bad configuration, bad CLI usage and broken dependencies.
 */
export class AppError<C extends ErrorCode = ErrorCode> extends Error {
  override readonly name: string = 'AppError';
  readonly category: ErrorCategory;

  constructor(
    readonly code: C,
    readonly details: ErrorDetails<C>,
    options: AppErrorOptions = {},
  ) {
    const definition = ERROR_CATALOG[code] as {
      readonly category: ErrorCategory;
      readonly message: (details: ErrorDetails<C>) => string;
    };

    super(definition.message(details), options);
    this.category = definition.category;
  }
}

/** True when the value is an `AppError`, optionally with one specific code. */
export function isAppError<C extends ErrorCode>(value: unknown, code?: C): value is AppError<C> {
  return value instanceof AppError && (code === undefined || value.code === code);
}
