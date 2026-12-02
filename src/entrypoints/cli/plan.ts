import { loadConfigOrExit } from '../composition/bootstrap.js';
import { cliComposeOptions } from './cli-options.js';
import { checkLocalOnly } from './database-guard.js';
import { composePlanner } from '../composition/compose.js';
import { PLAN_STOP_REASON } from '../../planning/index.js';
import { parseCliArgs, runCli } from './run-cli.js';
import { CLI_SERVICE, THROUGH_END_OF_DAY_FLAG, USAGE } from './constants/plan.constants.js';

await runCli(USAGE, async (cli) => {
  const { values } = parseCliArgs({
    options: {
      'through-end-of-day': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);

    return;
  }

  const config = loadConfigOrExit('plan');

  if (values['through-end-of-day']) {
    const allowed = checkLocalOnly(config.database.url, THROUGH_END_OF_DAY_FLAG);

    if (!allowed.ok) throw allowed.error;
  }

  const app = composePlanner(config, cliComposeOptions(config.logLevel, CLI_SERVICE), CLI_SERVICE);

  cli.onClose(() => app.close());

  // A full day can exceed one run's time budget; keep going until the planner has caught up.
  for (;;) {
    const run = await app.planDueSlots.execute({ throughEndOfDay: values['through-end-of-day'] });

    console.log(
      `planned ${run.date}: slots ${run.fromSlot}..${run.lastPlannedSlot}, ${run.enqueued} messages (${run.stoppedBy})`,
    );
    if (run.stoppedBy !== PLAN_STOP_REASON.TIME_BUDGET) break;
  }
});
