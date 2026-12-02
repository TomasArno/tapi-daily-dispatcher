import { parseArgs } from 'node:util';
import type { ParseArgsConfig } from 'node:util';
import { PINO_LOG_LEVEL } from '../../infrastructure/observability/index.js';
import { AppError, ERROR_CODE, describeError } from '../../shared/kernel/index.js';
import type { ErrorCode } from '../../shared/kernel/index.js';
import {
  EXIT_FAILURE,
  EXIT_OK,
  EXIT_USAGE,
  LOG_LEVEL_ENV_KEY,
  processRuntime,
} from './constants/run-cli.constants.js';
import type { CliContext, CliRuntime, Closer } from './types/run-cli.types.js';

/** The caller asked for something the CLI does not accept: unknown flag, bad value, bad date... */
export class UsageError<C extends ErrorCode = ErrorCode> extends AppError<C> {
  override readonly name = 'UsageError';
}

/** The message of a thrown value, whatever it is. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `parseArgs` that reports every argument problem as a UsageError. */
export function parseCliArgs<T extends ParseArgsConfig>(
  config: T,
): ReturnType<typeof parseArgs<T>> {
  try {
    return parseArgs(config);
  } catch (error) {
    throw new UsageError(ERROR_CODE.CLI_USAGE, { detail: messageOf(error) }, { cause: error });
  }
}

/**
 * Runs a CLI's main: UsageError → message and usage on stderr, exit 2; any other error → one line
 * on stderr (the stack only with LOG_LEVEL=debug), exit 3. Resources registered with `onClose`
 * are closed on every path.
 */
export async function runCli(
  usage: string,
  main: (context: CliContext) => Promise<void>,
  runtime: CliRuntime = processRuntime,
): Promise<void> {
  const closers: Closer[] = [];
  let code: number = EXIT_OK;

  try {
    await main({ onClose: (closer) => void closers.push(closer) });
  } catch (error) {
    if (error instanceof UsageError) {
      runtime.stderr(error.message);
      runtime.stderr(usage);
      code = EXIT_USAGE;
    } else {
      // Same bounded, scrubbed view as the logs (R57), even on an operator's terminal.
      const described = describeError(error);

      runtime.stderr(`failed: ${described.error}`);

      if (runtime.env[LOG_LEVEL_ENV_KEY] === PINO_LOG_LEVEL.DEBUG && described.stack) {
        runtime.stderr(described.stack);
      }

      code = EXIT_FAILURE;
    }
  } finally {
    for (const close of closers.reverse()) {
      try {
        await close();
      } catch (error) {
        runtime.stderr(`failed to close a resource: ${describeError(error).error}`);
        if (code === EXIT_OK) code = EXIT_FAILURE;
      }
    }
  }

  runtime.exit(code);
}
