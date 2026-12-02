import type { LogFields, LogLevel } from '../../../shared/kernel/index.js';

/** One captured log line. */
export interface LogEntry {
  readonly level: LogLevel;
  readonly message: string;
  readonly fields: LogFields;
}
