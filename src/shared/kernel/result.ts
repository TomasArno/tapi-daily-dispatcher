import { AppError } from './app-error.js';
import { ERROR_CODE } from './constants/error-code.constants.js';
import type { Result } from './types/result.types.js';

/** Wraps a successful value. */
export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

/** Wraps an expected failure. */
export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

/**
 * Closes an exhaustive `switch`: the compiler rejects the call when a union member is unhandled.
 *
 * @throws AppError UNEXPECTED_VALUE when reached at runtime, which means a value escaped the type system.
 */
export function assertNever(value: never): never {
  throw new AppError(ERROR_CODE.UNEXPECTED_VALUE, { value: JSON.stringify(value) });
}
