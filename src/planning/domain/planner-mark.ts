import type { PlannerMark } from './types/planner-mark.types.js';

/** True when both marks point at the same place; the condition of every conditional advance. */
export function isSameMark(a: PlannerMark, b: PlannerMark): boolean {
  return a.lastPlannedSlot === b.lastPlannedSlot && a.cursor === b.cursor;
}

/**
 * Mark after one page of `slot` was enqueued. The slot is done when the page was its last one;
 * otherwise the mark stays on the previous slot and keeps the cursor to resume from.
 */
export function markAfterPage(slot: number, nextCursor: string | null): PlannerMark {
  return nextCursor === null
    ? { lastPlannedSlot: slot, cursor: null }
    : { lastPlannedSlot: slot - 1, cursor: nextCursor };
}
