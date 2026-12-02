import type { ProviderId } from '../../shared/kernel/index.js';
import type { HealthEffect } from './types/classify-outcome.types.js';
import { HEALTH_EFFECT_KIND } from './constants/outcome-class.constants.js';
import { BLOCK_REASON } from './constants/provider-health.constants.js';
import type {
  BlockReason,
  CallTiming,
  HealthPolicy,
  InterruptedCallPolicy,
  ProviderHealth,
} from './types/provider-health.types.js';

/** A provider with no history: closed breaker, no pause, version 0 (not yet stored). */
export function initialProviderHealth(provider: ProviderId): ProviderHealth {
  return {
    provider,
    consecutiveFailures: 0,
    trips: 0,
    blockedUntil: null,
    blockReason: null,
    version: 0,
  };
}

/** True while the provider is blocked for any reason at instant `now`. */
export function isProviderPaused(health: ProviderHealth, now: number): boolean {
  return health.blockedUntil !== null && now < health.blockedUntil;
}

/** Extends the block, never shortens it. */
function block(
  health: ProviderHealth,
  until: number,
  reason: BlockReason,
  now: number,
): ProviderHealth {
  const current = isProviderPaused(health, now) ? (health.blockedUntil ?? 0) : 0;

  if (until <= current) return health;

  return { ...health, blockedUntil: until, blockReason: reason };
}

/** A healthy answer closes the breaker and clears any block. */
function applyReset(health: ProviderHealth): ProviderHealth {
  return { ...health, consecutiveFailures: 0, trips: 0, blockedUntil: null, blockReason: null };
}

/** Pauses the provider for the server's `retryAfterMs`, or an exponential default, both capped. */
function applyProviderPause(
  health: ProviderHealth,
  retryAfterMs: number | null,
  now: number,
  policy: HealthPolicy,
): ProviderHealth {
  const pauseMs =
    retryAfterMs !== null
      ? Math.min(retryAfterMs, policy.throttleMaxPauseMs)
      : Math.min(policy.throttleBasePauseMs * 2 ** health.trips, policy.throttleMaxPauseMs);
  const blocked = block(health, now + pauseMs, BLOCK_REASON.THROTTLED, now);

  return { ...blocked, trips: health.trips + 1 };
}

/** Counts a failed call, opens the breaker at the threshold and, after a timeout, adds a cooldown. */
function applyRecordFailure(
  health: ProviderHealth,
  cooldown: boolean,
  timing: CallTiming,
  policy: HealthPolicy,
): ProviderHealth {
  const afterFailure = recordFailure(health, timing.now, policy);

  if (!cooldown) return afterFailure;

  // The API's lambdas may keep working after our timeout: let them finish first.
  const cooldownUntil = timing.callStartedAt + policy.downstreamMaxDurationMs;

  return block(afterFailure, cooldownUntil, BLOCK_REASON.TIMEOUT_COOLDOWN, timing.now);
}

/**
 * Applies what one call outcome means to the provider's health.
 *
 * Half open needs no state of its own: once `blockedUntil` passes, the next call is the probe,
 * and there is only one because concurrency per provider is 1.
 */
export function applyCallEffect(
  health: ProviderHealth,
  effect: HealthEffect,
  timing: CallTiming,
  policy: HealthPolicy,
): ProviderHealth {
  switch (effect.kind) {
    case HEALTH_EFFECT_KIND.NONE:
      return health;
    case HEALTH_EFFECT_KIND.RESET:
      return applyReset(health);
    case HEALTH_EFFECT_KIND.PROVIDER_PAUSE:
      return applyProviderPause(health, effect.retryAfterMs, timing.now, policy);
    case HEALTH_EFFECT_KIND.RECORD_FAILURE:
      return applyRecordFailure(health, effect.cooldown, timing, policy);
  }
}

/**
 * The latest instant at which the call of an attempt that never reported back can still be running
 * in the API. The lease is taken before the attempt starts, and the call leaves only while the
 * lease has `requestTimeoutMs` left, so it left `leaseTtlMs - requestTimeoutMs` after the start at
 * most. From there the API may work for `downstreamMaxDurationMs`.
 */
export function interruptedCallEnd(
  attemptStartedAt: number,
  policy: InterruptedCallPolicy,
): number {
  const latestSendAt = attemptStartedAt + policy.leaseTtlMs - policy.requestTimeoutMs;

  return latestSendAt + policy.downstreamMaxDurationMs;
}

/**
 * Rests the provider after an interrupted attempt, until its call can no longer be running. The
 * process died or froze, so the call may be in flight with nobody waiting for it, exactly as after
 * a timeout. It does not count as a failure: the provider may have answered well.
 */
export function applyInterruptedCall(
  health: ProviderHealth,
  attemptStartedAt: number,
  now: number,
  policy: InterruptedCallPolicy,
): ProviderHealth {
  const until = interruptedCallEnd(attemptStartedAt, policy);

  return until <= now ? health : block(health, until, BLOCK_REASON.TIMEOUT_COOLDOWN, now);
}

/** One more consecutive failure; the breaker opens at the threshold, or at once after a trip. */
function recordFailure(health: ProviderHealth, now: number, policy: HealthPolicy): ProviderHealth {
  const consecutiveFailures = health.consecutiveFailures + 1;
  const opens = health.trips > 0 || consecutiveFailures >= policy.breakerFailureThreshold;

  if (!opens) return { ...health, consecutiveFailures };

  const openMs = Math.min(policy.breakerBaseOpenMs * 2 ** health.trips, policy.breakerMaxOpenMs);
  const blocked = block(
    { ...health, consecutiveFailures },
    now + openMs,
    BLOCK_REASON.BREAKER,
    now,
  );

  return { ...blocked, trips: health.trips + 1 };
}
