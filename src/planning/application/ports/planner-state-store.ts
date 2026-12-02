import type { BusinessDate } from '../../../shared/kernel/index.js';

/** The planner's high-water mark per business date. */
export interface PlannerStateStore {
  /** Last slot fully planned for `date`, or −1 when none. */
  get(date: BusinessDate): Promise<number>;
  /** Moves the mark from `fromSlot` to `toSlot` only if it is still `fromSlot`; true if it won. */
  advance(date: BusinessDate, fromSlot: number, toSlot: number): Promise<boolean>;
}
