import { epochDayOf } from '../../shared/kernel/index.js';
import type { BusinessDate } from '../../shared/kernel/index.js';
import {
  FNV_OFFSET_BASIS,
  FNV_PRIME,
  SLOTS_PER_DAY,
  SLOT_INTERVAL_MS,
  SLOT_ROTATION_STEP,
  encoder,
} from './constants/slots.constants.js';

/**
 * Base slot of a record, the same every day, for adapters without a native hash. Postgres uses its
 * own expression index (hashtext) instead; both only need to be stable per adapter. The slot the
 * record takes on a given date is `daySlotOf(base, date)`.
 */
export function slotOfRecord(recordId: string): number {
  let hash = FNV_OFFSET_BASIS;

  for (const byte of encoder.encode(recordId)) {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME);
  }

  return (hash >>> 0) % SLOTS_PER_DAY;
}

/** How many slots every record moves on `date`: the epoch day times the rotation step, mod 1440. */
export function slotRotationOf(date: BusinessDate): number {
  return modDay(epochDayOf(date) * SLOT_ROTATION_STEP);
}

/** Slot a record with base slot `baseSlot` takes on `date`. */
export function daySlotOf(baseSlot: number, date: BusinessDate): number {
  return modDay(baseSlot + slotRotationOf(date));
}

/**
 * Base slot whose records take slot `daySlot` on `date`. Catalogs index the base slot, so this is
 * what the planner asks them for.
 */
export function baseSlotOf(daySlot: number, date: BusinessDate): number {
  return modDay(daySlot - slotRotationOf(date));
}

/** Last slot due `sinceDayStartMs` after the business day began; slots stop at the window's end. */
export function lastDueSlot(sinceDayStartMs: number): number {
  return Math.min(SLOTS_PER_DAY - 1, Math.floor(sinceDayStartMs / SLOT_INTERVAL_MS));
}

/** How long after the start of the business day `daySlot` falls due. */
export function slotDueAfterMs(daySlot: number): number {
  return daySlot * SLOT_INTERVAL_MS;
}

/** Non-negative remainder by the slots of a day, so negative inputs wrap around too. */
function modDay(value: number): number {
  return ((value % SLOTS_PER_DAY) + SLOTS_PER_DAY) % SLOTS_PER_DAY;
}
