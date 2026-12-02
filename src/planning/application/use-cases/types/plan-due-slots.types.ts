import type { QueryCatalog } from '../../../../catalog/index.js';
import type { ExecutionQueue } from '../../../../dispatch/index.js';
import type {
  BusinessCalendar,
  BusinessDate,
  Clock,
  Logger,
  Metrics,
} from '../../../../shared/kernel/index.js';
import type { PlannerStateStore } from '../../ports/planner-state-store.js';
import type { PLAN_STOP_REASON } from '../constants/plan-due-slots.constants.js';

/** Collaborators and limits of `PlanDueSlots`. */
export interface PlanDueSlotsDeps {
  readonly clock: Clock;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly calendar: BusinessCalendar;
  readonly catalog: QueryCatalog;
  readonly plannerState: PlannerStateStore;
  readonly queue: ExecutionQueue;
  /** `pageSize`: records per catalog page; `maxRunMs`: time budget of one run, in ms. */
  readonly options: { readonly pageSize: number; readonly maxRunMs: number };
}

/** What one planner run did and why it stopped. */
export interface PlanRun {
  readonly date: BusinessDate;
  readonly fromSlot: number;
  readonly lastPlannedSlot: number;
  readonly enqueued: number;
  /** Source rows skipped because they are not valid records (see QueryCatalog). */
  readonly invalidRows: number;
  readonly stoppedBy: (typeof PLAN_STOP_REASON)[keyof typeof PLAN_STOP_REASON];
}

/** Counts of one planned slot. */
export interface SlotCounts {
  readonly enqueued: number;
  readonly invalidRows: number;
}
