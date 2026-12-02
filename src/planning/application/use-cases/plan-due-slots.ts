import { METRIC } from '../../../shared/kernel/index.js';
import { queuedMessageOf } from '../../../dispatch/index.js';
import type { BusinessDate } from '../../../shared/kernel/index.js';
import type { CatalogPage } from '../../../catalog/index.js';
import { MAX_SLOTS_PER_RUN, SLOTS_PER_DAY } from '../../domain/constants/slots.constants.js';
import { markAfterPage } from '../../domain/planner-mark.js';
import { baseSlotOf, lastDueSlot } from '../../domain/slots.js';
import type { PlannerMark } from '../../domain/types/planner-mark.types.js';
import { PLAN_STOP_REASON } from './constants/plan-due-slots.constants.js';
import type { PlanDueSlotsDeps, PlanRun } from './types/plan-due-slots.types.js';

/**
 * Spec 7.1. Only enqueues: the execution is born when a worker starts attempt 1, so there is no
 * queue + database double write that could be left half done.
 */
export class PlanDueSlots {
  constructor(private readonly deps: PlanDueSlotsDeps) {}

  /**
   * Plans the slots that are due since the planner's mark, page by page, moving the mark after each
   * page. Stops when it catches up, after `MAX_SLOTS_PER_RUN` slots, when the time budget runs out
   * or when another planner moves the mark first. The next run resumes from the mark, inside a
   * slot if this one stopped halfway through it.
   *
   * The per-run limit ends with the planning window. Once every slot of the day is due there is
   * nothing left to spread, and a slot that is not planned before the day closes is never queried.
   *
   * @param options - `throughEndOfDay` treats every slot as due now, whatever the clock says (demos).
   * @returns what was enqueued and why the run stopped.
   */
  async execute(options: { readonly throughEndOfDay?: boolean } = {}): Promise<PlanRun> {
    const startedAt = this.deps.clock.now();
    const date = this.deps.calendar.businessDateOf(startedAt);
    const lastSlot = SLOTS_PER_DAY - 1;
    const due = options.throughEndOfDay
      ? lastSlot
      : lastDueSlot(startedAt - this.deps.calendar.startOf(date));
    const start = await this.deps.plannerState.get(date);
    const target =
      due === lastSlot ? due : Math.min(due, start.lastPlannedSlot + MAX_SLOTS_PER_RUN);
    let mark = start;
    let enqueued = 0;
    let invalidRows = 0;

    /**
     * Reports how far behind the planner is, logs the run when it did something or stopped early,
     * and returns its summary. The lag is measured to the slot that is due, not to this run's
     * limit. After a lost race the mark is the winner's, which reports its own lag. A run that
     * throws reports nothing: the lag alarm treats missing data as breaching.
     */
    const finish = (stoppedBy: PlanRun['stoppedBy']): PlanRun => {
      if (stoppedBy !== PLAN_STOP_REASON.LOST_RACE)
        this.deps.metrics.gauge(METRIC.PLANNING_LAG_SLOTS, Math.max(0, due - mark.lastPlannedSlot));

      const run = {
        date,
        fromSlot: start.lastPlannedSlot + 1,
        lastPlannedSlot: mark.lastPlannedSlot,
        enqueued,
        invalidRows,
        stoppedBy,
      };

      if (enqueued > 0 || invalidRows > 0 || stoppedBy !== PLAN_STOP_REASON.CAUGHT_UP)
        this.deps.logger.info('planner run', { ...run });

      return run;
    };

    while (mark.lastPlannedSlot < target) {
      if (this.deps.clock.now() - startedAt >= this.deps.options.maxRunMs)
        return finish(PLAN_STOP_REASON.TIME_BUDGET);

      const slot = mark.lastPlannedSlot + 1;
      const page = await this.enqueuePage(date, slot, mark);
      const next = markAfterPage(slot, page.nextCursor);

      enqueued += page.items.length;
      invalidRows += page.invalidRows;
      // A page enqueued twice only re-sends messages the queue deduplicates (I6).
      if (!(await this.deps.plannerState.advance(date, mark, next)))
        return finish(PLAN_STOP_REASON.LOST_RACE);

      mark = next;
    }

    return finish(target < due ? PLAN_STOP_REASON.RUN_LIMIT : PLAN_STOP_REASON.CAUGHT_UP);
  }

  /**
   * Enqueues attempt 1 for one catalog page of `slot`, starting at the mark's cursor. The catalog
   * indexes base slots, so it is asked for the base slot whose records take `slot` on this date.
   */
  private async enqueuePage(
    date: BusinessDate,
    slot: number,
    mark: PlannerMark,
  ): Promise<CatalogPage> {
    const page = await this.deps.catalog.listBySlot(
      baseSlotOf(slot, date),
      mark.cursor,
      this.deps.options.pageSize,
    );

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
    this.deps.metrics.increment(METRIC.PLANNING_PAGE_ENQUEUED);
    // A bad row is skipped, never retried: it would stall every later slot of the day.
    for (let i = 0; i < page.invalidRows; i++)
      this.deps.metrics.increment(METRIC.PLANNING_INVALID_ROWS);

    if (page.invalidRows > 0) {
      this.deps.logger.warn('invalid catalog rows skipped', {
        date,
        slot,
        invalidRows: page.invalidRows,
      });
    }

    return page;
  }
}
