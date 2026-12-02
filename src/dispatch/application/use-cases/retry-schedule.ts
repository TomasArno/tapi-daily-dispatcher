import type { BusinessDate } from '../../../shared/kernel/index.js';
import type { RetrySchedule } from '../../domain/types/execution.types.js';
import { nextAttemptAt } from '../../domain/retry-policy.js';
import type { RetryContext } from './types/retry-schedule.types.js';

/**
 * Builds the schedule a retryable ending is judged against: the attempt limit, the business
 * day's deadline and when the next attempt would be due (jittered backoff, after any block).
 */
export function retryScheduleFor(
  context: RetryContext,
  input: {
    readonly attempt: number;
    readonly now: number;
    readonly businessDate: BusinessDate;
    readonly providerBlockedUntil: number | null;
  },
): RetrySchedule {
  return {
    maxAttempts: context.policy.maxAttempts,
    deadline: context.calendar.deadlineOf(input.businessDate),
    nextAttemptAt: nextAttemptAt(
      context.policy,
      { attempt: input.attempt, now: input.now, providerBlockedUntil: input.providerBlockedUntil },
      context.random.next(),
    ),
  };
}
