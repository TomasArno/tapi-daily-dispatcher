import type { BusinessDate } from './business-date.types.js';

/**
 * A business day lasts exactly 24 h and starts `offsetMinutes` after 00:00 UTC, so there is no
 * daylight saving time by construction.
 */
export interface BusinessCalendar {
  readonly offsetMinutes: number;
  /** Business date that contains the instant `now` (epoch ms). */
  businessDateOf(now: number): BusinessDate;
  /** Minute of the business day (0..1439) that contains the instant `now` (epoch ms). */
  slotOf(now: number): number;
  /** Epoch ms at which the business date begins. */
  startOf(date: BusinessDate): number;
  /** Epoch ms at which the business date ends and the next one begins. */
  deadlineOf(date: BusinessDate): number;
}
