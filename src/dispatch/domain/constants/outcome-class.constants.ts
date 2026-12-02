/** What an outcome means for the execution. */
export const VERDICT = {
  SUCCESS: 'success',
  /** Final failure; trying again would get the same answer. */
  NON_RETRYABLE: 'non_retryable',
  RETRYABLE: 'retryable',
} as const;

/** Whether an outcome speaks about this record only or about the whole provider. */
export const OUTCOME_SCOPE = {
  RECORD: 'record',
  PROVIDER: 'provider',
} as const;

/** How one outcome changes the provider's health (discriminant of `HealthEffect`). */
export const HEALTH_EFFECT_KIND = {
  /** A healthy answer. The failure count and trips start over. */
  RESET: 'reset',
  NONE: 'none',
  RECORD_FAILURE: 'record_failure',
  /** Throttle or auth failure; pauses the provider. */
  PROVIDER_PAUSE: 'provider_pause',
} as const;
