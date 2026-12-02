import type { ProviderId } from '../../../shared/kernel/index.js';
import type { BLOCK_REASON } from '../constants/provider-health.constants.js';

/** Why a provider is blocked. */
export type BlockReason = (typeof BLOCK_REASON)[keyof typeof BLOCK_REASON];

/** Circuit breaker and pauses of one provider. `version` is owned by the store. */
export interface ProviderHealth {
  readonly provider: ProviderId;
  readonly consecutiveFailures: number;
  /** How many times the breaker or a throttle opened since the last healthy answer. */
  readonly trips: number;
  readonly blockedUntil: number | null;
  readonly blockReason: BlockReason | null;
  readonly version: number;
}

/** The breaker and throttle knobs, in milliseconds unless the name says otherwise. */
export interface HealthPolicy {
  readonly breakerFailureThreshold: number;
  readonly breakerBaseOpenMs: number;
  readonly breakerMaxOpenMs: number;
  readonly throttleBasePauseMs: number;
  readonly throttleMaxPauseMs: number;
  /** How long the API's own lambdas may keep running after our client timed out. */
  readonly downstreamMaxDurationMs: number;
}

/** The knobs that bound how late the call of an interrupted attempt can still be running. */
export interface InterruptedCallPolicy {
  readonly requestTimeoutMs: number;
  readonly leaseTtlMs: number;
  readonly downstreamMaxDurationMs: number;
}

/** When a call started and when its outcome was known, as epoch milliseconds. */
export interface CallTiming {
  readonly now: number;
  readonly callStartedAt: number;
}
