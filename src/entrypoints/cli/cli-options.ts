import type { ComposeOptions } from '../composition/types/compose.types.js';
import { EmfMetrics, PinoLogger } from '../../infrastructure/observability/index.js';

/**
 * Compose options for a CLI: logs and metrics go to stderr, because CLIs print their results on
 * stdout (maybe as JSON).
 */
export function cliComposeOptions(logLevel: string, service: string): ComposeOptions {
  /** Writes one log or metric line to stderr, newline-terminated. */
  const toStderr = (line: string): void =>
    void process.stderr.write(line.endsWith('\n') ? line : `${line}\n`);

  return {
    logger: new PinoLogger({
      level: logLevel,
      base: { service },
      destination: { write: toStderr },
    }),
    metrics: new EmfMetrics({ write: toStderr }),
  };
}
