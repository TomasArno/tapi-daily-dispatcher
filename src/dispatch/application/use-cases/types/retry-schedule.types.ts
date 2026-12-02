import type { BusinessCalendar, Random } from '../../../../shared/kernel/index.js';
import type { DispatchPolicy } from '../../../domain/types/dispatch-policy.types.js';

/** The slice of a use case's dependencies that scheduling a retry needs. */
export interface RetryContext {
  readonly calendar: BusinessCalendar;
  readonly policy: DispatchPolicy;
  readonly random: Random;
}
