/**
 * How far the planner got on one business date. Every slot up to `lastPlannedSlot` is enqueued;
 * when `cursor` is set, slot `lastPlannedSlot + 1` is enqueued up to that catalog cursor, so the
 * next run resumes inside the slot instead of starting it over.
 */
export interface PlannerMark {
  readonly lastPlannedSlot: number;
  /** Catalog cursor inside slot `lastPlannedSlot + 1`, or null when that slot was not started. */
  readonly cursor: string | null;
}
