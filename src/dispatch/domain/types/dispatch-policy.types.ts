import type { HealthPolicy } from './provider-health.types.js';
import type { RetryPolicyConfig } from './retry-policy.types.js';

/** Every knob of the dispatch capability, in milliseconds unless the name says otherwise. */
export interface DispatchPolicy extends RetryPolicyConfig, HealthPolicy {
  /** How long one API call may take before the client gives up. */
  readonly requestTimeoutMs: number;
  /** How long a provider lease lives without renewal; must outlast the call. */
  readonly leaseTtlMs: number;
  /** How long a received queue message stays invisible before it is delivered again. */
  readonly queueVisibilityTimeoutMs: number;
  /** Attempts before a retryable execution ends as `exhausted`. */
  readonly maxAttempts: number;
  /** Receives of one message after which a paused provider parks the execution instead. */
  readonly maxHoldsPerMessage: number;
  /** Longest a single hold keeps a message invisible. */
  readonly maxHoldMs: number;
  /** Hold applied when another worker owns the provider lease. */
  readonly leaseConflictHoldMs: number;
  /** Hold applied after a stale save, so the redelivery sees the winner's state. */
  readonly staleHoldMs: number;
  /** A retry already enqueued is enqueued again only after this long without progress. */
  readonly requeueGraceMs: number;
  /** An attempt open for longer than this is treated as interrupted by the stuck recovery. */
  readonly stuckAfterMs: number;
  /** Response bodies up to this size stay in the execution; larger ones go to the PayloadStore. */
  readonly maxInlineResponseBytes: number;
}
