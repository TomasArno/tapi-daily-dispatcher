import { loadConfigOrExit } from '../composition/bootstrap.js';
import { composePlanner } from '../composition/compose.js';
import { LAMBDA_POOL_SIZE } from '../composition/constants/compose.constants.js';
import { TICK_STEP_NAME } from '../planner/constants/tick-step.constants.js';
import { createPlannerHandler } from './scheduled-handlers.js';

// Built once per cold start; invalid configuration fails the init phase instead of the first event.
const app = composePlanner(
  loadConfigOrExit('lambda-planner'),
  { poolSize: LAMBDA_POOL_SIZE.SCHEDULED },
  'lambda-planner',
);

export const handler = createPlannerHandler({
  logger: app.logger,
  steps: [
    { name: TICK_STEP_NAME.PLAN_DUE_SLOTS, run: () => app.planDueSlots.execute() },
    { name: TICK_STEP_NAME.PUMP_DUE_RETRIES, run: () => app.pumpDueRetries.execute() },
    { name: TICK_STEP_NAME.RECOVER_STUCK, run: () => app.recoverStuck.execute() },
  ],
});
