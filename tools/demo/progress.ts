import { EXECUTION_STATUS } from '../../src/dispatch/index.js';
import type { DaySummary, SummarizeDay } from '../../src/reconciliation/index.js';
import { describeError } from '../../src/shared/kernel/index.js';
import { POLL_INTERVAL_MS } from './constants/demo.constants.js';
import type { DemoConfig } from './types/demo.types.js';

/** True when every record has an execution and none is still open (in progress or waiting to retry). */
export const isDone = (summary: DaySummary): boolean => {
  const open =
    summary.byStatus[EXECUTION_STATUS.IN_PROGRESS] +
    summary.byStatus[EXECUTION_STATUS.RETRY_SCHEDULED];

  return summary.withoutExecution === 0 && open === 0 && summary.totalExecutions > 0;
};

/**
 * Polls the day's summary until the day is done or the time limit passes, printing the progress.
 * Returns the last summary it managed to read, or null if the database never answered.
 */
export async function waitForDay(
  config: DemoConfig,
  summarizeDay: SummarizeDay,
): Promise<DaySummary | null> {
  const startedAt = Date.now();
  let last: DaySummary | null = null;

  while (Date.now() - startedAt < config.timeLimitMs) {
    try {
      last = await summarizeDay.execute(config.date);
      console.log(
        `  ${Math.round((Date.now() - startedAt) / 1000)}s  executions ${last.totalExecutions}/${last.totalRecords}  ${JSON.stringify(last.byStatus)}`,
      );
      if (isDone(last)) break;
    } catch (error) {
      console.log(`  (waiting for the database: ${describeError(error).error})`);
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  return last;
}
