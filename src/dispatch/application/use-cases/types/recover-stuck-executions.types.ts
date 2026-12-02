import type {
  BusinessCalendar,
  Clock,
  Logger,
  Metrics,
  Random,
} from '../../../../shared/kernel/index.js';
import type { DispatchPolicy } from '../../../domain/types/dispatch-policy.types.js';
import type { ExecutionStore } from '../../ports/execution-store.js';
import type { ProviderHealthStore } from '../../ports/provider-health-store.js';

/** What `RecoverStuckExecutions` needs; `batchSize` bounds how many it takes per run. */
export interface RecoverStuckExecutionsDeps {
  readonly clock: Clock;
  readonly random: Random;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly calendar: BusinessCalendar;
  readonly executions: ExecutionStore;
  readonly health: ProviderHealthStore;
  readonly policy: DispatchPolicy;
  readonly options: { readonly batchSize: number };
}
