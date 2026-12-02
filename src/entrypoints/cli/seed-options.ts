import { ERROR_CODE, isAppError } from '../../shared/kernel/index.js';
import type { Skew } from './types/seed-plan.types.js';
import { parseSkew } from './seed-plan.js';
import { UsageError } from './run-cli.js';

/** Parses a `--<name>` value that must be an integer of at least 1. */
export function positiveInt(raw: string, name: string): number {
  const value = Number(raw);

  if (!Number.isInteger(value) || value < 1) {
    throw new UsageError(ERROR_CODE.CLI_POSITIVE_INTEGER_EXPECTED, { option: name });
  }

  return value;
}

/** Parses `--skew`, reporting a bad value as a usage error instead of a failure. */
export function parseSkewOption(raw: string): Skew {
  try {
    return parseSkew(raw);
  } catch (error) {
    if (isAppError(error, ERROR_CODE.INVALID_SKEW)) {
      throw new UsageError(error.code, error.details, { cause: error });
    }

    throw error;
  }
}
