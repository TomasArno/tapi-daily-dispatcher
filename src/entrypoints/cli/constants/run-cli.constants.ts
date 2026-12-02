import type { CliRuntime } from '../types/run-cli.types.js';

/** Exit codes shared by every CLI. 1 is reserved for "ran and answered no"; none uses it yet. */
export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_FAILURE = 3;

/** Environment variable that sets the log level; `debug` also prints stacks. */
export const LOG_LEVEL_ENV_KEY = 'LOG_LEVEL';

/** The real process: what `runCli` uses unless a test passes its own runtime. */
export const processRuntime: CliRuntime = {
  // Setting exitCode instead of calling process.exit lets pending stdout/stderr writes flush.
  exit: (code) => {
    process.exitCode = code;
  },
  stderr: (line) => void process.stderr.write(`${line}\n`),
  env: process.env,
};
