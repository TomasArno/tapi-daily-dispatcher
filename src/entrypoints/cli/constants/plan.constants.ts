import { PLAN_STOP_REASON } from '../../../planning/index.js';

/** The switch that is refused on a database that is not local. */
export const THROUGH_END_OF_DAY_FLAG = '--through-end-of-day';

export const CLI_SERVICE = 'plan-cli';

/**
 * Stop reasons after which another pass still has work to do. A lost race only counts when the
 * whole day was asked for: the planner process that won it stops at the current slot.
 */
export const UNFINISHED_PASS = {
  ONE_PASS: new Set<string>([PLAN_STOP_REASON.TIME_BUDGET]),
  WHOLE_DAY: new Set<string>([PLAN_STOP_REASON.TIME_BUDGET, PLAN_STOP_REASON.LOST_RACE]),
} as const;

export const USAGE = `Usage: plan [--through-end-of-day]
  Runs one planning pass (the planner process does this every tick).
  --through-end-of-day  plan every slot up to the last one of the business day, ignoring the clock.
                        For demos only: the messages are sent now, whatever slot they belong to.
                        Refused unless the database host is local.
  Exit codes: 0 done, 2 usage error (or refused: database not local), 3 failure.`;
