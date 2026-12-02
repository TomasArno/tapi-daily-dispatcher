import type { Result } from '../../shared/kernel/index.js';
import { err, ok } from '../../shared/kernel/index.js';
import {
  DISPATCH_POLICY_PROBLEM,
  LEASE_SAFETY_MARGIN_MS,
  STRICTLY_POSITIVE_KNOBS,
} from './constants/dispatch-policy.constants.js';
import type { DispatchPolicy } from './types/dispatch-policy.types.js';

/** One problem per knob that is not a finite number, or is a negative one. */
function rangeProblems(policy: DispatchPolicy): string[] {
  return Object.entries(policy).flatMap(([name, value]) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return [DISPATCH_POLICY_PROBLEM.NOT_FINITE(name)];
    }

    return value < 0 ? [DISPATCH_POLICY_PROBLEM.NEGATIVE(name)] : [];
  });
}

/** One problem per knob in `STRICTLY_POSITIVE_KNOBS` that is zero or below. */
function positivityProblems(policy: DispatchPolicy): string[] {
  return STRICTLY_POSITIVE_KNOBS.filter((name) => !(policy[name] > 0)).map(
    DISPATCH_POLICY_PROBLEM.NOT_POSITIVE,
  );
}

/** One problem per violated ordering between knobs (timeout < lease < visibility, min ≤ max). */
function orderingProblems(policy: DispatchPolicy): string[] {
  const rules: readonly (readonly [violated: boolean, problem: string])[] = [
    [
      policy.leaseTtlMs < policy.requestTimeoutMs + LEASE_SAFETY_MARGIN_MS,
      DISPATCH_POLICY_PROBLEM.LEASE_TOO_SHORT,
    ],
    // With both equal the cooldown after a timeout would end the moment the timeout is noticed.
    [
      policy.downstreamMaxDurationMs <= policy.requestTimeoutMs,
      DISPATCH_POLICY_PROBLEM.DOWNSTREAM_NOT_ABOVE_TIMEOUT,
    ],
    [
      policy.queueVisibilityTimeoutMs < policy.leaseTtlMs,
      DISPATCH_POLICY_PROBLEM.VISIBILITY_BELOW_LEASE,
    ],
    // An attempt declared stuck while its lease is still valid could still have a call in flight.
    [policy.stuckAfterMs < policy.leaseTtlMs, DISPATCH_POLICY_PROBLEM.STUCK_BELOW_LEASE],
    [policy.retryMinDelayMs > policy.retryMaxDelayMs, DISPATCH_POLICY_PROBLEM.RETRY_DELAY_INVERTED],
    [
      policy.breakerBaseOpenMs > policy.breakerMaxOpenMs,
      DISPATCH_POLICY_PROBLEM.BREAKER_OPEN_INVERTED,
    ],
    [
      policy.throttleBasePauseMs > policy.throttleMaxPauseMs,
      DISPATCH_POLICY_PROBLEM.THROTTLE_PAUSE_INVERTED,
    ],
  ];

  return rules.filter(([violated]) => violated).map(([, problem]) => problem);
}

/**
 * Requires request timeout < lease TTL ≤ message visibility (R22). With those inverted, a
 * redelivered message or a re-acquired lease can start a second call to a provider while the first
 * is still in flight (I1). Returns the policy untouched when valid, or every problem found.
 */
export function validateDispatchPolicy(
  policy: DispatchPolicy,
): Result<DispatchPolicy, readonly string[]> {
  const problems = [
    ...rangeProblems(policy),
    ...positivityProblems(policy),
    ...orderingProblems(policy),
  ];

  return problems.length === 0 ? ok(policy) : err(problems);
}
