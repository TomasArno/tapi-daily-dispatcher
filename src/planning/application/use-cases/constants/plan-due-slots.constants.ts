/** Why one planner run stopped. */
export const PLAN_STOP_REASON = {
  CAUGHT_UP: 'caught_up',
  TIME_BUDGET: 'time_budget',
  /** The run planned `MAX_SLOTS_PER_RUN` slots and more are due; the next run goes on. */
  RUN_LIMIT: 'run_limit',
  /** Another planner advanced the mark first. */
  LOST_RACE: 'lost_race',
} as const;
