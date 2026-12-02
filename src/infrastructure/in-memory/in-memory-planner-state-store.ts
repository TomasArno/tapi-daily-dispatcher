import type { PlannerStateStore } from '../../planning/index.js';
import type { BusinessDate } from '../../shared/kernel/index.js';

/** Planner cursor per business day, in memory. */
export class InMemoryPlannerStateStore implements PlannerStateStore {
  private readonly lastPlanned = new Map<BusinessDate, number>();

  /** Last slot planned for the day, or -1 when none. */
  get(date: BusinessDate): Promise<number> {
    return Promise.resolve(this.lastPlanned.get(date) ?? -1);
  }

  /** Moves the cursor only if it still sits at `fromSlot`, so two planners cannot both claim a slot. */
  advance(date: BusinessDate, fromSlot: number, toSlot: number): Promise<boolean> {
    if ((this.lastPlanned.get(date) ?? -1) !== fromSlot) return Promise.resolve(false);

    this.lastPlanned.set(date, toSlot);

    return Promise.resolve(true);
  }
}
