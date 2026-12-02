/** Names of the planner tick's steps, as they appear in logs and metrics. */
export const TICK_STEP_NAME = {
  PLAN_DUE_SLOTS: 'plan_due_slots',
  PUMP_DUE_RETRIES: 'pump_due_retries',
  RECOVER_STUCK: 'recover_stuck',
} as const;
