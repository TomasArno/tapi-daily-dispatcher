import type { StatusCounts } from '../../dispatch/index.js';
import { EXECUTION_STATUSES, isTerminalStatus } from '../../dispatch/index.js';
import type { ProviderBreakdown } from './types/day-report.types.js';

/** Executions that reached a final status (succeeded, failed, expired...). */
export function terminalCount(counts: StatusCounts): number {
  return EXECUTION_STATUSES.filter(isTerminalStatus).reduce(
    (sum, status) => sum + counts[status],
    0,
  );
}

/**
 * Share of the expected work that finished: expected is every execution plus the records that
 * never got one. Null when nothing was expected.
 */
export function completionRate(
  counts: StatusCounts,
  totalExecutions: number,
  missing: number,
): number | null {
  return rateOf(terminalCount(counts), totalExecutions + missing);
}

/** Completion rate of one provider: its executions plus its missing records are what was expected. */
export function providerCompletionRate(breakdown: ProviderBreakdown): number | null {
  const executions = EXECUTION_STATUSES.reduce(
    (sum, status) => sum + breakdown.byStatus[status],
    0,
  );

  return completionRate(breakdown.byStatus, executions, breakdown.missing);
}

/** Terminal over expected, or null when nothing was expected. */
export function rateOf(terminal: number, expected: number): number | null {
  return expected === 0 ? null : terminal / expected;
}
