import { METRIC } from '../../../shared/kernel/index.js';
import { queuedMessageOf } from '../../../dispatch/index.js';
import type { BusinessDate } from '../../../shared/kernel/index.js';
import { SLOTS_PER_DAY } from '../../domain/constants/slots.constants.js';
import { PLAN_STOP_REASON } from './constants/plan-due-slots.constants.js';
import type { PlanDueSlotsDeps, PlanRun, SlotCounts } from './types/plan-due-slots.types.js';

/**
 * Spec 7.1. Only enqueues: the execution is born when a worker starts attempt 1, so there is no
 * queue + database double write that could be left half done.
 */
export class PlanDueSlots {
  constructor(private readonly deps: PlanDueSlotsDeps) {}

  /**
   * Plans every slot that is due since the planner's high-water mark, stopping when the time
   * budget runs out or another planner advances the mark first.
   *
   * @param options - `throughEndOfDay` plans the whole day instead of only up to the current slot.
   * @returns what was enqueued and why the run stopped.
   */
  async execute(options: { readonly throughEndOfDay?: boolean } = {}): Promise<PlanRun> {
    const startedAt = this.deps.clock.now();
    const date = this.deps.calendar.businessDateOf(startedAt);
    const current = options.throughEndOfDay
      ? SLOTS_PER_DAY - 1
      : this.deps.calendar.slotOf(startedAt);
    const fromSlot = (await this.deps.plannerState.get(date)) + 1;
    let lastPlannedSlot = fromSlot - 1;
    let enqueued = 0;
    let invalidRows = 0;

    /**
     * Reports how far behind the planner is, logs the run when it did something or stopped early,
     * and returns its summary. After a lost race the mark is the winner's, which reports its own
     * lag. A run that throws reports nothing: the lag alarm treats missing data as breaching.
     */
    const finish = (stoppedBy: PlanRun['stoppedBy']): PlanRun => {
      if (stoppedBy !== PLAN_STOP_REASON.LOST_RACE)
        this.deps.metrics.gauge(METRIC.PLANNING_LAG_SLOTS, Math.max(0, current - lastPlannedSlot));

      const run = { date, fromSlot, lastPlannedSlot, enqueued, invalidRows, stoppedBy };

      if (enqueued > 0 || invalidRows > 0 || stoppedBy !== PLAN_STOP_REASON.CAUGHT_UP)
        this.deps.logger.info('planner run', { ...run });

      return run;
    };

    for (let slot = fromSlot; slot <= current; slot++) {
      const planned = await this.planSlot(date, slot, startedAt);

      if (planned === null) return finish(PLAN_STOP_REASON.TIME_BUDGET);

      enqueued += planned.enqueued;
      invalidRows += planned.invalidRows;
      // A slot finished twice only re-sends messages the queue deduplicates (I6).
      if (!(await this.deps.plannerState.advance(date, slot - 1, slot)))
        return finish(PLAN_STOP_REASON.LOST_RACE);

      lastPlannedSlot = slot;
    }

    return finish(PLAN_STOP_REASON.CAUGHT_UP);
  }

  /** Counts of the slot, or null when the time budget ran out mid-slot. */
  private async planSlot(
    date: BusinessDate,
    slot: number,
    startedAt: number,
  ): Promise<SlotCounts | null> {
    let cursor: string | null = null;
    let enqueued = 0;
    let invalidRows = 0;

    do {
      if (this.deps.clock.now() - startedAt >= this.deps.options.maxRunMs) return null;

      const page = await this.deps.catalog.listBySlot(slot, cursor, this.deps.options.pageSize);

      await this.deps.queue.enqueue(
        page.items.map((ref) =>
          queuedMessageOf({
            recordId: ref.id,
            provider: ref.provider,
            businessDate: date,
            attempt: 1,
          }),
        ),
      );
      enqueued += page.items.length;
      invalidRows += page.invalidRows;
      this.deps.metrics.increment(METRIC.PLANNING_PAGE_ENQUEUED);
      // A bad row is skipped, never retried: it would stall every later slot of the day.
      for (let i = 0; i < page.invalidRows; i++)
        this.deps.metrics.increment(METRIC.PLANNING_INVALID_ROWS);
      cursor = page.nextCursor;
    } while (cursor !== null);

    if (invalidRows > 0) {
      this.deps.logger.warn('invalid catalog rows skipped', { date, slot, invalidRows });
    }

    return { enqueued, invalidRows };
  }
}
