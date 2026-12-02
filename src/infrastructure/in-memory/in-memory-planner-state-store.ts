import type { PlannerMark, PlannerStateStore } from '../../planning/index.js';
import { START_OF_DAY_MARK, isSameMark } from '../../planning/index.js';
import type { BusinessDate } from '../../shared/kernel/index.js';

/** Planner mark per business day, in memory. */
export class InMemoryPlannerStateStore implements PlannerStateStore {
  private readonly marks = new Map<BusinessDate, PlannerMark>();

  /** Mark of the day, or the start-of-day mark when nothing was planned. */
  get(date: BusinessDate): Promise<PlannerMark> {
    return Promise.resolve(this.marks.get(date) ?? START_OF_DAY_MARK);
  }

  /** Moves the mark only if it still equals `from`, so two planners cannot both claim a page. */
  advance(date: BusinessDate, from: PlannerMark, to: PlannerMark): Promise<boolean> {
    if (!isSameMark(this.marks.get(date) ?? START_OF_DAY_MARK, from)) return Promise.resolve(false);

    this.marks.set(date, { lastPlannedSlot: to.lastPlannedSlot, cursor: to.cursor });

    return Promise.resolve(true);
  }
}
