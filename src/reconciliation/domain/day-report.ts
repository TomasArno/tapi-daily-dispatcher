import type { ExecutionStatus, StatusCounts } from '../../dispatch/index.js';
import { EXECUTION_STATUS, EXECUTION_STATUSES, isTerminalStatus } from '../../dispatch/index.js';
import type { ProviderBreakdown } from './types/day-report.types.js';

/**
 * True for the statuses that count as done: every terminal one except expired. An expired
 * execution ran out of day without a result, so a provider paused all day completes nothing.
 */
export function isCompletedStatus(status: ExecutionStatus): boolean {
  return isTerminalStatus(status) && status !== EXECUTION_STATUS.EXPIRED;
}

/** Executions that completed: succeeded, failed, exhausted or cancelled. */
export function completedCount(counts: StatusCounts): number {
  return EXECUTION_STATUSES.filter(isCompletedStatus).reduce(
    (sum, status) => sum + counts[status],
    0,
  );
}

/**
 * Share of the expected work that completed. Expected is every execution plus the records that
 * never got one, planned or not. Null when nothing was expected.
 */
export function completionRate(
  counts: StatusCounts,
  totalExecutions: number,
  withoutExecution: number,
): number | null {
  return rateOf(completedCount(counts), totalExecutions + withoutExecution);
}

/** Completion rate of one provider: its executions plus its records without one are what was expected. */
export function providerCompletionRate(breakdown: ProviderBreakdown): number | null {
  const executions = EXECUTION_STATUSES.reduce(
    (sum, status) => sum + breakdown.byStatus[status],
    0,
  );

  return completionRate(breakdown.byStatus, executions, breakdown.missing + breakdown.unprocessed);
}

/** Completed over expected, or null when nothing was expected. */
export function rateOf(completed: number, expected: number): number | null {
  return expected === 0 ? null : completed / expected;
}
