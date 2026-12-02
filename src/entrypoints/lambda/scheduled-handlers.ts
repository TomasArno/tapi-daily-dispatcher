import type { ReconcileDay } from '../../reconciliation/index.js';
import type { BusinessCalendar, Clock, Logger } from '../../shared/kernel/index.js';
import { AppError, ERROR_CODE, MS_PER_DAY, parseBusinessDate } from '../../shared/kernel/index.js';
import type { TickStep } from '../planner/types/planner-loop.types.js';
import { runTick } from '../planner/planner-loop.js';
import type { ReconcileEvent } from './types/scheduled-handlers.types.js';

/**
 * Scheduled event → one planner tick (the same steps as the planner process). A failing step is
 * logged instead of thrown, and the next scheduled invocation continues from the persisted marks (I6).
 */
export function createPlannerHandler(deps: { steps: readonly TickStep[]; logger: Logger }) {
  return async (): Promise<void> => {
    await runTick(deps.steps, deps.logger);
  };
}

/**
 * Scheduled event → ReconcileDay. With no date it closes the previous business day, which is what
 * a schedule that fires just after the day boundary wants. Throws on a malformed date so the
 * invocation shows as failed instead of silently reconciling the wrong day.
 */
export function createReconcileHandler(deps: {
  reconcileDay: Pick<ReconcileDay, 'execute'>;
  calendar: BusinessCalendar;
  clock: Clock;
}) {
  return async (event: ReconcileEvent = {}) => {
    const parsed =
      event.date === undefined
        ? {
            ok: true as const,
            value: deps.calendar.businessDateOf(deps.clock.now() - MS_PER_DAY),
          }
        : parseBusinessDate(event.date);

    if (!parsed.ok)
      throw new AppError(ERROR_CODE.INVALID_RECONCILE_DATE, { reason: parsed.error.reason });

    return deps.reconcileDay.execute(parsed.value);
  };
}
