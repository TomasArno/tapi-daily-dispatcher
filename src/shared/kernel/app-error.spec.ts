import { describe, expect, it } from 'vitest';
import {
  AppError,
  ERROR_CATALOG,
  ERROR_CATEGORY,
  ERROR_CODE,
  InvalidValueError,
  assertNever,
  isAppError,
  parseRecordId,
} from './index.js';

describe('error catalog', () => {
  it('has exactly one entry per error code, each with a known category', () => {
    const categories: readonly string[] = Object.values(ERROR_CATEGORY);

    expect(Object.keys(ERROR_CATALOG).sort()).toEqual(Object.values(ERROR_CODE).sort());
    Object.values(ERROR_CATALOG).forEach((entry) => {
      expect(categories).toContain(entry.category);
    });
  });
});

describe('AppError', () => {
  it('words its message from the catalog and carries code, category and details', () => {
    const error = new AppError(ERROR_CODE.INVALID_SQL_IDENTIFIER, { name: 'Bad' });

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Invalid SQL identifier: Bad');
    expect(error.code).toBe(ERROR_CODE.INVALID_SQL_IDENTIFIER);
    expect(error.category).toBe(ERROR_CATEGORY.CONFIGURATION);
    expect(error.details).toEqual({ name: 'Bad' });
  });

  it('keeps the wrapped failure as its cause', () => {
    const cause = new Error('socket closed');
    const error = new AppError(ERROR_CODE.QUEUE_URL_MISSING, { queue: 'queue' }, { cause });

    expect(error.cause).toBe(cause);
  });

  it('is recognised by isAppError, optionally by code', () => {
    const error = new AppError(ERROR_CODE.CLI_USAGE, { detail: 'nope' });

    expect(isAppError(error)).toBe(true);
    expect(isAppError(error, ERROR_CODE.CLI_USAGE)).toBe(true);
    expect(isAppError(error, ERROR_CODE.INVALID_VALUE)).toBe(false);
    expect(isAppError(new Error('plain'))).toBe(false);
  });

  it('is the base of the kernel errors', () => {
    const parsed = parseRecordId('');

    if (parsed.ok) throw new Error('expected a rejection');

    const invalid = new InvalidValueError(parsed.error);

    expect(invalid).toBeInstanceOf(AppError);
    expect(invalid.code).toBe(ERROR_CODE.INVALID_VALUE);
    expect(invalid.name).toBe('InvalidValueError');
    expect(() => assertNever('x' as never)).toThrow(
      expect.objectContaining({ code: ERROR_CODE.UNEXPECTED_VALUE }),
    );
  });
});
