import { COMMAND_KIND, USAGE } from './constants/cli.constants.js';
import { parseCommand } from './cli.js';
import { PRESETS } from './constants/scenario.constants.js';
import { buildReport, formatReport } from './report.js';
import { runScenario } from './run.js';

/** Runs the simulator command given by argv and returns the process exit code. */
async function main(argv: readonly string[]): Promise<number> {
  const command = parseCommand(argv);

  switch (command.kind) {
    case COMMAND_KIND.HELP:
      console.log(USAGE);

      return 0;
    case COMMAND_KIND.LIST:
      for (const preset of PRESETS) console.log(`${preset.name.padEnd(20)} ${preset.description}`);

      return 0;
    case COMMAND_KIND.ERROR:
      console.error(`simulate: ${command.message}\n\n${USAGE}`);

      return 2;

    case COMMAND_KIND.RUN: {
      let ok = true;
      const reports = [];

      for (const scenario of command.scenarios) {
        const outcome = await runScenario(scenario);
        const report = buildReport(outcome);

        ok &&= report.verdict.ok;
        if (command.json) reports.push(report);
        else console.log(`${formatReport(report)}\n`);
      }

      if (command.json)
        console.log(JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2));

      return ok ? 0 : 1;
    }
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error);
    process.exitCode = 2;
  },
);
