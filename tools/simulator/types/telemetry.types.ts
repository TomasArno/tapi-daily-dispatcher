import type { LogFields } from '../../../src/shared/kernel/index.js';
import type { LOG_LEVEL } from '../../../src/shared/kernel/index.js';

/** A warn or error log line kept as a sample for the report. */
export interface LoggedProblem {
  readonly level: typeof LOG_LEVEL.WARN | typeof LOG_LEVEL.ERROR;
  readonly message: string;
  readonly fields: LogFields;
}
