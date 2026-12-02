import { ERROR_CODE, parseBusinessDate } from '../../shared/kernel/index.js';
import { loadConfigOrExit } from '../composition/bootstrap.js';
import { cliComposeOptions } from './cli-options.js';
import { composeReconcile } from '../composition/compose.js';
import { formatDayReport } from './format-report.js';
import { UsageError, parseCliArgs, runCli } from './run-cli.js';
import { CLI_SERVICE, USAGE } from './constants/reconcile.constants.js';

await runCli(USAGE, async (cli) => {
  const { values, positionals } = parseCliArgs({
    allowPositionals: true,
    options: {
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);

    return;
  }

  const raw = positionals[0];
  const explicit = raw === undefined ? undefined : parseBusinessDate(raw);

  if (explicit !== undefined && !explicit.ok) {
    throw new UsageError(ERROR_CODE.CLI_INVALID_DATE, {
      raw: raw ?? '',
      reason: explicit.error.reason,
    });
  }

  const config = loadConfigOrExit('reconcile');
  const app = composeReconcile(
    config,
    cliComposeOptions(config.logLevel, CLI_SERVICE),
    CLI_SERVICE,
  );

  cli.onClose(() => app.close());
  const date = explicit?.value ?? app.calendar.businessDateOf(app.clock.now());
  const report = await app.reconcileDay.execute(date);

  console.log(values.json ? JSON.stringify(report, null, 2) : formatDayReport(report));
});
