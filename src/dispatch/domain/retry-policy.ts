import type { RetryPolicyConfig, RetryTiming } from './types/retry-policy.types.js';

/** Full jitter: uniform in [0, min(max, base × 2^(attempt−1))), floored at retryMinDelayMs. */
export function retryDelayMs(config: RetryPolicyConfig, attempt: number, random01: number): number {
  const ceiling = Math.min(config.retryMaxDelayMs, config.retryBaseDelayMs * 2 ** (attempt - 1));

  return Math.max(config.retryMinDelayMs, Math.floor(random01 * ceiling));
}

/**
 * When the retry after `timing.attempt` becomes due: after the jittered backoff, but never
 * before the provider's block ends, so the retry does not wake up just to be held.
 */
export function nextAttemptAt(
  config: RetryPolicyConfig,
  timing: RetryTiming,
  random01: number,
): number {
  const afterDelay = timing.now + retryDelayMs(config, timing.attempt, random01);

  return Math.max(afterDelay, timing.providerBlockedUntil ?? afterDelay);
}
