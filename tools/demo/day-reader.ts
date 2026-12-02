import {
  PostgresExecutionStore,
  PostgresQueryCatalog,
  createPool,
} from '../../src/infrastructure/postgres/index.js';
import { SystemClock } from '../../src/infrastructure/system/index.js';
import { SummarizeDay } from '../../src/reconciliation/index.js';
import { businessCalendar } from '../../src/shared/kernel/index.js';
import {
  DEMO_APPLICATION_NAME,
  DEMO_POOL_SIZE,
  STACK_DAY_START_OFFSET_MINUTES,
} from './constants/demo.constants.js';
import type { DayReader, DemoConfig } from './types/demo.types.js';

/**
 * Builds SummarizeDay over a small pool on the stack's Postgres, so the demo reads the day's
 * progress from the same tables the workers write. The caller closes the pool when it is done.
 */
export function openDayReader(config: DemoConfig): DayReader {
  const pool = createPool({
    connectionString: config.databaseUrl,
    applicationName: DEMO_APPLICATION_NAME,
    max: DEMO_POOL_SIZE,
  });

  return {
    summarizeDay: new SummarizeDay({
      clock: new SystemClock(),
      calendar: businessCalendar(STACK_DAY_START_OFFSET_MINUTES),
      catalog: new PostgresQueryCatalog(pool),
      executions: new PostgresExecutionStore(pool),
    }),
    close: () => pool.end(),
  };
}
