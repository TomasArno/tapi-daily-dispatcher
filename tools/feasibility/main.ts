import { parseCommand } from './cli.js';
import { COMMAND_KIND, USAGE } from './constants/cli.constants.js';
import { runPlan } from './run.js';

/** Runs the command line and returns the process exit code, which is 0 on success or 2 for a usage or input error. */
function main(argv: readonly string[]): number {
  const command = parseCommand(argv);

  switch (command.kind) {
    case COMMAND_KIND.HELP:
      console.log(USAGE);

      return 0;
    case COMMAND_KIND.ERROR:
      console.error(`feasibility: ${command.message}\n\n${USAGE}`);

      return 2;
    case COMMAND_KIND.RUN:
      return runPlan(command.plan);
  }
}

process.exitCode = main(process.argv.slice(2));
