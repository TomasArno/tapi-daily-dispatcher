import type { PlannerMark } from '../types/planner-mark.types.js';

/** Mark of a business date nothing was planned for yet. */
export const START_OF_DAY_MARK: PlannerMark = { lastPlannedSlot: -1, cursor: null };
