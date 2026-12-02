import type { QueryCatalog, QueryRecord } from '../../../../catalog/index.js';
import type {
  BusinessCalendar,
  Clock,
  ExecutionId,
  LogFields,
  Logger,
  Metrics,
  Random,
} from '../../../../shared/kernel/index.js';
import type { DispatchPolicy } from '../../../domain/types/dispatch-policy.types.js';
import type { Execution } from '../../../domain/execution.js';
import type { ExecutionMessage } from '../../../domain/types/execution-message.types.js';
import type { ProviderHealth } from '../../../domain/types/provider-health.types.js';
import type { ProviderLease } from '../../../domain/types/provider-lease.types.js';
import type { ExecutionQueue } from '../../ports/execution-queue.js';
import type { ExecutionStore } from '../../ports/execution-store.js';
import type { InternalApiClient } from '../../ports/internal-api-client.js';
import type { PayloadStore } from '../../ports/payload-store.js';
import type { ProviderHealthStore } from '../../ports/provider-health-store.js';
import type { ProviderLeaseStore } from '../../ports/provider-lease-store.js';
import type {
  ATTEMPT_CHECK_KIND,
  MESSAGE_OUTCOME,
} from '../constants/process-execution.constants.js';

/** Everything `ProcessExecution` talks to: time, storage, queue, provider guards and the API. */
export interface ProcessExecutionDeps {
  readonly clock: Clock;
  readonly random: Random;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly calendar: BusinessCalendar;
  readonly catalog: QueryCatalog;
  readonly executions: ExecutionStore;
  readonly queue: ExecutionQueue;
  readonly leases: ProviderLeaseStore;
  readonly health: ProviderHealthStore;
  readonly api: InternalApiClient;
  readonly payloads: PayloadStore;
  readonly policy: DispatchPolicy;
}

/**
 * What a message's attempt number means against the stored execution: a new attempt to start,
 * the open attempt delivered again, or a message that no longer matches anything.
 */
export type AttemptCheck =
  | { readonly kind: typeof ATTEMPT_CHECK_KIND.STARTABLE; readonly execution: Execution | null }
  | { readonly kind: typeof ATTEMPT_CHECK_KIND.REDELIVERED; readonly execution: Execution }
  | { readonly kind: typeof ATTEMPT_CHECK_KIND.STALE };

/** What every step of one delivery needs: the message, its execution id and its log fields. */
export interface Context {
  readonly message: ExecutionMessage;
  readonly id: ExecutionId;
  readonly log: LogFields;
}

/** What an attempt runs with once the provider's lease is held. */
export interface LeasedAttempt {
  /** Null when this is the first attempt and the execution does not exist yet. */
  readonly execution: Execution | null;
  readonly record: QueryRecord;
  /** The provider's health as read before the lease was taken. */
  readonly health: ProviderHealth;
  readonly lease: ProviderLease;
}

/** How a delivery ended, as counted by the `dispatch.message` metric. */
export type MessageOutcome = (typeof MESSAGE_OUTCOME)[keyof typeof MESSAGE_OUTCOME];

/** The outcomes with which a delivery ends an execution without an attempt. */
export type EndedOutcome = typeof MESSAGE_OUTCOME.EXPIRED | typeof MESSAGE_OUTCOME.CANCELLED;
