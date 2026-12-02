import {
  FileHeartbeat,
  HEARTBEAT_PROCESS,
  heartbeatPath,
} from '../../infrastructure/system/index.js';
import { loadConfigOrExit } from '../composition/bootstrap.js';
import { composePlanner } from '../composition/compose.js';
import { exitOnFatalErrors } from '../shared/fatal-errors.js';
import { shutdownSignal } from '../shared/shutdown.js';
import { awaitDependenciesOrExit } from '../shared/startup.js';
import {
  plannerHeartbeatMaxAgeMs,
  plannerShutdownBudgetMs,
  runPlannerLoop,
} from './planner-loop.js';
import { TICK_STEP_NAME } from './constants/tick-step.constants.js';

const config = loadConfigOrExit('planner');
const app = composePlanner(config);

exitOnFatalErrors(app.logger);
const shutdownBudgetMs = plannerShutdownBudgetMs({ maxRunMs: config.planner.maxRunMs });
const shutdown = shutdownSignal(app.logger, shutdownBudgetMs);

await awaitDependenciesOrExit(app.dependencies, app, shutdown.signal);
const heartbeat = new FileHeartbeat(
  heartbeatPath(HEARTBEAT_PROCESS.PLANNER),
  app.clock,
  app.logger,
  {
    loops: 1,
    maxAgeMs: plannerHeartbeatMaxAgeMs({
      tickMs: config.planner.tickMs,
      maxRunMs: config.planner.maxRunMs,
    }),
  },
);

app.logger.info('planner started', {
  commit: config.build.commit,
  tickMs: config.planner.tickMs,
  poolSize: app.poolSize,
  shutdownBudgetMs,
});
await runPlannerLoop(
  {
    tickMs: config.planner.tickMs,
    clock: app.clock,
    logger: app.logger,
    heartbeat: () => heartbeat.beat(0),
    steps: [
      { name: TICK_STEP_NAME.PLAN_DUE_SLOTS, run: () => app.planDueSlots.execute() },
      { name: TICK_STEP_NAME.PUMP_DUE_RETRIES, run: () => app.pumpDueRetries.execute() },
      { name: TICK_STEP_NAME.RECOVER_STUCK, run: () => app.recoverStuck.execute() },
    ],
  },
  shutdown.signal,
);
await app.close();
app.logger.info('planner stopped');
process.exit(0);
