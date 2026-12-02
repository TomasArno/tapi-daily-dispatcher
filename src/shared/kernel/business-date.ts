import { InvalidValueError } from './brand.js';
import {
  INVALID_VALUE_KIND,
  INVALID_VALUE_REASON,
  VALUE_TYPE,
} from './constants/brand.constants.js';
import type { InvalidValue } from './types/brand.types.js';
import { MS_PER_DAY, SHAPE } from './constants/business-date.constants.js';
import type { BusinessDate } from './types/business-date.types.js';
import { err, ok } from './result.js';
import type { Result } from './types/result.types.js';

/** Validates that `raw` is a real calendar date written as YYYY-MM-DD (no Feb 30, no 2024-1-1). */
export function parseBusinessDate(raw: string): Result<BusinessDate, InvalidValue> {
  /** Builds the rejection for this parse, keeping the raw input for the error report. */
  const invalid = (reason: string): Result<never, InvalidValue> =>
    err({ kind: INVALID_VALUE_KIND, type: VALUE_TYPE.BUSINESS_DATE, raw, reason });

  if (!SHAPE.test(raw)) return invalid(INVALID_VALUE_REASON.EXPECTED_DATE_SHAPE);

  const [year, month, day] = raw.split('-').map(Number);

  if (year === undefined || month === undefined || day === undefined)
    return invalid(INVALID_VALUE_REASON.MALFORMED);

  const epochMs = Date.UTC(year, month - 1, day);

  if (new Date(epochMs).toISOString().slice(0, 10) !== raw)
    return invalid(INVALID_VALUE_REASON.NOT_A_CALENDAR_DATE);

  // SAFETY: validated by the SHAPE test and the calendar round-trip above, so raw is a YYYY-MM-DD date.
  return ok(raw as BusinessDate);
}

/** Type guard form of `parseBusinessDate`. */
export function isBusinessDate(raw: string): raw is BusinessDate {
  return parseBusinessDate(raw).ok;
}

/**
 * For trusted sources (tests, already validated rows).
 *
 * @throws InvalidValueError when `raw` is not a business date.
 */
export function toBusinessDate(raw: string): BusinessDate {
  const result = parseBusinessDate(raw);

  if (!result.ok) throw new InvalidValueError(result.error);

  return result.value;
}

/** Days since 1970-01-01 for the calendar date the label names. */
export function epochDayOf(date: BusinessDate): number {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number);

  return Math.round(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

/** Inverse of `epochDayOf`: the label of the calendar date `epochDay` days after 1970-01-01. */
export function businessDateOfEpochDay(epochDay: number): BusinessDate {
  const label = new Date(epochDay * MS_PER_DAY).toISOString().slice(0, 10);

  // SAFETY: toISOString() always yields a YYYY-MM-DD prefix for a valid Date, so the label has the BusinessDate shape.
  return label as BusinessDate;
}
