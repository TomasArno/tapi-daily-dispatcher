import type { Logger, Metrics } from '../../../shared/kernel/index.js';
import type { PostgresOptions } from './sql.types.js';

/** Where the execution store reports the stored rows it could not rebuild. */
export interface PostgresExecutionStoreOptions extends PostgresOptions {
  /** Receives one error per unreadable row, with its key and the reason, never its contents. */
  readonly logger?: Logger;
  /** Counts the unreadable rows, so an alarm can watch a number that should stay at zero. */
  readonly metrics?: Metrics;
}
