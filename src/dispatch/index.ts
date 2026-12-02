export { CALL_OUTCOME_KIND } from './domain/constants/call-outcome.constants.js';
export type { CallOutcome, CallOutcomeKind } from './domain/types/call-outcome.types.js';
export {
  HEALTH_EFFECT_KIND,
  OUTCOME_SCOPE,
  VERDICT,
} from './domain/constants/outcome-class.constants.js';
export type {
  HealthEffect,
  OutcomeClass,
  OutcomeScope,
  Verdict,
} from './domain/types/classify-outcome.types.js';
export { classifyOutcome } from './domain/classify-outcome.js';
export {
  DEFAULT_DISPATCH_POLICY,
  LEASE_SAFETY_MARGIN_MS,
} from './domain/constants/dispatch-policy.constants.js';
export type { DispatchPolicy } from './domain/types/dispatch-policy.types.js';
export { validateDispatchPolicy } from './domain/dispatch-policy.js';
export type {
  AttemptCompletion,
  RetrySchedule,
  StartAttempt,
} from './domain/types/execution.types.js';
export { Execution } from './domain/execution.js';
export {
  AttemptOutOfOrderError,
  ExecutionAlreadyTerminalError,
  ExecutionDomainError,
  InvalidExecutionTransitionError,
} from './domain/execution-errors.js';
export type { ExecutionMessage, QueuedMessage } from './domain/types/execution-message.types.js';
export { deliveryLogFields, queuedMessageOf } from './domain/execution-message.js';
export {
  ATTEMPT_OUTCOME_KIND,
  RESULT_BODY_KIND,
} from './domain/constants/execution-snapshot.constants.js';
export type {
  AttemptOutcomeKind,
  AttemptRecord,
  ExecutionResult,
  ExecutionSnapshot,
  ResultBody,
} from './domain/types/execution-snapshot.types.js';
export {
  EXECUTION_STATUS,
  EXECUTION_STATUSES,
  OPEN_STATUSES,
} from './domain/constants/execution-status.constants.js';
export type {
  ExecutionStatus,
  OpenStatus,
  StatusCounts,
  TerminalStatus,
} from './domain/types/execution-status.types.js';
export { emptyStatusCounts, isTerminalStatus } from './domain/execution-status.js';
export { BLOCK_REASON } from './domain/constants/provider-health.constants.js';
export type {
  BlockReason,
  CallTiming,
  HealthPolicy,
  ProviderHealth,
} from './domain/types/provider-health.types.js';
export {
  applyCallEffect,
  initialProviderHealth,
  isProviderPaused,
  pauseProvider,
  resumeProvider,
} from './domain/provider-health.js';
export type { ProviderLease } from './domain/types/provider-lease.types.js';
export type { RetryPolicyConfig, RetryTiming } from './domain/types/retry-policy.types.js';
export { nextAttemptAt, retryDelayMs } from './domain/retry-policy.js';

export {
  DISPOSITION_KIND,
  SAVE_RESULT_KIND,
} from './application/constants/port-results.constants.js';
export type { Delivery, Disposition, ExecutionInbox } from './application/ports/execution-inbox.js';
export type { ExecutionQueue } from './application/ports/execution-queue.js';
export type {
  DueRetriesQuery,
  ExecutionStore,
  ExecutionSummary,
  SaveExecutionResult,
  StuckQuery,
} from './application/ports/execution-store.js';
export type { ApiCallRequest, InternalApiClient } from './application/ports/internal-api-client.js';
export type { PayloadStore } from './application/ports/payload-store.js';
export type {
  ProviderHealthStore,
  SaveHealthResult,
} from './application/ports/provider-health-store.js';
export type { ProviderLeaseStore } from './application/ports/provider-lease-store.js';

export type {
  DeliveryProcessor,
  DrainInboxDeps,
} from './application/use-cases/types/drain-inbox.types.js';
export { DrainInbox } from './application/use-cases/drain-inbox.js';
export { GetExecution } from './application/use-cases/get-execution.js';
export type { ProviderHealthView } from './application/use-cases/types/get-provider-health.types.js';
export { GetProviderHealth } from './application/use-cases/get-provider-health.js';
export type { PauseProviderError } from './application/use-cases/types/pause-provider.types.js';
export { PauseProvider } from './application/use-cases/pause-provider.js';
export type { ProcessExecutionDeps } from './application/use-cases/types/process-execution.types.js';
export { ProcessExecution } from './application/use-cases/process-execution.js';
export type { PumpDueRetriesDeps } from './application/use-cases/types/pump-due-retries.types.js';
export { PumpDueRetries } from './application/use-cases/pump-due-retries.js';
export type { RecoverStuckExecutionsDeps } from './application/use-cases/types/recover-stuck-executions.types.js';
export { RecoverStuckExecutions } from './application/use-cases/recover-stuck-executions.js';
export { ResumeProvider } from './application/use-cases/resume-provider.js';
export { PROVIDER_HEALTH_ERROR_KIND } from './application/use-cases/constants/update-provider-health.constants.js';
export type { HealthConflict } from './application/use-cases/types/update-provider-health.types.js';
