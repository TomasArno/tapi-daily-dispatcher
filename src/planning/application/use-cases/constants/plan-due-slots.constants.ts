/** Why one planner run stopped. */
export const PLAN_STOP_REASON = {
  CAUGHT_UP: 'caught_up',
  TIME_BUDGET: 'time_budget',
  /** Another planner advanced the cursor first. */
  LOST_RACE: 'lost_race',
} as const;
