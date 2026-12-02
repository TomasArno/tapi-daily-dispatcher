import type { DispatchPolicy } from '../types/dispatch-policy.types.js';

/** Spec §11. The lease must outlive the call by at least this much. */
export const LEASE_SAFETY_MARGIN_MS = 5_000;

/** The values the system runs with unless configuration overrides them. */
export const DEFAULT_DISPATCH_POLICY: DispatchPolicy = Object.freeze({
  requestTimeoutMs: 30_000,
  downstreamMaxDurationMs: 60_000,
  leaseTtlMs: 45_000,
  queueVisibilityTimeoutMs: 180_000,
  maxAttempts: 5,
  retryBaseDelayMs: 30_000,
  retryMinDelayMs: 5_000,
  retryMaxDelayMs: 1_800_000,
  breakerFailureThreshold: 5,
  breakerBaseOpenMs: 60_000,
  breakerMaxOpenMs: 1_800_000,
  throttleBasePauseMs: 30_000,
  throttleMaxPauseMs: 3_600_000,
  maxHoldsPerMessage: 3,
  maxHoldMs: 900_000,
  leaseConflictHoldMs: 5_000,
  staleHoldMs: 1_000,
  requeueGraceMs: 900_000,
  stuckAfterMs: 600_000,
  maxInlineResponseBytes: 262_144,
});

/** Knobs that must be greater than zero, since zero would disable the mechanism they tune. */
export const STRICTLY_POSITIVE_KNOBS: readonly (keyof DispatchPolicy)[] = [
  'requestTimeoutMs',
  'leaseTtlMs',
  'queueVisibilityTimeoutMs',
  'maxAttempts',
  'retryBaseDelayMs',
  'breakerFailureThreshold',
  'maxHoldsPerMessage',
];

/** Problems `validateDispatchPolicy` reports. The per-knob ones are functions of the knob name. */
export const DISPATCH_POLICY_PROBLEM = {
  NOT_FINITE: (name: string): string => `${name} must be a finite number`,
  NEGATIVE: (name: string): string => `${name} must not be negative`,
  NOT_POSITIVE: (name: string): string => `${name} must be positive`,
  LEASE_TOO_SHORT: `leaseTtlMs must be ≥ requestTimeoutMs + ${LEASE_SAFETY_MARGIN_MS}`,
  DOWNSTREAM_NOT_ABOVE_TIMEOUT: 'downstreamMaxDurationMs must be > requestTimeoutMs',
  VISIBILITY_BELOW_LEASE: 'queueVisibilityTimeoutMs must be ≥ leaseTtlMs',
  STUCK_BELOW_LEASE: 'stuckAfterMs must be ≥ leaseTtlMs',
  RETRY_DELAY_INVERTED: 'retryMinDelayMs must be ≤ retryMaxDelayMs',
  BREAKER_OPEN_INVERTED: 'breakerBaseOpenMs must be ≤ breakerMaxOpenMs',
  THROTTLE_PAUSE_INVERTED: 'throttleBasePauseMs must be ≤ throttleMaxPauseMs',
} as const;
