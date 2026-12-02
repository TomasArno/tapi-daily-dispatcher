import type { ProviderId } from '../../shared/kernel/index.js';
import type { HealthEffect } from './types/classify-outcome.types.js';
import { HEALTH_EFFECT_KIND } from './constants/outcome-class.constants.js';
import { BLOCK_REASON } from './constants/provider-health.constants.js';
import type {
  BlockReason,
  CallTiming,
  HealthPolicy,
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

/** True while an operator's pause is in force, which only an operator may lift. */
function isManuallyPaused(health: ProviderHealth, now: number): boolean {
  return health.blockReason === BLOCK_REASON.MANUAL && isProviderPaused(health, now);
}

/** Extends the block, never shortens it; an active manual pause keeps its reason. */
function block(
  health: ProviderHealth,
  until: number,
  reason: BlockReason,
  now: number,
): ProviderHealth {
  const current = isProviderPaused(health, now) ? (health.blockedUntil ?? 0) : 0;

  if (isManuallyPaused(health, now)) {
    return { ...health, blockedUntil: Math.max(current, until) };
  }

  if (until <= current) return health;

  return { ...health, blockedUntil: until, blockReason: reason };
}

/** A healthy answer closes the breaker and clears automatic blocks, but not a manual pause. */
function applyReset(health: ProviderHealth, now: number): ProviderHealth {
  const keepBlock = isManuallyPaused(health, now);

  return {
    ...health,
    consecutiveFailures: 0,
    trips: 0,
    blockedUntil: keepBlock ? health.blockedUntil : null,
    blockReason: keepBlock ? health.blockReason : null,
  };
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
      return applyReset(health, timing.now);
    case HEALTH_EFFECT_KIND.PROVIDER_PAUSE:
      return applyProviderPause(health, effect.retryAfterMs, timing.now, policy);
    case HEALTH_EFFECT_KIND.RECORD_FAILURE:
      return applyRecordFailure(health, effect.cooldown, timing, policy);
  }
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

/** Operator pause until `until`; it replaces any automatic block and survives healthy answers. */
export function pauseProvider(health: ProviderHealth, until: number): ProviderHealth {
  return { ...health, blockedUntil: until, blockReason: BLOCK_REASON.MANUAL };
}

/** Lifts any block, manual or automatic; failure counters are left as they are. */
export function resumeProvider(health: ProviderHealth): ProviderHealth {
  return { ...health, blockedUntil: null, blockReason: null };
}
