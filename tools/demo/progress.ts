import { EXECUTION_STATUS } from '../../src/dispatch/index.js';
import { fetchCounts } from './clients.js';
import { POLL_INTERVAL_MS } from './constants/demo.constants.js';
import type { Counts, DemoConfig } from './types/demo.types.js';

/** True when every record has an execution and none is still open (in progress or waiting to retry). */
export const isDone = (counts: Counts): boolean => {
  const open =
    (counts.byStatus[EXECUTION_STATUS.IN_PROGRESS] ?? 0) +
    (counts.byStatus[EXECUTION_STATUS.RETRY_SCHEDULED] ?? 0);

  return counts.withoutExecution === 0 && open === 0 && counts.totalExecutions > 0;
};

/**
 * Polls the ops API until the day is done or the time limit passes, printing the progress. Returns
 * the last counts it managed to read, or null if the API never answered.
 */
export async function waitForDay(config: DemoConfig): Promise<Counts | null> {
  const startedAt = Date.now();
  let last: Counts | null = null;

  while (Date.now() - startedAt < config.timeLimitMs) {
    try {
      last = await fetchCounts(config);
      console.log(
        `  ${Math.round((Date.now() - startedAt) / 1000)}s  executions ${last.totalExecutions}/${last.totalRecords}  ${JSON.stringify(last.byStatus)}`,
      );
      if (isDone(last)) break;
    } catch (error) {
      console.log(
        `  (waiting for the ops API: ${error instanceof Error ? error.message : 'unknown error'})`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  return last;
}
