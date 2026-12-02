import type { BusinessDate } from '../../../shared/kernel/index.js';
import type { PlannerMark } from '../../domain/types/planner-mark.types.js';

/** The planner's mark per business date: the last slot fully planned and the cursor inside the next. */
export interface PlannerStateStore {
  /** Mark of `date`, or the start-of-day mark (slot −1, no cursor) when nothing was planned. */
  get(date: BusinessDate): Promise<PlannerMark>;
  /** Moves the mark from `from` to `to` only if it still equals `from` (slot and cursor); true if it won. */
  advance(date: BusinessDate, from: PlannerMark, to: PlannerMark): Promise<boolean>;
}
