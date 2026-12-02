import { AppError } from './app-error.js';
import type { InvalidValue } from './types/brand.types.js';
import { ERROR_CODE } from './constants/error-code.constants.js';

/** Thrown by the `to*` helpers for trusted sources when a value fails its parser. */
export class InvalidValueError extends AppError<typeof ERROR_CODE.INVALID_VALUE> {
  override readonly name = 'InvalidValueError';

  constructor(readonly detail: InvalidValue) {
    super(ERROR_CODE.INVALID_VALUE, detail);
  }
}
