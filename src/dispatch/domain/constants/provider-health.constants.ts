/** Why a provider is blocked. */
export const BLOCK_REASON = {
  BREAKER: 'breaker',
  /** The provider asked us to slow down (429, 401/403, Retry-After). */
  THROTTLED: 'throttled',
  /**
   * Nobody knows how a call ended: it timed out, a gateway gave up first or its attempt was
   * interrupted. The provider rests until the API's lambdas surely stopped.
   */
  TIMEOUT_COOLDOWN: 'timeout_cooldown',
} as const;
