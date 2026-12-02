import { pino } from 'pino';
import type { Logger as PinoInstance } from 'pino';
import type { LogFields, Logger } from '../../shared/kernel/index.js';
import { PINO_LOG_LEVEL, REDACT_PATHS, REDACTED_VALUE } from './constants/pino-logger.constants.js';
import type { PinoLoggerOptions } from './types/pino-logger.types.js';

/** Structured JSON logs with Pino; keys that could carry bodies or secrets are redacted. */
export class PinoLogger implements Logger {
  private readonly pino: PinoInstance;

  constructor(options: PinoLoggerOptions = {}) {
    this.pino = pino(
      {
        level: options.level ?? PINO_LOG_LEVEL.INFO,
        base: options.base ?? {},
        redact: { paths: REDACT_PATHS, censor: REDACTED_VALUE },
        formatters: { level: (label) => ({ level: label }) },
        timestamp: pino.stdTimeFunctions.isoTime,
      },
      options.destination ?? pino.destination(1),
    );
  }

  /** Writes a debug line. */
  debug(message: string, fields?: LogFields): void {
    this.pino.debug(defined(fields), message);
  }

  /** Writes an info line. */
  info(message: string, fields?: LogFields): void {
    this.pino.info(defined(fields), message);
  }

  /** Writes a warning line. */
  warn(message: string, fields?: LogFields): void {
    this.pino.warn(defined(fields), message);
  }

  /** Writes an error line. */
  error(message: string, fields?: LogFields): void {
    this.pino.error(defined(fields), message);
  }
}

/** Drops fields whose value is undefined, which Pino would otherwise serialise inconsistently. */
function defined(fields: LogFields | undefined): Record<string, string | number | boolean | null> {
  /** Narrows an entry to one with a value. */
  const isDefined = (
    entry: [string, string | number | boolean | null | undefined],
  ): entry is [string, string | number | boolean | null] => entry[1] !== undefined;

  return Object.fromEntries(Object.entries(fields ?? {}).filter(isDefined));
}
