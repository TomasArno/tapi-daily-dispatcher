import { AppError } from './app-error.js';
import { MINUTES_PER_DAY, MS_PER_MINUTE } from './constants/business-calendar.constants.js';
import type { BusinessCalendar } from './types/business-calendar.types.js';
import { MS_PER_DAY } from './constants/business-date.constants.js';
import { businessDateOfEpochDay, epochDayOf } from './business-date.js';
import type { BusinessDate } from './types/business-date.types.js';
import { ERROR_CODE } from './constants/error-code.constants.js';

/**
 * Builds the calendar of a business whose day starts `offsetMinutes` after 00:00 UTC.
 *
 * @throws AppError INVALID_UTC_OFFSET when the offset is not an integer strictly inside one day.
 */
export function businessCalendar(offsetMinutes: number): BusinessCalendar {
  if (!Number.isInteger(offsetMinutes) || Math.abs(offsetMinutes) >= MINUTES_PER_DAY) {
    throw new AppError(ERROR_CODE.INVALID_UTC_OFFSET, { offsetMinutes });
  }

  const offsetMs = offsetMinutes * MS_PER_MINUTE;
  /** Business day number (days since the epoch, shifted by the offset) that contains `now`. */
  const epochDayAt = (now: number): number => Math.floor((now - offsetMs) / MS_PER_DAY);
  /** Epoch ms at which the business date begins. */
  const startOf = (date: BusinessDate): number => epochDayOf(date) * MS_PER_DAY + offsetMs;

  return {
    offsetMinutes,
    businessDateOf: (now) => businessDateOfEpochDay(epochDayAt(now)),
    slotOf: (now) => {
      const sinceStart = now - offsetMs - epochDayAt(now) * MS_PER_DAY;

      return Math.floor(sinceStart / MS_PER_MINUTE);
    },
    startOf,
    deadlineOf: (date) => startOf(date) + MS_PER_DAY,
  };
}
