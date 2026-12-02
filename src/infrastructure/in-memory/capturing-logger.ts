import type { LogFields, Logger } from '../../shared/kernel/index.js';
import type { LogEntry } from './types/capturing-logger.types.js';
import { LOG_LEVEL } from '../../shared/kernel/index.js';

/** Keeps every line so tests can assert on what was (and was not) logged. */
export class CapturingLogger implements Logger {
  readonly entries: LogEntry[] = [];

  /** Records a debug line. */
  debug(message: string, fields: LogFields = {}): void {
    this.entries.push({ level: LOG_LEVEL.DEBUG, message, fields });
  }

  /** Records an info line. */
  info(message: string, fields: LogFields = {}): void {
    this.entries.push({ level: LOG_LEVEL.INFO, message, fields });
  }

  /** Records a warning line. */
  warn(message: string, fields: LogFields = {}): void {
    this.entries.push({ level: LOG_LEVEL.WARN, message, fields });
  }

  /** Records an error line. */
  error(message: string, fields: LogFields = {}): void {
    this.entries.push({ level: LOG_LEVEL.ERROR, message, fields });
  }

  /** First captured line with exactly this message, for assertions. */
  find(message: string): LogEntry | undefined {
    return this.entries.find((entry) => entry.message === message);
  }
}
