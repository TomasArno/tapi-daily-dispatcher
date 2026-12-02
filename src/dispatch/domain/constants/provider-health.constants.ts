/** Why a provider is blocked; a manual pause outranks the automatic reasons. */
export const BLOCK_REASON = {
  BREAKER: 'breaker',
  /** The provider asked us to slow down (429, 401/403, Retry-After). */
  THROTTLED: 'throttled',
  /** A call timed out. The provider rests until its lambdas surely stopped. */
  TIMEOUT_COOLDOWN: 'timeout_cooldown',
  MANUAL: 'manual',
} as const;
